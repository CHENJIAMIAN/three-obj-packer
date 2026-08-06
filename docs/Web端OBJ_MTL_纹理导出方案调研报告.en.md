# Web OBJ + MTL + Texture Export Solution Research Report

> [中文](Web端OBJ_MTL_纹理导出方案调研报告.md)

## Research conclusion

There is currently **no** ready-made, single, out-of-the-box library that can
perfectly export a complete package containing OBJ geometry, MTL material
definitions, and every associated texture image in a Web environment, especially
in Three.js.

### Current tooling
1. **THREE.OBJExporter**:
   - **Strength**: built into Three.js and stable for geometry handling.
   - **Weakness**: does **not support** `.mtl` export or texture-file export. It
     produces only `.obj` text content.

2. **THREE.MTLExporter**:
   - `MTLExporter` existed in old Three.js examples, but is now mostly unmaintained
     or replaced by GLTF. It normally needs manual intervention to match OBJ
     correctly.

3. **GLTF (recommended alternative)**:
   - The industry standard for Web 3D export is **GLTF/GLB**, which natively
     embeds geometry, materials, and textures in one file.
   - It cannot be used where the project is required to use OBJ.

## Recommended approach: custom implementation

To export the full OBJ + MTL + texture package, build a custom workflow with the
following steps.

### 1. Generate geometry (.obj)
Use `THREE.OBJExporter` to generate the geometry-data string.

### 2. Generate materials (.mtl)
Write a custom function that traverses Three.js materials and produces an `.mtl`
string.
- Map `MeshStandardMaterial` / `MeshPhongMaterial` properties to MTL tags such as
  `Kd`, `Ks`, and `Ns`.
- Detect texture maps such as `map` and `normalMap`, and write filenames into MTL
  tags such as `map_Kd` and `map_Bump`.

### 3. Extract textures (images)
Convert textures used in the scene into downloadable Blob files.
- Draw texture images onto an HTML `<canvas>`.
- Convert the canvas to Blob data in PNG/JPG format.

### 4. Package (ZIP)
Use **JSZip** to package all resources into one downloadable archive.
- `model.obj`
- `model.mtl`
- `textures/texture1.png`
- `textures/texture2.png`

## Limitations and risks (for reporting)

Although this custom approach can export the assets, inherent limitations remain
because OBJ is an old format and the Web environment has constraints.

### 1. Format limitations (OBJ/MTL is outdated)
* **No PBR support**: OBJ/MTL predates modern physically based rendering (PBR) and
  uses the older Blinn-Phong lighting model.
  * *Impact*: Three.js `MeshStandardMaterial` properties such as **metalness** and
    **roughness** cannot be represented natively in a standard MTL file. Exported
    models look different in other software, often with a plastic appearance.
  * *Workaround*: some applications support non-standard MTL extensions such as
    `map_Pr` and `map_Pm`, but compatibility varies.
* **Static geometry only**: OBJ does **not support** animation, skinning, or
  skeletal binding. It is appropriate only for static meshes.
* **Simple hierarchy**: groups are supported, but the format lacks scene-graph
  capabilities comparable to GLTF.

### 2. Technical and performance limits
* **Browser-memory limits**: generating a ZIP containing high-resolution textures
  in the browser consumes substantial memory.
  * *Risk*: exporting very large models or 4K/8K textures can crash browser tabs
    on memory-constrained devices, especially mobile devices.
* **Texture formats**: textures must be converted to standard PNG/JPG. Compressed
  GPU textures such as KTX/DDS must be decoded first, which is computationally
  expensive and slow.

### 3. Implementation complexity
* **Maintenance cost**: no standard library covers this exact
  "Three.js to OBJ+MTL+Zip" workflow, so custom code is required. The code must
  be maintained if Three.js changes its internal material structures.
* **Fidelity loss**: due to the format mismatch (PBR -> Blinn-Phong), exported
  visuals can **never** match the Web view 1:1.

### 4. Final recommendation

For **perfect visual fidelity** or **editing in modern tools** such as Blender,
Maya, or Unity, **GLTF/GLB** is clearly superior. Use this OBJ+MTL approach only
when downstream requirements explicitly demand legacy OBJ support.
