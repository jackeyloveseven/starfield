@tool
extends SceneTree

# ==============================================================================
# STARFIELD // HEADLESS SHADER COMPILE HARNESS (GODOT 4.3)
#
# WHY THIS FILE EXISTS
#   godot/shaders/celestial_planet.gdshader is not referenced by any .tscn, so the
#   old "scene loads -> shader gets compiled" CI path never touched it. This
#   harness loads every shader in SHADER_PATHS as a Shader resource (and asserts
#   that list covers every .gdshader on disk), so the engine shader frontend runs
#   regardless of scene references:
#     Shader::set_code() -> ShaderPreprocessor -> RenderingServer::shader_set_code()
#   Under --headless the engine installs the dummy renderer (verified in
#   4.3-stable: servers/display_server_headless.h -> RasterizerDummy::make_current(),
#   and servers/rendering/dummy/storage/material_storage.cpp still calls the real
#   ShaderCompiler::compile() and records the uniform table). Therefore
#   Shader.get_shader_uniform_list() is a genuine compile probe in headless mode,
#   not an empty stub.
#
# WHAT IT PROVES
#   * every shader file listed below exists and loads as a Shader resource
#   * the file declares the expected shader_type (resource-level parse)
#   * the shader frontend accepts the code far enough to report the uniform table
#   * the uniforms reported by the engine match the uniforms declared in the text
#     (a rejected shader leaves that table empty or incomplete => SHADER ERROR)
#   * every .gdshader on disk is covered by SHADER_PATHS (new shaders cannot be
#     added silently without being compiled by CI)
#
# WHAT IT CANNOT PROVE
#   * GPU pipeline creation (SPIR-V generation, Vulkan/D3D12 driver linking)
#   * visual correctness / performance / mobile behaviour
#   Those need a real GPU host, see the "Shader verification" section of
#   godot/README.md. Errors that only occur after the uniform table is parsed
#   (inside function bodies) are also caught by the stderr gate documented there.
#
# RUN (on a machine with Godot 4.3 installed):
#   godot --headless --path godot -s res://tests/test_shaders_compile.gd
#   echo $LASTEXITCODE         # 0 = pass, 1 = at least one SHADER ERROR
# ==============================================================================

const EXPECTED_SHADER_TYPE = "spatial"
const SHADER_DIR = "res://shaders"
const SHADER_PATHS = [
	"res://shaders/black_hole.gdshader",
	"res://shaders/celestial_planet.gdshader",
	"res://shaders/origami_paper.gdshader",
]

var _errors: int = 0
var _checked: int = 0

func _init() -> void:
	print("=================================================================")
	print(" STARFIELD // HEADLESS SHADER COMPILE HARNESS (GODOT 4.3)")
	print("=================================================================")
	var engine_version: Dictionary = Engine.get_version_info()
	print(" engine version : %s.%s (expected 4.3.x)" % [engine_version["major"], engine_version["minor"]])
	print(" headless flag  : %s" % str(OS.get_cmdline_args().has("--headless")))
	print(" expected type  : %s" % EXPECTED_SHADER_TYPE)

	var type_regex := RegEx.new()
	type_regex.compile("(?m)^[ \\t]*shader_type[ \\t]+([A-Za-z_][A-Za-z0-9_]*)[ \\t]*;")
	var uniform_regex := RegEx.new()
	uniform_regex.compile("(?m)^[ \\t]*uniform[ \\t]+([A-Za-z_][A-Za-z0-9_]*)[ \\t]+([A-Za-z_][A-Za-z0-9_]*)")

	for path in SHADER_PATHS:
		_verify_shader(String(path), type_regex, uniform_regex)

	_verify_coverage()

	print("\n" + "=".repeat(65))
	if _errors > 0:
		print(" RESULT: FAIL - %d SHADER ERROR(s), %d shader file(s) checked" % [_errors, _checked])
		print("=".repeat(65))
		quit(1)
		return

	print(" RESULT: PASS - %d shader file(s) reached the shader frontend" % _checked)
	print(" NOTE: --headless uses the dummy renderer; GPU pipeline creation and")
	print("       on-device visuals still need a real GPU host (godot/README.md).")
	print("=".repeat(65))
	quit(0)

