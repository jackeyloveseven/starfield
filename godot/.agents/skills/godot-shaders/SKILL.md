---
name: godot-shaders
description: >
  Godot 4.x Shading Language syntax and pipeline: canvas_item, spatial and particle shaders,
  built-ins, ShaderMaterial wiring, a headless compile check and 3.x porting. Use for a .gdshader,
  a SHADER ERROR, shader parameters set from GDScript, or an effect that looks washed out or sorts
  wrong. Not for effect maths such as dissolve or outline (`shader-programming`).
---

# Godot Shaders (4.x)

Write `.gdshader` files in the Godot Shading Language, wire them to materials, and prove
they compile. The effect technique (the maths of a dissolve, outline, toon ramp) lives in
`shader-programming`; this skill covers Godot's syntax, built-ins and pipeline.

## Core workflow

1. **Pick the shader type** on the first line: `shader_type canvas_item;` or `shader_type spatial;`.
2. **Write the output the type expects:** `COLOR` in `canvas_item`; `ALBEDO`, `EMISSION`, `ROUGHNESS`, `METALLIC` in `spatial`.
3. **Expose tunables as `uniform`s** with hints (`source_color`, `hint_range`).
4. **Compile every shader headless** and grep for `SHADER ERROR|Shader compilation failed`.

## Gotchas

- **3.x -> 4.x renames**: `SCREEN_TEXTURE` -> `uniform sampler2D x : hint_screen_texture;`; `hint_color` -> `source_color`.
- **Wrong output variable**: In spatial `fragment()`, write `ALBEDO`, not `COLOR`.
- **Color uniforms without `source_color`** are treated as raw linear values and look washed out or dark.
- **Object drawn in wrong order / skips SSAO (3D)** -> writing `ALPHA` moves the material to the transparent pass; use `ALPHA_SCISSOR_THRESHOLD` for hard cutouts.
- **`load()` alone does not compile a shader**: call `shader.get_shader_uniform_list()` to force compile in headless tests.
- **`discard` breaks early depth testing** on mobile GPUs; prefer alpha blending where possible.

## Related skills

- `shader-programming` for effect math.
- `godot-3d-essentials` for materials, lights and environment.
