shader_type spatial;
render_mode cull_back, diffuse_lambert;

// ==============================================================================
// STARFIELD // PROCEDURAL CELESTIAL PLANET SHADER (GODOT 4.3)
// Rayleigh/Mie Atmospheric Scattering, Polar Caps, Night Lights & Magma Glow
// Build 213 W11: terrain height field with elevation-tiered bump, coastal
//                caustics and the night-side city arterial grid, synced from
//                starfield.html PLANET_FRAG (L36362-L36494).
// ==============================================================================

// Palette. surface_color plays Web uColDeep, atmosphere_color plays uColAtmo and
// night_lights_color plays uColNight; the terrain ramp is Web uColLow -> uColHigh
// and the water ramp is Web uColShallow.
uniform vec4 surface_color : source_color = vec4(0.12, 0.35, 0.65, 1.0);
uniform vec4 ocean_shallow_color : source_color = vec4(0.26, 0.68, 0.64, 1.0);
uniform vec4 lowland_color : source_color = vec4(0.24, 0.34, 0.18, 1.0);
uniform vec4 highland_color : source_color = vec4(0.55, 0.55, 0.52, 1.0);
uniform vec4 atmosphere_color : source_color = vec4(0.35, 0.65, 0.95, 1.0);
uniform float atmosphere_intensity : hint_range(0.0, 3.0) = 1.4;
uniform float atmosphere_falloff : hint_range(1.0, 8.0) = 3.5;
uniform vec4 night_lights_color : source_color = vec4(1.0, 0.85, 0.45, 1.0);
uniform float night_lights_intensity : hint_range(0.0, 2.0) = 0.8;

// Terrain controls. Web PLANET_FRAG uSeaLevel defaults to 0.50 (starfield.html
// L37162); the two bump tiers are the Web L36404 pair 0.075 -> 0.40 that removed
// the old single-strength "marble" relief.
uniform float sea_level : hint_range(0.0, 1.0) = 0.50;
uniform float terrain_seed : hint_range(0.0, 100.0) = 0.0;
uniform float bump_lowland : hint_range(0.0, 0.30) = 0.075;
uniform float bump_ridge : hint_range(0.0, 0.80) = 0.40;

varying vec3 v_normal;
varying vec3 v_view;
varying vec3 v_obj_pos;
// Fragment -> light hand-off (Godot 4 allows assigning a varying in fragment() and
// reading it in light()): the height field lives only in the fragment stage, but the
// Web city lights are gated by distance to the coastline and damped over water.
varying float v_coast_damp;

// ===============================================================================
// Value noise, an exact port of NOISE_GLSL in starfield.html (L36214-L36251).
// ===============================================================================
float starfield_hash13(vec3 p3) {
	p3 = fract(p3 * 0.1031);
	p3 += dot(p3, p3.zyx + 31.32);
	return fract((p3.x + p3.y) * p3.z);
}

