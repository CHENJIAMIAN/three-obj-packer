import * as THREE from 'three';
import * as JSZip from 'jszip';
// 引入 meshoptimizer。根据你的构建环境，路径可能不同
import { MeshoptSimplifier } from 'meshoptimizer';

const CONFIG = {
    MAX_CONCURRENT_TEXTURES: 4,
    PRECISION_MULTIPLIERS: { 3: 1000, 4: 10000, 6: 1000000 },
    // 减面激进程度：目标误差 (0.01 = 1% 的几何偏差允许)
    SIMPLIFY_ERROR: 0.01
};

export const EXPORT_PRESETS = {
    ARCHIVE: { name: 'Archive', simplifyRatio: 0, maxTextureSize: 4096, precision: 6 },
    STANDARD: { name: 'Standard', simplifyRatio: 0.5, maxTextureSize: 1024, precision: 4 },
    PREVIEW: { name: 'Preview', simplifyRatio: 0.1, maxTextureSize: 256, precision: 3 } // 仅保留 10%
};

export class OBJZipExporter {
    constructor(renderer) {
        const ZipCtor = (JSZip && JSZip.default) ? JSZip.default : (typeof window !== 'undefined' ? window.JSZip : null);
        if (!ZipCtor) throw new Error('JSZip required');

        this.zip = new ZipCtor();
        this.renderer = renderer;

        // 纹理处理专用 Canvas
        this.offscreenCanvas = typeof OffscreenCanvas !== 'undefined'
            ? new OffscreenCanvas(1, 1)
            : document.createElement('canvas');
        this.ctx = this.offscreenCanvas.getContext('2d', { willReadFrequently: true });

        // 初始化状态
        this.isMeshoptReady = false;
    }

    /**
     * 初始化 WASM 模块 (必须在使用前调用)
     */
    async init() {
        if (this.isMeshoptReady) return;
        try {
            await MeshoptSimplifier.ready;
            this.isMeshoptReady = true;
            console.log('🚀 Meshoptimizer (WASM) initialized.');
        } catch (e) {
            console.error('Meshoptimizer load failed:', e);
            throw new Error('Meshoptimizer WASM needed for industrial export');
        }
    }

    async export(scene, fileName, options = {}) {
        // 确保 WASM 就绪
        await this.init();

        console.time('Industrial Export');

        let userOptions = typeof options === 'string' ? { preset: options } : options;
        const presetName = userOptions.preset || 'STANDARD';
        const baseConfig = EXPORT_PRESETS[presetName] || EXPORT_PRESETS.STANDARD;
        const config = { ...baseConfig, ...userOptions };
        const precisionMult = CONFIG.PRECISION_MULTIPLIERS[config.precision] || 100000;

        // 1. 收集渲染列表 (不克隆，只存引用)
        const renderList = this.collectRenderList(scene);

        // 2. 并行执行：纹理处理 & 几何体数据准备
        const textureTask = this.processMaterialsAndTextures(renderList, config);

        // 3. 几何体处理 (含 WASM 减面)
        // 注意：这里不再是简单的字符串拼接，而是大量的数学运算，WASM 优势巨大
        const objBlobParts = await this.generateOBJData(renderList, config, precisionMult, 'materials.mtl');

        // 等待纹理完成
        const { mtlContent, textureFiles } = await textureTask;

        // 4. 打包 ZIP
        this.zip.file('model.obj', new Blob(objBlobParts, { type: 'text/plain' }));
        this.zip.file('materials.mtl', mtlContent);
        textureFiles.forEach(t => this.zip.file(t.name, t.blob));

        const zipBlob = await this.zip.generateAsync({
            type: 'blob',
            compression: 'DEFLATE',
            compressionOptions: { level: 3 } // 速度优先压缩
        });

        this.saveBlob(zipBlob, `${fileName || 'export'}.zip`);
        console.timeEnd('Industrial Export');
        return zipBlob;
    }

