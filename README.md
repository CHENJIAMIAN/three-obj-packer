[English](./README.en.md)

<!-- codex-github-rules:bilingual-summary -->
> **中文简介**：基于 Three.js 的高性能 OBJ、MTL 与纹理导出工具
>
> **English summary**: A high-performance OBJ, MTL, and texture export tool built with Three.js

---
# Three.js OBJ/MTL Exporter (High Precision & Optimized)

一个基于 Three.js 的高性能 OBJ + MTL + 纹理导出工具，支持导出精度调节、网格简化（Mesh Simplification）和纹理自动打包。

## ✨ 特性 (Features)

- **📦 一键打包导出**：自动将 OBJ 模型、MTL 材质文件和所有相关纹理图片打包成一个 ZIP 文件。
- **🎯 精度可调**：提供三种导出预设，满足不同场景需求：
    - **High (高精度)**：保留原始几何细节，适用于存档或高端渲染。
    - **Balanced (中等)**：平衡质量与体积，推荐用于一般用途。
    - **Low (低精度/Web优化)**：利用 `meshoptimizer` 进行网格简化，大幅减小体积，适合网络传输。
- **🖼️ 智能纹理处理**：
    - 并行处理纹理导出，提升速度。
    - 支持纹理尺寸限制（如限制为 1024px 或 256px）。
    - 自动处理 PBR 材质到 OBJ/MTL (Phong) 的属性映射。
    - 修复纹理颜色空间问题，确保导出颜色一致。
- **💻 现代化 UI**：内置基于 Vue 3 + Element Plus 的导出配置对话框。

## 🛠️ 技术栈 (Tech Stack)

- **Core**: Three.js, JavaScript (ES6+)
- **UI**: Vue 3, Element Plus
- **Build**: Vite
- **Optimization**: meshoptimizer (WASM) for mesh simplification
- **Utils**: JSZip (Compression), FileSaver

## 🚀 快速开始 (Getting Started)

### 安装依赖

```bash
npm install
```

### 启动开发服务器

```bash
npm run dev
```

### 构建生产版本

```bash
npm run build
```

## 📖 文档 (Documentation)

更多技术细节和原理说明，请参考 `docs/` 目录下的文档：

- [OBJExporter 源码分析](docs/OBJExporter_源码分析报告.md)
- [MTLLoader 源码分析](docs/MTLLoader_源码分析报告.md)
- [Web端 OBJ/MTL 导出方案调研](docs/Web端OBJ_MTL_纹理导出方案调研报告.md)
- [纹理颜色修复原理说明](docs/纹理颜色修复原理说明.md)

## 📝 使用示例 (Usage)

在你的代码中引入 `OBJZipExporter` 并调用 `export` 方法：

```javascript
import { OBJZipExporter } from './OBJZipExporter.js';

// 初始化导出器
const exporter = new OBJZipExporter(renderer);

// 导出场景或模型
// preset 可选值: 'ARCHIVE' (High), 'STANDARD' (Balanced), 'PREVIEW' (Low)
const zipBlob = await exporter.export(scene, 'my-model', { preset: 'STANDARD' });

// 结果 zipBlob 已经自动触发下载，也可以根据需要自行处理
```

## 📄 License

[MIT](LICENSE)
