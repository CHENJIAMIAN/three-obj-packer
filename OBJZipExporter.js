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

                    const maps = [
                        mat.map,
                        mat.normalMap,
                        mat.alphaMap,
                        mat.specularMap,
                        mat.emissiveMap,
                        mat.bumpMap
                    ];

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

        // 移除 OBJExporter 生成的默认 mtllib 语句
        const sanitizedObjContent = rawObjContent.replace(/^mtllib\s+.*$/gm, '');
        const objContent = this.formatOBJPrecision(sanitizedObjContent, precision);

        // 固定的 MTL 文件名
        const mtlFileName = 'materials.mtl';
        // 在 OBJ 文件头部插入 mtllib 引用
        const outputObj = `mtllib ${mtlFileName}\n` + objContent;

        const mtlContent = this.generateMTL(materials, textures, precision);

        // 写入 OBJ/MTL 文件到 ZIP 顶层
        this.zip.file('model.obj', outputObj);
        this.zip.file('materials.mtl', mtlContent);

        // 写入纹理图片到 ZIP 顶层
        textures.forEach((tex) => {
            if (tex && tex.blob) {
                this.zip.file(tex.name, tex.blob);
            }
        });

        // 生成并触发下载
        const content = await this.zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 9 } });
        saveBlob(content, `${fileName || 'export'}.zip`);
        console.log('导出完成');
        return content;
    }

    generateMTL(materials, textures, precision) {
        let output = '# Created by Three.js OBJZipExporter\n';

        const fmt = (v) => Number(v).toFixed(precision);

        // 辅助函数：生成纹理行的通用参数 (-o offset, -s scale)
        const getTexParams = (map) => {
            let params = '';
            // 检查重复/缩放 (repeat)
            if (map.repeat && (map.repeat.x !== 1 || map.repeat.y !== 1)) {
                params += ` -s ${fmt(map.repeat.x)} ${fmt(map.repeat.y)} 1`; // z轴通常为1
            }
            // 检查偏移 (offset)
            if (map.offset && (map.offset.x !== 0 || map.offset.y !== 0)) {
                params += ` -o ${fmt(map.offset.x)} ${fmt(map.offset.y)} 0`;
            }
            return params;
        };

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

            // --- 纹理输出部分 (增加了 -s 和 -o 的支持) ---

            if (mat.map && textures.has(mat.map.uuid)) {
                const tex = textures.get(mat.map.uuid);
                output += `map_Kd${getTexParams(mat.map)} ${tex.name}\n`;
            }

            if (mat.specularMap && textures.has(mat.specularMap.uuid)) {
                const tex = textures.get(mat.specularMap.uuid);
                output += `map_Ks${getTexParams(mat.specularMap)} ${tex.name}\n`;
            }

            if (mat.emissiveMap && textures.has(mat.emissiveMap.uuid)) {
                const tex = textures.get(mat.emissiveMap.uuid);
                output += `map_Ke${getTexParams(mat.emissiveMap)} ${tex.name}\n`;
            }

            if (mat.alphaMap && textures.has(mat.alphaMap.uuid)) {
                const tex = textures.get(mat.alphaMap.uuid);
                output += `map_d${getTexParams(mat.alphaMap)} ${tex.name}\n`;
            }

            // map_Bump 特殊处理：增加 -bm 参数
            if (mat.bumpMap && textures.has(mat.bumpMap.uuid)) {
                const tex = textures.get(mat.bumpMap.uuid);
                const scale = (mat.bumpScale !== undefined) ? mat.bumpScale : 1;
                let extra = getTexParams(mat.bumpMap);
                if (scale !== 1) {
                    extra = ` -bm ${fmt(scale)}` + extra; // -bm 放在最前面
                }
                output += `map_Bump${extra} ${tex.name}\n`;
            }

            if (mat.normalMap && textures.has(mat.normalMap.uuid)) {
                const tex = textures.get(mat.normalMap.uuid);
                output += `norm${getTexParams(mat.normalMap)} ${tex.name}\n`;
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

    /**
    * 将 Three.js 纹理（Texture）转换为 Blob 对象（可用于下载或上传）
    * 
    * 优先使用 WebGL 渲染器精确提取纹理（保持颜色空间、透明度等），否则降级为 Canvas 2D 绘图
    * 
    * @param {THREE.Texture} texture - 要转换的纹理对象
    * @returns {Promise<Blob|null>} 返回包含图像数据的 Blob，失败时返回 null
    */
    async textureToBlob(texture) {
        // 如果纹理没有关联图像数据（例如未加载完成），直接返回 null
        if (!texture.image) return null;

        // 如果当前存在 Three.js 渲染器（renderer），则使用更精确的方式提取纹理
        if (this.renderer) {
            return this.textureToBlobWithRenderer(texture);
        }

        // 降级方案：直接使用 Canvas 2D 绘图（简单但可能有颜色空间偏差）
        const image = texture.image;
        const width = image.width || image.videoWidth;  // 获取图像宽度（支持图片/视频）
        const height = image.height || image.videoHeight; // 获取图像高度

        // 如果宽高无效，无法绘制，返回 null
        if (width === 0 || height === 0) return null;

        // 设置 canvas 尺寸与图像一致
        this.canvas.width = width;
        this.canvas.height = height;

        // 如果纹理设置了 flipY（翻转Y轴），需要在 Canvas 中手动处理
        // Three.js 中 flipY=true 表示图像需要上下翻转，而 Canvas 默认不翻转
        if (texture.flipY) {
            this.ctx.translate(0, height);        // 原点移到左下角
            this.ctx.scale(1, -1);                // Y轴缩放为 -1，实现翻转
        }

        // 将图像绘制到 canvas 上（已处理翻转）
        this.ctx.drawImage(image, 0, 0, width, height);

        // 将 canvas 内容转换为 Blob（PNG 格式）
        return new Promise((resolve) => {
            this.canvas.toBlob((blob) => {
                resolve(blob); // 返回生成的 Blob
            }, 'image/png');
        });
    }

    /**
     * 使用 Three.js 渲染器精确提取纹理像素数据
     * 
     * 优势：
     * - 正确处理颜色空间（sRGB / Linear）
     * - 支持从 GPU 中读取真实渲染结果
     * - 可提取动态纹理、视频、FBO 输出等
     * 
     * @param {THREE.Texture} texture - 要转换的纹理
     * @returns {Promise<Blob|null>} 返回 Blob，失败返回 null
     */
    async textureToBlobWithRenderer(texture) {
        const image = texture.image;
        const width = image.width || image.videoWidth;
        const height = image.height || image.videoHeight;

        // 宽高无效则返回 null
        if (!width || !height) return null;

        // 保存当前渲染器的状态，以便后续恢复
        const originalRenderTarget = this.renderer.getRenderTarget();        // 原始渲染目标
        const originalOutputColorSpace = this.renderer.outputColorSpace;     // 原始输出颜色空间

        // 创建一个离屏渲染目标（WebGLRenderTarget），用于渲染该纹理
        const renderTarget = new THREE.WebGLRenderTarget(width, height, {
            minFilter: THREE.LinearFilter,     // 缩小滤波：线性插值
            magFilter: THREE.LinearFilter,     // 放大滤波：线性插值
            format: THREE.RGBAFormat,          // 格式：RGBA
            type: THREE.UnsignedByteType,      // 像素类型：8位无符号整数（0-255）
            colorSpace: texture.colorSpace === THREE.SRGBColorSpace
                ? THREE.SRGBColorSpace         // 输出颜色空间与纹理一致
                : THREE.LinearSRGBColorSpace
        });

        // 创建正交相机（覆盖整个视口）
        const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

        // 创建一个新场景，并添加一个平面网格来显示纹理
        const scene = new THREE.Scene();
        const geometry = new THREE.PlaneGeometry(2, 2); // 平面大小为 2x2，正好填满 NDC 空间
        const material = new THREE.MeshBasicMaterial({
            map: texture,           // 使用目标纹理
            transparent: true,      // 支持透明
            toneMapped: false       // 关闭色调映射，避免额外的颜色处理
        });

        const mesh = new THREE.Mesh(geometry, material);
        scene.add(mesh);

        // 设置渲染器输出颜色空间，确保颜色准确（尤其是 sRGB vs linear）
        this.renderer.outputColorSpace =
            texture.colorSpace === THREE.SRGBColorSpace
                ? THREE.SRGBColorSpace
                : THREE.LinearSRGBColorSpace;

        // 开始渲染：将场景渲染到离屏目标
        this.renderer.setRenderTarget(renderTarget);
        this.renderer.clear();               // 清除缓冲区
        this.renderer.render(scene, camera); // 渲染场景

        // 从渲染目标中读取像素数据（RGBA，每像素4字节）
        const buffer = new Uint8Array(width * height * 4);
        this.renderer.readRenderTargetPixels(renderTarget, 0, 0, width, height, buffer);

        // 恢复渲染器状态
        this.renderer.setRenderTarget(originalRenderTarget);
        this.renderer.outputColorSpace = originalOutputColorSpace;

        // 清理临时资源，防止内存泄漏
        renderTarget.dispose();
        geometry.dispose();
        material.dispose();

        // WebGL 的原点在左下角，Canvas 的原点在左上角，因此需要翻转 Y 轴
        this.flipY(buffer, width, height);

        // 将翻转后的像素数据写入 canvas
        this.canvas.width = width;
        this.canvas.height = height;
        const imageData = new ImageData(new Uint8ClampedArray(buffer), width, height);
        this.ctx.putImageData(imageData, 0, 0);

        // 最终将 canvas 转换为 Blob（PNG 格式）
        return new Promise((resolve) => {
            this.canvas.toBlob((blob) => {
                resolve(blob);
            }, 'image/png');
        });
    }

    /**
     * Y轴翻转像素数据（用于将 WebGL 像素布局转换为 Canvas 格式）
     * 
     * @param {Uint8Array} buffer - 像素缓冲区（RGBA，尺寸：width * height * 4）
     * @param {number} width - 图像宽度
     * @param {number} height - 图像高度
     */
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