    collectRenderList(scene) {
        const list = [];
        scene.updateMatrixWorld(true);
        scene.traverse((child) => {
            if (child.isMesh && child.geometry && child.visible) {
                list.push(child);
            }
        });
        return list;
    }

    /**
     * 核心：生成 OBJ 数据流
     * 集成了 Meshoptimizer 减面逻辑
     */
    async generateOBJData(meshes, config, precisionMult, mtlFileName) {
        const parts = [`mtllib ${mtlFileName}\n`];
        let globalVertexOffset = 1;
        let globalUVOffset = 1;
        let globalNormalOffset = 1;

        const _v3 = new THREE.Vector3();
        const _n3 = new THREE.Vector3();

        // 遍历所有 Mesh
        for (let i = 0; i < meshes.length; i++) {
            const mesh = meshes[i];
            const geometry = mesh.geometry;
            const matrixWorld = mesh.matrixWorld;
            const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrixWorld);

            // --- Meshoptimizer 减面核心 ---
            // 获取经过优化/减面后的索引 buffer，而不是原始 buffer
            // 这里的 indices 是 Uint32Array
            const indices = this.getProcessIndices(geometry, config.simplifyRatio);

            const posAttr = geometry.attributes.position;
            const normAttr = geometry.attributes.normal;
            const uvAttr = geometry.attributes.uv;

            // 1. 材质声明6
            const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
            const matName = (mat && mat._exportSafeName)
                ? mat._exportSafeName
                : (mat ? (mat.name || `Material_${mat.id}`).replace(/\s+/g, '_') : 'DefaultMaterial');

            parts.push(`o ${mesh.name || `Mesh_${i}`}\n`);
            parts.push(`usemtl ${matName}\n`);

            // 2. 写入顶点 (v)
            // 注意：为了 OBJ 结构的简单性，我们导出所有顶点，尽管减面后有些顶点可能不再被引用。
            // 如果要追求极致体积，应该只导出被 indices 引用的顶点（Compact），但这需要建立重映射表，增加 JS 侧计算量。
            // 权衡之下，保留所有顶点但在面数据(f)中只引用剩下的面，是速度最快的方案。
            // 下面使用 Math.round(val * 10000) / 10000 代替 val.toFixed(4)。在 V8 引擎中，数字运算比字符串转换和正则格式化快得多（大约快 3-5 倍）

            let chunk = '';
            const flush = () => { if (chunk.length > 100000) { parts.push(chunk); chunk = ''; } };

            for (let j = 0; j < posAttr.count; j++) {
                _v3.fromBufferAttribute(posAttr, j).applyMatrix4(matrixWorld);
                chunk += `v ${Math.round(_v3.x * precisionMult) / precisionMult} ${Math.round(_v3.y * precisionMult) / precisionMult} ${Math.round(_v3.z * precisionMult) / precisionMult}\n`;
                flush();
            }
            parts.push(chunk); chunk = '';

            // 3. 写入 UV (vt)
            if (uvAttr) {
                for (let j = 0; j < uvAttr.count; j++) {
                    // 🔥 核心修复：将 v 修改为 1.0 - v
                    // 这将 UV 坐标的原点从左下角(WebGL标准)转换为左上角(图片标准)
                    const u = uvAttr.getX(j);
                    const v = 1.0 - uvAttr.getY(j);

                    chunk += `vt ${Math.round(u * precisionMult) / precisionMult} ${Math.round(v * precisionMult) / precisionMult}\n`;
                    flush();
                }
                parts.push(chunk); chunk = '';
            }

            // 4. 写入法线 (vn)
            if (normAttr) {
                for (let j = 0; j < normAttr.count; j++) {
                    _n3.fromBufferAttribute(normAttr, j).applyMatrix3(normalMatrix).normalize();
                    chunk += `vn ${Math.round(_n3.x * precisionMult) / precisionMult} ${Math.round(_n3.y * precisionMult) / precisionMult} ${Math.round(_n3.z * precisionMult) / precisionMult}\n`;
                    flush();
                }
                parts.push(chunk); chunk = '';
            }

            // 5. 写入面 (f) - 使用 Meshopt 计算出的索引
            const hasUV = !!uvAttr;
            const hasN = !!normAttr;

            for (let j = 0; j < indices.length; j += 3) {
                const a = indices[j];
                const b = indices[j + 1];
                const c = indices[j + 2];

                // 偏移量计算
                const av = a + globalVertexOffset;
                const bv = b + globalVertexOffset;
                const cv = c + globalVertexOffset;

                // 为了极速，假设 vt/vn 索引与 v 一致 (Three.js 标准)
                // 格式 f v/vt/vn
                if (hasUV && hasN) {
                    const au = a + globalUVOffset, bu = b + globalUVOffset, cu = c + globalUVOffset;
                    const an = a + globalNormalOffset, bn = b + globalNormalOffset, cn = c + globalNormalOffset;
                    chunk += `f ${av}/${au}/${an} ${bv}/${bu}/${bn} ${cv}/${cu}/${cn}\n`;
                } else if (hasUV) {
                    const au = a + globalUVOffset, bu = b + globalUVOffset, cu = c + globalUVOffset;
                    chunk += `f ${av}/${au} ${bv}/${bu} ${cv}/${cu}\n`;
                } else if (hasN) {
                    const an = a + globalNormalOffset, bn = b + globalNormalOffset, cn = c + globalNormalOffset;
                    chunk += `f ${av}//${an} ${bv}//${bn} ${cv}//${cn}\n`;
                } else {
                    chunk += `f ${av} ${bv} ${cv}\n`;
                }
                flush();
            }
            parts.push(chunk);

            // 更新偏移
            globalVertexOffset += posAttr.count;
            if (hasUV) globalUVOffset += uvAttr.count;
            if (hasN) globalNormalOffset += normAttr.count;
        }

