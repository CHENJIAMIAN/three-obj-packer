import * as THREE from 'three';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import * as JSZip from 'jszip';

export class OBJZipExporter {
    constructor() {
        const ZipCtor = (JSZip && JSZip.default) ? JSZip.default : (typeof window !== 'undefined' ? window.JSZip : null);
        if (!ZipCtor) throw new Error('JSZip 未正确加载');
        this.zip = new ZipCtor();
        this.objExporter = new OBJExporter();
        this.textureUtils = new TextureUtils();
    }

    /**
     * 导出 OBJ + MTL 的 Zip 包（支持纹理，使用 data URL）
     * 需求：ZIP 顶层仅包含 `model.obj` 与 `materials.mtl` 两个文件
     * @param {THREE.Object3D} scene - 要导出的场景
     * @param {string} fileName - 压缩包文件名（不影响内部文件命名）
     */
    async export(scene, fileName) {
        console.log('开始导出 OBJ Zip 包...');

        const materials = new Map();
        const textures = new Map();
        const texturePromises = [];
        scene.traverse((child) => {
            if (child.isMesh && child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                mats.forEach(mat => {
                    materials.set(mat.uuid, mat);
                    if (mat.map && mat.map.image) {
                        const name = `tex_${mat.map.uuid.slice(0, 8)}.png`;
                        const p = this.textureUtils.textureToBlob(mat.map).then(blob => {
                            if (blob) {
                                textures.set(mat.map.uuid, { name, blob });
                            }
                        });
                        texturePromises.push(p);
                    }
                });
            }
        });

        await Promise.all(texturePromises);

        // 生成 OBJ 文本内容
        const objContent = this.objExporter.parse(scene);

        // 固定的 MTL 文件名（满足用户要求）
        const mtlFileName = 'materials.mtl';
        // 在 OBJ 文件头部插入 mtllib 引用，指向固定的 materials.mtl
        const outputObj = `mtllib ${mtlFileName}\n` + objContent;

        const mtlContent = this.generateMTL(materials, textures);

        // 写入 OBJ/MTL 文件到 ZIP 顶层
        this.zip.file('model.obj', outputObj);
        this.zip.file('materials.mtl', mtlContent);

        // 写入纹理图片到 ZIP 顶层（文件名与 MTL 引用一致）
        textures.forEach((tex) => {
            if (tex && tex.blob) {
                this.zip.file(tex.name, tex.blob);
            }
        });

        // 生成并触发下载（压缩包文件名可由外部传入）
        const content = await this.zip.generateAsync({ type: 'blob' });
        saveBlob(content, `${fileName || 'export'}.zip`);
        console.log('导出完成');
    }

    generateMTL(materials, textures) {
        let output = '# Created by Three.js OBJZipExporter\n';

        materials.forEach((mat) => {
            output += `\nnewmtl ${mat.name || 'Material_' + mat.id}\n`;

            // Phong 光照模型参数
            output += 'Ns 250.000000\n'; // 高光权重
            output += 'Ka 1.000000 1.000000 1.000000\n'; // 环境光

            // 漫反射颜色 (Diffuse)
            const color = mat.color || new THREE.Color(1, 1, 1);
            output += `Kd ${color.r.toFixed(6)} ${color.g.toFixed(6)} ${color.b.toFixed(6)}\n`;

            // 镜面反射 (Specular) - Standard材质没有specular，用0.5模拟
            output += 'Ks 0.500000 0.500000 0.500000\n';
            output += 'Ke 0.000000 0.000000 0.000000\n'; // 发光

            // 透明度 (d = dissolve)
            if (mat.transparent) {
                output += `d ${mat.opacity.toFixed(4)}\n`;
            } else {
                output += 'd 1.000000\n';
            }

            output += 'illum 2\n';
            if (mat.map && textures.has(mat.map.uuid)) {
                const tex = textures.get(mat.map.uuid);
                output += `map_Kd ${tex.name}\n`;
            }
        });

        return output;
    }
}

class TextureUtils {
    constructor() {
        this.canvas = document.createElement('canvas');
        this.ctx = this.canvas.getContext('2d');
    }

    async textureToBlob(texture) {
        if (!texture.image) return null;
        const image = texture.image;
        const width = image.width || image.videoWidth;
        const height = image.height || image.videoHeight;
        if (width === 0 || height === 0) return null;
        this.canvas.width = width;
        this.canvas.height = height;
        if (texture.flipY) {
            this.ctx.translate(0, height);
            this.ctx.scale(1, -1);
        }
        this.ctx.drawImage(image, 0, 0, width, height);
        return new Promise((resolve) => {
            this.canvas.toBlob((blob) => {
                resolve(blob);
            }, 'image/png');
        });
    }
}

// 简易的 Blob 下载函数，避免对 file-saver 的依赖
function saveBlob(blob, filename) {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (nav && 'msSaveOrOpenBlob' in nav) {
        nav.msSaveOrOpenBlob(blob, filename);
        return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'download';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 40000);
}
