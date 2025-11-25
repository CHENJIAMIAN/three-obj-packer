import * as THREE from 'three';
import { OBJZipExporter } from './OBJZipExporter.js';
import { ZipLoader } from './ZipLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

// Scene setup
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x444444);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 2, 5);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);

// Lights
const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
scene.add(ambientLight);

const dirLight = new THREE.DirectionalLight(0xffffff, 1);
dirLight.position.set(5, 10, 7);
scene.add(dirLight);

// Create a texture
const canvas = document.createElement('canvas');
canvas.width = 256;
canvas.height = 256;
const ctx = canvas.getContext('2d');
ctx.fillStyle = '#ffffff';
ctx.fillRect(0, 0, 256, 256);
ctx.fillStyle = '#ff0000';
ctx.fillRect(0, 0, 128, 128);
ctx.fillStyle = '#00ff00';
ctx.fillRect(128, 128, 128, 128);
ctx.font = '48px Arial';
ctx.fillStyle = 'blue';
ctx.fillText('TEST', 60, 140);

const texture = new THREE.CanvasTexture(canvas);
texture.colorSpace = THREE.SRGBColorSpace;

const modelGroup = new THREE.Group();
scene.add(modelGroup);

const geometry = new THREE.BoxGeometry(1, 1, 1);
const material = new THREE.MeshStandardMaterial({
    map: texture,
    color: 0xffffff,
    roughness: 0.5,
    metalness: 0.1
});
const cube = new THREE.Mesh(geometry, material);
modelGroup.add(cube);

const sphereGeo = new THREE.SphereGeometry(0.7, 32, 32);
const sphereMat = new THREE.MeshStandardMaterial({
    color: 0xff0000,
    roughness: 0.2,
    metalness: 0.8
});
const sphere = new THREE.Mesh(sphereGeo, sphereMat);
sphere.position.x = 2;
modelGroup.add(sphere);

// Animation loop
function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
}
animate();

// Export logic
// Export logic
const exportBtn = document.getElementById('exportBtn');
if (exportBtn) {
    exportBtn.addEventListener('click', () => {
        if (window.ExportUI) {
            window.ExportUI.open();
        } else {
            console.error('ExportUI not found');
        }
    });
}

// Handle export callback from Vue
if (window.ExportUI) {
    window.ExportUI.setExportCallback(async ({ precision, filename }) => {
        // Map UI precision to Exporter presets
        const presetMap = {
            'high': 'ARCHIVE',
            'balanced': 'STANDARD',
            'low': 'PREVIEW'
        };
        const preset = presetMap[precision] || 'STANDARD';

        const exporter = new OBJZipExporter(renderer);
        const blob = await exporter.export(scene, filename || 'export', { preset });

        if (confirm('导出成功！是否要立刻在当前场景中展示导出的模型？')) {
            try {
                const loader = new ZipLoader();
                const object = await loader.load(blob);

                clearModelGroup();
                modelGroup.add(object);
                frameObject(modelGroup);

                console.log('Exported model loaded into scene.');
            } catch (err) {
                console.error('Failed to load exported model:', err);
                alert('加载导出模型失败，请查看控制台。');
            }
        }
    });
}

// Handle resize
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});

const glbFileInput = document.getElementById('glbFileInput');
const importBtn = document.getElementById('importBtn');

importBtn.addEventListener('click', () => {
    glbFileInput.click();
});

glbFileInput.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    await loadGLBFile(file);
    glbFileInput.value = '';
});

function disposeObject3D(obj) {
    obj.traverse((child) => {
        if (child.isMesh) {
            if (child.geometry) child.geometry.dispose();
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            mats.forEach((m) => {
                if (!m) return;
                Object.keys(m).forEach((k) => {
                    const v = m[k];
                    if (v && v.isTexture) v.dispose();
                });
            });
        }
    });
}

function clearModelGroup() {
    while (modelGroup.children.length) {
        const c = modelGroup.children.pop();
        modelGroup.remove(c);
        disposeObject3D(c);
    }
}

function frameObject(obj) {
    const box = new THREE.Box3().setFromObject(obj);
    if (!box.isEmpty()) {
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        obj.position.sub(center);
        const maxDim = Math.max(size.x, size.y, size.z);
        const distance = maxDim / (2 * Math.tan((camera.fov * Math.PI) / 360));
        const dir = new THREE.Vector3().copy(camera.position).normalize();
        camera.position.copy(center.clone().add(dir.multiplyScalar(distance + 2)));
        camera.lookAt(0, 0, 0);
        controls.target.set(0, 0, 0);
        controls.update();
    }
}

async function loadGLBFile(file) {
    const buffer = await file.arrayBuffer();
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    return new Promise((resolve, reject) => {
        loader.parse(buffer, '', (gltf) => {
            clearModelGroup();
            modelGroup.add(gltf.scene);
            frameObject(modelGroup);
            resolve();
        }, (error) => {
            reject(error);
        });
    });
}