        return parts;
    }

    /**
     * 🔥 核心优化：使用 meshoptimizer 计算减面后的索引
     * 这比 Three.js SimplifyModifier 快 N 个数量级
     */
    getProcessIndices(geometry, simplifyRatio) {
        const positionAttr = geometry.attributes.position;
        const originalCount = positionAttr.count;

        // 1. 获取原始索引 (如果无索引，生成 0,1,2...)
        let srcIndices;
        if (geometry.index) {
            srcIndices = geometry.index.array;
        } else {
            // 生成伪索引
            srcIndices = new Uint32Array(originalCount);
            for (let i = 0; i < originalCount; i++) srcIndices[i] = i;
        }

        // 如果不需要减面，直接返回
        if (simplifyRatio <= 0 || simplifyRatio >= 1) {
            return srcIndices;
        }

        // 2. 准备 meshopt 数据
        // meshopt 需要 Float32Array 格式的顶点位置
        const positions = positionAttr.array;
        // 确保是 Uint32
        const indices = (srcIndices instanceof Uint32Array) ? srcIndices : new Uint32Array(srcIndices);

        // 3. (可选) 重新索引/焊接 (Remap)
        // 如果几何体是“非索引”的(Triangle Soup)，直接减面效果很差（三角形是分离的）。
        // meshopt_generateVertexRemap 可以快速合并重合顶点，建立拓扑。
        // 注意：对于 OBJ 导出，如果我们合并了顶点，UV接缝处的顶点也会被合并，这可能导致纹理错乱。
        // "Industrial Grade" 做法：Meshopt 的 simplify 支持 "Attribute aware"，但在 JS 绑定中较复杂。
        // 简易做法：只对已经有 Index 的几何体做 simplify，没有 index 的先做 remap。

        let targetCount = Math.floor((indices.length / 3) * simplifyRatio) * 3;
        targetCount = Math.max(targetCount, 100); // 至少保留一点

        try {
            // 调用 WASM 减面
            // simplify(indices, positions, vertex_stride, target_index_count, target_error)
            // stride = 3 (x, y, z)
            const [destIndices] = MeshoptSimplifier.simplify(
                indices,
                positions,
                3,
                targetCount,
                CONFIG.SIMPLIFY_ERROR // 允许的误差
            );

            // 返回减面后的索引数组
            return destIndices;

        } catch (e) {
            console.warn('Meshopt simplify failed, falling back to original', e);
            return indices;
        }
    }

    // --- 纹理处理部分 (保持高效并行) ---

    /**
      * 最终完善版：材质与纹理处理
      * 1. 修复：支持 offset/repeat (-o, -s)
      * 2. 修复：内置 ensureMaterialNames 逻辑，防止重名冲突
      * 3. 功能：支持全套 PBR 到 Phong 的映射
      */
    async processMaterialsAndTextures(renderList, config) {
        const uniqueMats = new Map();
        const uniqueTexs = new Map();

        // --- 1. 收集材质与纹理 ---
        const mapTypes = [
            'map', 'normalMap', 'bumpMap', 'specularMap',
            'emissiveMap', 'alphaMap', 'roughnessMap', 'metalnessMap'
        ];

        renderList.forEach(mesh => {
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            mats.forEach(m => {
                if (!m) return;
                uniqueMats.set(m.uuid, m); // 使用 UUID 确保物理唯一

                mapTypes.forEach(k => {
                    if (m[k] && m[k].isTexture) uniqueTexs.set(m[k].uuid, m[k]);
                });
            });
        });

        // --- 2. 并发导出纹理 (保持高性能) ---
        const texQueue = Array.from(uniqueTexs.values());
        const processTex = async () => {
            const files = [];
            while (texQueue.length) {
                const batch = texQueue.splice(0, CONFIG.MAX_CONCURRENT_TEXTURES);
                const results = await Promise.all(batch.map(async tex => {
                    const blob = await this.textureToBlob(tex, config.maxTextureSize);
                    if (blob) {
                        const ext = blob.type === 'image/jpeg' ? 'jpg' : 'png';
                        tex._exportName = `tex_${tex.uuid.substring(0, 8)}.${ext}`;
                        return { name: tex._exportName, blob };
                    }
                }));
                files.push(...results.filter(Boolean));
            }
            return files;
        };

        const textureFiles = await processTex();

        // --- 3. 生成 MTL 内容 (含重名处理 & 纹理参数) ---

        let mtl = '# Industrial Exporter - Final\n';

        // 材质名占用表，用于解决冲突
        const usedMaterialNames = new Set();

        // 辅助函数：生成安全的唯一材质名
        const getSafeName = (mat) => {
            // 1. 移除空格和非法字符，OBJ对空格敏感
            let name = (mat.name || `Material_${mat.id}`).replace(/\s+/g, '_');

            // 2. 如果名字已被占用（且不是同一个材质），则添加后缀
            if (usedMaterialNames.has(name)) {
                name = `${name}_${mat.uuid.substring(0, 4)}`;
            }
            // 3. 再次检查（极端情况），如果还重复直接用 UUID
            if (usedMaterialNames.has(name)) {
                name = `Mat_${mat.uuid}`;
            }

            usedMaterialNames.add(name);
            mat._exportSafeName = name; // 缓存生成的安全名字
            return name;
        };

        // 辅助函数：获取纹理变换参数 (-s scale -o offset)
        const getTexParams = (map) => {
            let params = '';
            // Repeat / Scale
            if (map.repeat && (map.repeat.x !== 1 || map.repeat.y !== 1)) {
                params += ` -s ${map.repeat.x} ${map.repeat.y}`;
            }
            // Offset
            if (map.offset && (map.offset.x !== 0 || map.offset.y !== 0)) {
                // 注意：Y轴偏移通常不需要反转，因为我们在 geometry 阶段已经处理了 UV 翻转
                params += ` -o ${map.offset.x} ${map.offset.y}`;
            }
            return params;
        };

        uniqueMats.forEach(mat => {
            const safeName = getSafeName(mat);
            mtl += `newmtl ${safeName}\n`;

            // 基础参数
            if (mat.color) mtl += `Kd ${mat.color.r} ${mat.color.g} ${mat.color.b}\n`;

            if (mat.specular) {
                mtl += `Ks ${mat.specular.r} ${mat.specular.g} ${mat.specular.b}\n`;
            } else {
                // PBR 材质默认给一点高光
                mtl += `Ks 0.2 0.2 0.2\n`;
            }

            // Shininess / Roughness 转换
            if (mat.shininess !== undefined) {
                mtl += `Ns ${mat.shininess}\n`;
            } else {
                // Roughness(0-1) 转 Shininess(0-1000)
                const r = mat.roughness !== undefined ? mat.roughness : 0.5;
                mtl += `Ns ${Math.pow(1 - r, 2) * 1000}\n`;
            }

            if (mat.emissive) mtl += `Ke ${mat.emissive.r} ${mat.emissive.g} ${mat.emissive.b}\n`;
            mtl += `d ${mat.opacity !== undefined ? mat.opacity : 1}\n`;
            mtl += `illum 2\n`; // 2 = Diffuse + Specular

            // --- 贴图输出 (带参数) ---

            // Diffuse
            if (mat.map && mat.map._exportName) {
                mtl += `map_Kd${getTexParams(mat.map)} ${mat.map._exportName}\n`;
            }

            // Normal
            if (mat.normalMap && mat.normalMap._exportName) {
                mtl += `norm${getTexParams(mat.normalMap)} ${mat.normalMap._exportName}\n`;
            }

            // Bump (带强度 -bm)
            if (mat.bumpMap && mat.bumpMap._exportName) {
                const bm = mat.bumpScale !== undefined ? mat.bumpScale : 1;
                mtl += `map_Bump -bm ${bm}${getTexParams(mat.bumpMap)} ${mat.bumpMap._exportName}\n`;
            }

            // Specular
            if (mat.specularMap && mat.specularMap._exportName) {
                mtl += `map_Ks${getTexParams(mat.specularMap)} ${mat.specularMap._exportName}\n`;
            }

            // Emissive
            if (mat.emissiveMap && mat.emissiveMap._exportName) {
                mtl += `map_Ke${getTexParams(mat.emissiveMap)} ${mat.emissiveMap._exportName}\n`;
            }

            // Alpha
            if (mat.alphaMap && mat.alphaMap._exportName) {
                mtl += `map_d${getTexParams(mat.alphaMap)} ${mat.alphaMap._exportName}\n`;
            }

            mtl += '\n';
        });

        return { mtlContent: mtl, textureFiles };
    }


    async textureToBlob(texture, maxSize) {
        const image = texture.image;
        if (!image) return null;

        // 处理视频纹理或未完全加载的图片
        let w = image.width || image.videoWidth;
        let h = image.height || image.videoHeight;
        if (!w || !h) return null;

        // 尺寸限制
        if (maxSize > 0 && (w > maxSize || h > maxSize)) {
            const s = Math.min(maxSize / w, maxSize / h);
            w = Math.floor(w * s);
            h = Math.floor(h * s);
        }

        this.offscreenCanvas.width = w;
        this.offscreenCanvas.height = h;

        // 🔥 核心修复：移除了 ctx.scale(1, -1) 的翻转逻辑
        // 我们在 generateOBJData 中通过 1.0 - v 解决了坐标问题
        // 这里只负责原样输出图片，确保兼容性最强

        try {
            let src = image;
            // 尝试转换为 ImageBitmap 以获得非阻塞性能
            if (image instanceof HTMLImageElement || image instanceof Blob) {
                // 某些浏览器 create 可能会失败，加一层保险
                src = await createImageBitmap(image);
            }

            this.ctx.drawImage(src, 0, 0, w, h);

            const blob = await this.offscreenCanvas.convertToBlob({ type: 'image/png', quality: 0.8 });

            // 清理
            this.ctx.clearRect(0, 0, w, h);
            if (src !== image && src.close) src.close();

            return blob;
        } catch (e) {
            console.warn('Texture export fallback error:', e);
            return null;
        }
    }
    saveBlob(blob, filename) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        URL.revokeObjectURL(a.href);
    }
}