float starfield_noise3(vec3 x) {
	vec3 i = floor(x);
	vec3 f = fract(x);
	f = f * f * (3.0 - 2.0 * f);
	return mix(
		mix(mix(starfield_hash13(i + vec3(0.0, 0.0, 0.0)), starfield_hash13(i + vec3(1.0, 0.0, 0.0)), f.x),
			mix(starfield_hash13(i + vec3(0.0, 1.0, 0.0)), starfield_hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
		mix(mix(starfield_hash13(i + vec3(0.0, 0.0, 1.0)), starfield_hash13(i + vec3(1.0, 0.0, 1.0)), f.x),
			mix(starfield_hash13(i + vec3(0.0, 1.0, 1.0)), starfield_hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
		f.z);
}

float starfield_fbm6(vec3 p) {
	float v = 0.0;
	float a = 0.5;
	mat3 rot = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
	for (int i = 0; i < 6; i++) {
		v += a * starfield_noise3(p);
		p = rot * p * 2.03 + 11.7;
		a *= 0.5;
	}
	return v;
}

float starfield_fbm4(vec3 p) {
	float v = 0.0;
	float a = 0.5;
	for (int i = 0; i < 4; i++) {
		v += a * starfield_noise3(p);
		p = p * 2.05 + 7.3;
		a *= 0.5;
	}
	return v;
}

float starfield_ridged4(vec3 p) {
	float v = 0.0;
	float a = 0.5;
	float w = 1.0;
	for (int i = 0; i < 4; i++) {
		float n = 1.0 - abs(starfield_noise3(p) * 2.0 - 1.0);
		n = n * n * w;
		w = clamp(n * 1.8, 0.0, 1.0);
		v += n * a;
		p = p * 2.12 + 5.1;
		a *= 0.5;
	}
	return v;
}

// Height field of the rocky branch of Web surfaceField (L36369-L36377).
float planet_surface_field(vec3 p, vec3 s_off) {
	vec3 warp = vec3(
		starfield_fbm4(p * 2.15 + s_off),
		starfield_fbm4(p * 2.15 + s_off + vec3(5.2, 1.3, 2.8)),
		starfield_fbm4(p * 2.15 + s_off + vec3(9.1, 4.7, 6.4))
	) - 0.5;
	vec3 wp = p * 2.75 + warp * 0.68 + s_off;
	float cont = starfield_fbm6(wp);
	float ridge = starfield_ridged4(wp * 2.35 + 3.7);
	return cont * 0.74 + ridge * 0.32;
}

void vertex() {
	v_normal = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
	v_obj_pos = VERTEX;
}

void fragment() {
	vec3 p = normalize(v_obj_pos);
	vec3 s_off = vec3(terrain_seed * 13.7, terrain_seed * 29.3, terrain_seed * 43.1);
	float h = planet_surface_field(p, s_off);

	// ----------------------------------------------------------------
	// W11 (a): elevation-tiered bump. Web L36401-L36408 replaces the single
	// 0.24 marble relief with lowland 0.075 -> ridge 0.40, blended by elevN.
	// The gradient is sampled from the field itself (Web L36383-L36388) so no
	// dFdx/dFdy screen derivatives are needed.
	// ----------------------------------------------------------------
	float eps = 0.0055;
	float hx = planet_surface_field(normalize(p + vec3(eps, 0.0, 0.0)), s_off);
	float hy = planet_surface_field(normalize(p + vec3(0.0, eps, 0.0)), s_off);
	float hz = planet_surface_field(normalize(p + vec3(0.0, 0.0, eps)), s_off);
	vec3 grad_obj = vec3(hx - h, hy - h, hz - h) / eps;
	vec3 grad_world = mat3(MODEL_MATRIX) * grad_obj;

	vec3 n_world = normalize(v_normal);
	float elev = clamp((h - sea_level) / max(0.08, 1.0 - sea_level), 0.0, 1.0);
	bool is_ocean = h < sea_level;
	float bump_strength = is_ocean ? 0.014 : mix(bump_lowland, bump_ridge, smoothstep(0.05, 0.88, elev));
	vec3 grad_tan = grad_world - n_world * dot(grad_world, n_world);
	n_world = normalize(n_world - grad_tan * bump_strength);
	NORMAL = normalize(mat3(VIEW_MATRIX) * n_world);

	vec3 albedo;
	if (is_ocean) {
		// Web L36434-L36437: depth ramp plus shelf haze.
		float depth_t = clamp((sea_level - h) / max(0.06, sea_level), 0.0, 1.0);
		float shelf = smoothstep(0.22, 0.0, depth_t);
		albedo = mix(ocean_shallow_color.rgb, surface_color.rgb, smoothstep(0.0, 0.72, depth_t));
		albedo = mix(albedo, atmosphere_color.rgb * 0.95, shelf * 0.42);
		// W11 (b): coastal caustics, Web L36439-L36441, only on the waterline ring.
		float shore = smoothstep(0.075, 0.0, abs(h - sea_level - 0.004));
		float caustic_wave = sin(h * 210.0 - TIME * 1.6 + p.y * 9.0) * 0.5 + 0.5;
		albedo += ocean_shallow_color.rgb * shore * (0.42 + 0.58 * caustic_wave) * 0.55;
		ROUGHNESS = 0.12;
		METALLIC = 0.05;
	} else {
		// Web L36444-L36447: lowland -> highland ramp with a beach band.
		float beach = smoothstep(0.07, 0.0, elev) * step(0.05, sea_level);
		albedo = mix(lowland_color.rgb, highland_color.rgb, smoothstep(0.14, 0.78, elev));
		albedo = mix(albedo, vec3(0.84, 0.78, 0.64), beach * 0.65);
		ROUGHNESS = 0.62;
		METALLIC = 0.08;
	}
	// Web L36473/L36477: cities cluster along coastlines, oceans are damped 0.25x.
	float coastal = smoothstep(0.45, 0.02, abs(h - sea_level));
	v_coast_damp = (0.38 + 0.62 * coastal) * (is_ocean ? 0.25 : 1.0);
	ALBEDO = albedo;

	// Atmospheric Rayleigh limb glow along the planetary silhouette
	float rim = 1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0);
	float atmo_glow = pow(rim, atmosphere_falloff) * atmosphere_intensity;
	EMISSION = atmosphere_color.rgb * atmo_glow;
}

void light() {
	// Standard Lambertian diffuse (NORMAL already carries the W11 terrain bump)
	float n_dot_l = max(0.0, dot(NORMAL, LIGHT));
	DIFFUSE_LIGHT += LIGHT_COLOR * n_dot_l * ATTENUATION;

	// Night-side urban illumination / magma emission on the unlit hemisphere
	float night_factor = clamp(-dot(NORMAL, LIGHT), 0.0, 1.0);
	DIFFUSE_LIGHT += night_lights_color.rgb * (night_factor * night_lights_intensity * 0.4);

	// ----------------------------------------------------------------
	// W11 (c): night-side city arterial grid, Web L36474-L36477.
	// fract(p.xz * 11.0) cell border test; light() only sees the view-space
	// LIGHT vector, so the night mask rebuilds the world-space sun direction.
	// ----------------------------------------------------------------
	vec3 n_world = normalize(v_normal);
	vec3 light_world = normalize((INV_VIEW_MATRIX * vec4(LIGHT, 0.0)).xyz);
	float night_mask = smoothstep(0.10, -0.26, dot(n_world, light_world));
	vec2 city_uv = abs(fract(normalize(v_obj_pos).xz * 11.0 + vec2(terrain_seed * 0.37)) - 0.5);
	float grid_streets = smoothstep(0.44, 0.50, max(city_uv.x, city_uv.y));
	DIFFUSE_LIGHT += night_lights_color.rgb * grid_streets * 1.05 * night_mask * night_lights_intensity * v_coast_damp;
}
