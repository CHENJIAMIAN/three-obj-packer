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
