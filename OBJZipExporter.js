import * as THREE from 'three';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import * as JSZip from 'jszip';

export class OBJZipExporter {
    constructor(renderer) {
        const ZipCtor = (JSZip && JSZip.default) ? JSZip.default : (typeof window !== 'undefined' ? window.JSZip : null);
        if (!ZipCtor) throw new Error('JSZip 未正确加载');
        this.zip = new ZipCtor();
        this.objExporter = new OBJExporter();
        this.textureUtils = new TextureUtils(renderer);
    }

    /**
     * 导出 OBJ + MTL 的 Zip 包（支持纹理文件写入 ZIP 顶层）
     * ZIP 顶层包含 `model.obj`、`materials.mtl` 以及相关纹理图片
     * @param {THREE.Object3D} scene - 要导出的场景
     * @param {string} fileName - 压缩包文件名（不影响内部文件命名）
     * @param {object} options - 额外选项，如 { precision: 6 }
     */
    async export(scene, fileName, options = {}) {
        console.log('开始导出 OBJ Zip 包...');

        this.ensureMaterialNames(scene);

        const materials = new Map();
        const textures = new Map();
        const texturePromises = [];
        scene.traverse((child) => {
            if (child.isMesh && child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                mats.forEach(mat => {
                    if (typeof mat.name !== 'string' || !mat.name) mat.name = `Material_${mat.uuid.slice(0, 8)}`;
                    materials.set(mat.name, mat);
                    const maps = [mat.map, mat.normalMap, mat.alphaMap, mat.specularMap];
                    maps.forEach(tex => {
                        if (tex && tex.image && !textures.has(tex.uuid)) {
                            const name = `tex_${tex.uuid.slice(0, 8)}.png`;
                            const p = this.textureUtils.textureToBlob(tex).then(blob => {
                                if (blob) {
                                    textures.set(tex.uuid, { name, blob });
                                }
                            });
                            texturePromises.push(p);
                        }
                    });
                });
            }
        });

        await Promise.all(texturePromises);

        // 生成 OBJ 文本内容
        const rawObjContent = this.objExporter.parse(scene);
        const precision = (options && typeof options.precision === 'number') ? Math.max(0, Math.min(10, options.precision)) : 6;
        const sanitizedObjContent = rawObjContent.replace(/^mtllib\s+.*$/gm, '');
        const objContent = this.formatOBJPrecision(sanitizedObjContent, precision);

        // 固定的 MTL 文件名（满足用户要求）
        const mtlFileName = 'materials.mtl';
        // 在 OBJ 文件头部插入 mtllib 引用，指向固定的 materials.mtl
        const outputObj = `mtllib ${mtlFileName}\n` + objContent;

        const mtlContent = this.generateMTL(materials, textures, precision);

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
        const content = await this.zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 9 } });
        saveBlob(content, `${fileName || 'export'}.zip`);
        console.log('导出完成');
        return content;
    }

    generateMTL(materials, textures, precision) {
        let output = '# Created by Three.js OBJZipExporter\n';

        const fmt = (v) => Number(v).toFixed(precision);

        materials.forEach((mat) => {
            output += `\nnewmtl ${mat.name || 'Material_' + mat.id}\n`;

            output += `Ns ${fmt(mat.shininess != null ? mat.shininess : 250)}\n`;
            output += `Ka ${fmt(1)} ${fmt(1)} ${fmt(1)}\n`;

            const color = mat.color || new THREE.Color(1, 1, 1);
            output += `Kd ${fmt(color.r)} ${fmt(color.g)} ${fmt(color.b)}\n`;

            if (mat.specular) {
                output += `Ks ${fmt(mat.specular.r)} ${fmt(mat.specular.g)} ${fmt(mat.specular.b)}\n`;
            } else {
                output += `Ks ${fmt(0.5)} ${fmt(0.5)} ${fmt(0.5)}\n`;
            }
            const emissive = mat.emissive || new THREE.Color(0, 0, 0);
            output += `Ke ${fmt(emissive.r)} ${fmt(emissive.g)} ${fmt(emissive.b)}\n`;

            const opacity = typeof mat.opacity === 'number' ? Math.max(0, Math.min(1, mat.opacity)) : 1;
            output += `d ${fmt(opacity)}\n`;

            const hasSpecular = !!(mat.specular || mat.specularMap);
            const hasTransparency = opacity < 1 || !!mat.alphaMap;
            output += `${hasTransparency ? 'illum 4' : (hasSpecular ? 'illum 2' : 'illum 1')}\n`;
            if (mat.map && textures.has(mat.map.uuid)) {
                const tex = textures.get(mat.map.uuid);
                output += `map_Kd ${tex.name}\n`;
            }
            if (mat.specularMap && textures.has(mat.specularMap.uuid)) {
                const tex = textures.get(mat.specularMap.uuid);
                output += `map_Ks ${tex.name}\n`;
            }
            if (mat.alphaMap && textures.has(mat.alphaMap.uuid)) {
                const tex = textures.get(mat.alphaMap.uuid);
                output += `map_d ${tex.name}\n`;
            }
            if (mat.normalMap && textures.has(mat.normalMap.uuid)) {
                const tex = textures.get(mat.normalMap.uuid);
                output += `map_Bump ${tex.name}\n`;
            }
        });

        return output;
    }

    ensureMaterialNames(scene) {
        const used = new Map();
        scene.traverse((child) => {
            if (child.isMesh && child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                mats.forEach(mat => {
                    let name = (typeof mat.name === 'string') ? mat.name.trim() : '';
                    if (!name || (used.has(name) && used.get(name) !== mat.uuid)) {
                        name = `Material_${mat.uuid.slice(0, 8)}`;
                        mat.name = name;
                    }
                    used.set(name, mat.uuid);
                });
            }
        });
    }

    formatOBJPrecision(text, precision) {
        const lines = text.split(/\r?\n/);
        const formatLine = (line) => {
            if (/^(v|vn|vt)\s/.test(line)) {
                const parts = line.trim().split(/\s+/);
                const tag = parts.shift();
                const nums = parts.map((p) => {
                    const n = parseFloat(p);
                    if (!isFinite(n)) return p;
                    return n.toFixed(precision);
                });
                return `${tag} ${nums.join(' ')}`;
            }
            return line;
        };
        return lines.map(formatLine).join('\n');
    }
}

