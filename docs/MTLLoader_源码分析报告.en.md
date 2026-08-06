> [中文](MTLLoader_源码分析报告.md)

Based on the supplied `MTLLoader.js` code, this loader parses MTL materials that
accompany OBJ files into Three.js **`MeshPhongMaterial`** instances.

This means it **forces the Blinn-Phong lighting model** and **does not support**
switching lighting models according to an MTL file's `illum` statement. The code
completely ignores the `illum` keyword.

The detailed analysis follows.

### 1. Core lighting model: Blinn-Phong

Line 405 explicitly creates this final material type:
```javascript
this.materials[ materialName ] = new MeshPhongMaterial( params );
```
* **Conclusion**: regardless of what the MTL file declares, the loader creates a
  `MeshPhongMaterial`.
* **Corresponding standard behavior**: this is equivalent to forcing **`illum 2`**
  in the OBJ standard, with diffuse and specular lighting.

### 2. Supported parameters

The code maps MTL parameters to `MeshPhongMaterial` properties as follows:

| MTL keyword | Three.js property | Meaning | Notes |
| :--- | :--- | :--- | :--- |
| **Kd** | `color` | **Diffuse color** | Base color. |
| **Ks** | `specular` | **Specular color** | Determines highlight color and intensity. |
| **Ns** | `shininess` | **Specular brightness/exponent** | Determines highlight size; larger values make it smaller and sharper. |
| **Ke** | `emissive` | **Emissive color** | Light emitted by the object itself, unaffected by scene lighting. |
| **d** / **tr** | `opacity` | **Opacity** | Enables `transparent: true` when `d < 1` or `tr > 0`. |
| **Ka** | (ignored) | **Ambient color** | **Note:** the code reads `Ka` during `parse`, but does **not use it** in `createMaterial_`. Three.js normally relies on scene `AmbientLight`, not an ambient material property. |
| **illum** | (ignored) | **Lighting-model index** | The code does **not read** the `illum` tag at all. |

### 3. Texture-map support

In addition to base color, the loader supports these Phong-model texture maps:

* **`map_kd`** -> `map`: diffuse map (color texture).
* **`map_ks`** -> `specularMap`: specular map (controls which areas are brighter).
* **`map_ke`** -> `emissiveMap`: emissive map.
* **`norm`** -> `normalMap`: normal map (adds surface-detail illusion without
  changing geometry).
* **`map_bump`** / **`bump`** -> `bumpMap`: bump map (legacy grayscale bumping).
* **`map_d`** -> `alphaMap`: opacity map.

### 4. Summary: what does it support?

This code **does not support** the complete lighting-model list defined by OBJ;
in particular, it cannot switch between `illum 0`, `illum 1`, and similar modes.

It is a **specific implementation**: regardless of the MTL description, it
renders only with **Phong (Blinn-Phong) lighting**.

* **When the MTL contains `Ks` and `Ns`**: it presents full Phong lighting with
  highlights.
* **When `Ks` is absent**: the default `MeshPhongMaterial` specular color may be
  dark or black, so it can look like Lambert diffuse lighting, similar to
  `illum 1`. That is due to Three.js defaults, not explicit model switching.
* **No PBR support**: it does not use `MeshStandardMaterial` or
  `MeshPhysicalMaterial`, so modern PBR attributes such as roughness and
  metalness are unsupported.