func _verify_shader(path: String, type_regex: RegEx, uniform_regex: RegEx) -> void:
	print("\n[SHADER] %s" % path)
	if not ResourceLoader.exists(path):
		_fail(path, "the path does not exist inside the project (res:// mapping is broken)")
		return
	var resource := ResourceLoader.load(path)
	if resource == null:
		_fail(path, "ResourceLoader.load() returned null")
		return
	if not (resource is Shader):
		_fail(path, "loaded resource is not a Shader (got %s)" % resource.get_class())
		return
	var shader := resource as Shader
	_checked += 1
	var code := shader.get_code()
	if code.strip_edges().is_empty():
		_fail(path, "Shader.get_code() is empty (the preprocessor rejected the file)")
		return
	_verify_type(path, shader, code, type_regex)
	var declared := _declared_uniforms(code, uniform_regex)
	var reported := _reported_uniforms(shader)
	print("    uniform count (source)  : %d" % declared.size())
	print("    uniform count (engine)  : %d" % reported.size())
	if reported.is_empty():
		_fail(path, "engine reported 0 uniforms -> the shader frontend rejected this file")
		return
	print("    engine uniform names    : %s" % _join(reported))
	var missing := _diff(declared, reported)
	if not missing.is_empty():
		_fail(path, "declared in source but not reported by the engine: %s" % _join(missing))
	var extra := _diff(reported, declared)
	if not extra.is_empty():
		_note(path, "reported by the engine but not declared in source: %s" % _join(extra))
	print("    [OK] %s -> %d uniform(s) verified" % [path.get_file(), reported.size()])

func _verify_type(path: String, shader: Shader, code: String, type_regex: RegEx) -> void:
	var mode := shader.get_mode()
	var type_match := type_regex.search(code)
	if type_match == null:
		_fail(path, "no 'shader_type <type>;' declaration in the source text")
	elif type_match.get_string(1) != EXPECTED_SHADER_TYPE:
		_fail(path, "declares shader_type '%s', expected '%s'" % [type_match.get_string(1), EXPECTED_SHADER_TYPE])
	if mode != Shader.MODE_SPATIAL:
		_fail(path, "Shader.get_mode() = %d, expected Shader.MODE_SPATIAL (%d)" % [mode, Shader.MODE_SPATIAL])
	else:
		print("    shader_type             : spatial (Shader.MODE_SPATIAL)")

func _declared_uniforms(code: String, uniform_regex: RegEx) -> Array:
	var names := []
	for hit in uniform_regex.search_all(code):
		var uniform_name := hit.get_string(2)
		if not names.has(uniform_name):
			names.append(uniform_name)
	names.sort()
	return names

func _reported_uniforms(shader: Shader) -> Array:
	var names := []
	for entry in shader.get_shader_uniform_list():
		if not (entry is Dictionary):
			continue
		var info: Dictionary = entry
		if not info.has("name"):
			continue
		var uniform_name := String(info["name"])
		if not names.has(uniform_name):
			names.append(uniform_name)
	names.sort()
	return names

func _verify_coverage() -> void:
	print("\n[COVERAGE] scanning %s for .gdshader files" % SHADER_DIR)
	var dir := DirAccess.open(SHADER_DIR)
	if dir == null:
		_fail(SHADER_DIR, "cannot open the shader directory, coverage cannot be asserted")
		return
	var on_disk := []
	for file_name in dir.get_files():
		if String(file_name).ends_with(".gdshader"):
			on_disk.append(String(file_name))
	on_disk.sort()
	var covered := 0
	for file_name in on_disk:
		var path := "%s/%s" % [SHADER_DIR, file_name]
		if SHADER_PATHS.has(path):
			covered += 1
			print("    [OK] %s is exercised" % path)
		else:
			_fail(path, "shader is not listed in SHADER_PATHS, so the harness never compiles it")
	print("    coverage: %d/%d .gdshader file(s) exercised" % [covered, on_disk.size()])
	if on_disk.is_empty():
		_fail(SHADER_DIR, "no .gdshader file found in the shader directory")

func _diff(expected: Array, actual: Array) -> Array:
	var out := []
	for item in expected:
		if not actual.has(item):
			out.append(item)
	return out

func _join(names: Array) -> String:
	var text := ""
	var shown := 0
	for name in names:
		if shown >= 20:
			text += ", ..."
			break
		if shown > 0:
			text += ", "
		text += String(name)
		shown += 1
	return text

func _fail(path: String, message: String) -> void:
	_errors += 1
	print("    SHADER ERROR: %s: %s" % [path, message])

func _note(path: String, message: String) -> void:
	print("    SHADER NOTE: %s: %s" % [path, message])
