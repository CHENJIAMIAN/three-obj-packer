> [English](MTLLoader_源码分析报告.en.md)

基于你提供的这段 `MTLLoader.js` 代码分析，这个加载器将 OBJ 配套的 MTL 材质解析为 Three.js 的 **`MeshPhongMaterial`**。

这意味着它**强制使用 Blinn-Phong 光照模型**，并且**不支持**根据 MTL 文件中的 `illum` 语句切换不同的光照模型（代码中完全忽略了 `illum` 关键字）。

以下是详细的分析：

### 1. 核心光照模型：Blinn-Phong
代码的第 405 行明确了最终创建的材质类型：
```javascript
this.materials[ materialName ] = new MeshPhongMaterial( params );
```
*   **结论**：无论 MTL 文件里写什么，它都会创建一个 `MeshPhongMaterial`。
*   **对应标准**：这相当于强制实现了 OBJ 标准中的 **`illum 2`**（包含漫反射 Diffuse 和高光 Specular）。

### 2. 参数支持情况
该代码将 MTL 的参数映射到了 `MeshPhongMaterial` 的属性上，具体支持如下：

| MTL 关键字 | Three.js 属性 | 含义 | 备注 |
| :--- | :--- | :--- | :--- |
| **Kd** | `color` | **漫反射颜色** | 基础颜色。 |
| **Ks** | `specular` | **高光颜色** | 决定高光的颜色和强度。 |
| **Ns** | `shininess` | **高光亮度/指数** | 决定高光的光斑大小（值越大光斑越小越锐利）。 |
| **Ke** | `emissive` | **自发光颜色** | 物体自身发出的光，不受场景光照影响。 |
| **d** / **tr** | `opacity` | **透明度** | `d < 1` 或 `tr > 0` 时开启 `transparent: true`。 |
| **Ka** | (忽略) | **环境光颜色** | **注意：** 虽然代码在 `parse` 阶段读取了 `Ka`，但在 `createMaterial_` 阶段**没有使用它**。Three.js 通常依赖场景中的 `AmbientLight`，而不是材质自身的 Ambient 属性。 |
| **illum** | (忽略) | **光照模型索引** | 代码中**完全没有读取** `illum` 标签。 |

### 3. 纹理贴图支持
除了基础颜色，该加载器还支持以下纹理贴图（基于 Phong 模型）：

*   **`map_kd`** -> `map`: 漫反射贴图（颜色纹理）。
*   **`map_ks`** -> `specularMap`: 高光贴图（控制哪些区域更亮）。
*   **`map_ke`** -> `emissiveMap`: 自发光贴图。
*   **`norm`** -> `normalMap`: 法线贴图（增加表面凹凸细节，不改变几何体）。
*   **`map_bump`** / **`bump`** -> `bumpMap`: 凹凸贴图（旧式的灰度凹凸）。
*   **`map_d`** -> `alphaMap`: 透明度贴图。

### 4. 总结：它支持什么？
这段代码**并不支持** OBJ 格式定义的完整光照模型列表（即不支持切换 `illum 0`, `illum 1` 等）。

它是一个**特定的实现**，无论 MTL 文件如何描述，它都只会表现为 **Phong (Blinn-Phong) 光照**。

*   **如果 MTL 中有 `Ks` 和 `Ns`**：表现为完整的 Phong 光照（有高光）。
*   **如果 MTL 中缺少 `Ks`**：`MeshPhongMaterial` 的默认高光颜色可能是深色或黑色，看起来就像 Lambert 漫反射（类似于 `illum 1`），但这取决于 Three.js 的默认值，而不是显式的模型切换。
*   **不支持 PBR**：它没有使用 `MeshStandardMaterial` 或 `MeshPhysicalMaterial`，因此不支持粗糙度（Roughness）、金属度（Metalness）等现代 PBR 属性。
