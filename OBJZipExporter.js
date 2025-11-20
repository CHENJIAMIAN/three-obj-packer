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
     * 导出 OBJ + MTL + Textures 的 Zip 包
     * @param {THREE.Object3D} scene - 要导出的场景
     * @param {string} fileName - 文件名（不带后缀）
     */
    async export(scene, fileName) {
        console.log('开始导出 OBJ Zip 包...');

        const materials = new Map();
        const textures = new Map();

        // 1. 收集场景中的材质和纹理
        scene.traverse((child) => {
            if (child.isMesh && child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                mats.forEach(mat => {
                    materials.set(mat.uuid, mat);
                    // 收集贴图 (diffuse map)
                    if (mat.map && mat.map.image) {
                        textures.set(mat.map.uuid, {
                            map: mat.map,
                            name: `tex_${mat.map.uuid.slice(0, 8)}.png` // 生成唯一文件名
                        });
                    }
                });
            }
        });

        // 2. 生成 OBJ 内容
        const objContent = this.objExporter.parse(scene);

        // 3. 注入 mtllib 声明到 OBJ 头部
        // 关键：告诉 obj 文件去找哪个 mtl 文件
        const mtlFileName = `${fileName}.mtl`;
        const outputObj = `mtllib ${mtlFileName}\n` + objContent;

        // 4. 生成 MTL 内容
        const mtlContent = this.generateMTL(materials, textures);

        // 5. 处理纹理图片 (转为 Blob)
        const textureFolder = this.zip.folder("textures");
        const texturePromises = [];

        textures.forEach((texData) => {
            const promise = this.textureUtils.textureToBlob(texData.map)
                .then(blob => {
                    if (blob) {
                        // 将图片放入 zip 的 textures 文件夹
                        textureFolder.file(texData.name, blob);
                    }
                });
            texturePromises.push(promise);
        });

        await Promise.all(texturePromises);

        // 6. 打包并下载
        this.zip.file(`${fileName}.obj`, outputObj);
        this.zip.file(mtlFileName, mtlContent);

        const content = await this.zip.generateAsync({ type: "blob" });
        saveBlob(content, `${fileName}.zip`);
        console.log('导出完成');
    }

    // --- 核心：生成 MTL 字符串 ---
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

            output += 'illum 2\n'; // 光照模型 2 (高光开启)

            // 纹理映射
            if (mat.map && textures.has(mat.map.uuid)) {
                const texName = textures.get(mat.map.uuid).name;
                // map_Kd 是漫反射贴图的标准 MTL 关键字
                // 这里的路径必须是相对路径，对应 ZIP 结构
                output += `map_Kd textures/${texName}\n`;
            }
        });

        return output;
    }
}

// --- 辅助工具：纹理转 Blob ---
class TextureUtils {
    constructor() {
        this.canvas = document.createElement('canvas');
        this.ctx = this.canvas.getContext('2d');
    }

    async textureToBlob(texture) {
        if (!texture.image) return null;

        // 处理 HTMLImageElement 或 ImageBitmap
        const image = texture.image;
        const width = image.width || image.videoWidth;
        const height = image.height || image.videoHeight;

        if (width === 0 || height === 0) return null;

        this.canvas.width = width;
        this.canvas.height = height;

        // 绘制图片到 canvas
        // 注意：需要处理 Y 轴翻转问题，WebGL 纹理通常是翻转的
        // 但导出为普通图片时通常不需要翻转，视具体情况而定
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