class TextureUtils {
    constructor(renderer) {
        this.renderer = renderer;
        this.canvas = document.createElement('canvas');
        this.ctx = this.canvas.getContext('2d');
    }

    async textureToBlob(texture) {
        if (!texture.image) return null;

        // If we have a renderer, use it to extract the texture data correctly handling color spaces
        if (this.renderer) {
            return this.textureToBlobWithRenderer(texture);
        }

        // Fallback to simple canvas draw (may have color space issues)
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

    async textureToBlobWithRenderer(texture) {
        const width = texture.image.width || texture.image.videoWidth;
        const height = texture.image.height || texture.image.videoHeight;

        if (!width || !height) return null;

        // Save current renderer state
        const originalRenderTarget = this.renderer.getRenderTarget();
        const originalOutputColorSpace = this.renderer.outputColorSpace;

        // Setup render target
        const renderTarget = new THREE.WebGLRenderTarget(width, height, {
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            format: THREE.RGBAFormat,
            type: THREE.UnsignedByteType,
            colorSpace: texture.colorSpace === THREE.SRGBColorSpace ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace
        });

        // Setup scene for rendering texture
        const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        const scene = new THREE.Scene();
        const geometry = new THREE.PlaneGeometry(2, 2);
        const material = new THREE.MeshBasicMaterial({
            map: texture,
            transparent: true,
            toneMapped: false
        });

        // Handle flipY manually if needed, but PlaneGeometry UVs are standard (0,0 to 1,1)
        // texture.flipY is handled by the shader sampling if map.flipY is true.
        // However, GLTFLoader usually sets flipY=false.
        // If we render to a target, we get the image as is.

        // Note: If we want to preserve the exact pixel values, we should match the output color space
        // to the texture's color space.
        // If texture is sRGB, we want sRGB output.
        // If texture is Linear, we want Linear output.
        this.renderer.outputColorSpace = texture.colorSpace === THREE.SRGBColorSpace ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace;

        const mesh = new THREE.Mesh(geometry, material);
        scene.add(mesh);

        // Render
        this.renderer.setRenderTarget(renderTarget);
        this.renderer.clear();
        this.renderer.render(scene, camera);

        // Read pixels
        const buffer = new Uint8Array(width * height * 4);
        this.renderer.readRenderTargetPixels(renderTarget, 0, 0, width, height, buffer);

        // Restore renderer state
        this.renderer.setRenderTarget(originalRenderTarget);
        this.renderer.outputColorSpace = originalOutputColorSpace;

        // Cleanup
        renderTarget.dispose();
        geometry.dispose();
        material.dispose();

        // Flip Y if needed (readRenderTargetPixels reads from bottom-left, but Canvas expects top-left)
        // Actually, readRenderTargetPixels returns pixels starting from bottom-left?
        // WebGL coordinates are (0,0) at bottom-left.
        // Canvas coordinates are (0,0) at top-left.
        // So we usually need to flip Y when putting into canvas.
        this.flipY(buffer, width, height);

        // Put into canvas
        this.canvas.width = width;
        this.canvas.height = height;
        const imageData = new ImageData(new Uint8ClampedArray(buffer), width, height);
        this.ctx.putImageData(imageData, 0, 0);

        return new Promise((resolve) => {
            this.canvas.toBlob((blob) => {
                resolve(blob);
            }, 'image/png');
        });
    }

    flipY(data, width, height) {
        const stride = width * 4;
        const row = new Uint8Array(stride);
        for (let y = 0; y < height / 2; y++) {
            const topOffset = y * stride;
            const bottomOffset = (height - y - 1) * stride;

            // Swap rows
            row.set(data.subarray(topOffset, topOffset + stride));
            data.copyWithin(topOffset, bottomOffset, bottomOffset + stride);
            data.set(row, bottomOffset);
        }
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
