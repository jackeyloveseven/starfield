---
name: godot-3d-essentials
description: >
  Godot 4.x 3D scene setup: Camera3D, lights, WorldEnvironment (sky, ambient, tonemap, fog),
  StandardMaterial3D, GridMap and local vs global transforms, with a headless scene check. Use
  when a 3D scene renders black or washed out, a mesh is invisible, or a child rotates on the
  wrong axis. Not for spatial shaders (`godot-shaders`), bodies and raycasts (`godot-physics`) or
  camera feel (`camera-systems`).
---

# Godot 3D Essentials (4.x)

Assemble a 3D scene that shows what it should in the running game: a current camera, real
lights, an environment, materials and transforms.

## Workflow

1. **Check the renderer** (`forward_plus`, `mobile`, `gl_compatibility` in `project.godot`). Mobile and Compatibility lack SDFGI, SSIL, SSR and volumetric fog.
2. **One current `Camera3D` per viewport.** Godot's convention is -Z forward, +Y up.
3. **Light the scene in the scene itself** (`DirectionalLight3D` + `WorldEnvironment`), not via editor preview lights.
4. **Pick the tonemapper (`TONE_MAPPER_AGX` / Filmic)** before tuning light energy or glow.
5. **Materials**: `StandardMaterial3D` or `ShaderMaterial`.

## Gotchas

- **Fine in editor, dark/flat in game** -> missing runtime `DirectionalLight3D` / `WorldEnvironment`.
- **Washed-out or blown highlights** -> switch tonemapper from `Linear` to `AgX` or `Filmic` and lower `glow_intensity`.
- **Wrong camera renders** -> ensure only one camera has `current = true`.
- **Non-uniform scale distorts collision and lights** -> keep uniform scale on bodies.

## Related skills

- `camera-systems`: orbit, follow and first-person camera feel.
- `godot-shaders`: spatial shaders.
- `performance-optimization`: draw calls, lights, LOD and frame budget.
