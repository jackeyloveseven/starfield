class_name AnomalyChain
extends RefCounted

# ==============================================================================
# STARFIELD // DEEP-CHOICE ANOMALY CHAIN RUNTIME (GODOT 4.3)
# Loads src/data/anomaly-chains.json (schema "sf.anomaly-chains", 30 chains,
# 3 stages, 2 branches per node, 8 enumerated routes, 30 hidden bond endings).
#
# COMPATIBILITY LAYER (the Godot project lives in godot/, the JSON lives in
# src/data/): res:// only mounts godot/, so the loader probes
#   1. res://data/anomaly-chains.json          (vendored copy for exports)
#   2. res://../src/data/anomaly-chains.json   (repo checkout)
#   3. <globalized project root>/../src/data/anomaly-chains.json  (dev builds)
# The file is NEVER copied or mutated here; a missing file is reported as
# last_error instead of crashing the boot.
#
# The structure is adopted as-is (chains array + nodes object + routes array),
# with tolerant readers for the parts the runtime does not need: {zh,en} text
# pairs tolerate a missing language, effects tolerate a missing refineMult, and
# unknown keys survive untouched so a schema bump cannot break the port.
# ==============================================================================

signal chain_started(chain_id: String, title_zh: String)
signal branch_chosen(node_id: String, branch_id: String, tone: String, effects: Dictionary)
signal chain_finished(summary: Dictionary)

const SCHEMA_ID: String = "sf.anomaly-chains"
const SCHEMA_MAJOR: int = 1
const STAGES_PER_CHAIN: int = 3
const BRANCHES_PER_NODE: int = 2
const ROUTES_PER_CHAIN: int = 8
const EFFECT_KEYS = ["dust", "fuel", "refineMult", "cores", "pirateAmbush", "escortBond"]
const TONES = ["risk", "safe", "bond"]
const TIERS = ["gold", "silver", "ash"]

const DATA_CANDIDATES = [
	"res://data/anomaly-chains.json",
	"res://../src/data/anomaly-chains.json",
]

const DEV_DATA_RELATIVE = ["..", "src", "data", "anomaly-chains.json"]

# --- typed records (populated by the parsers below) ---------------------------

class Ending:
	var id: String = ""
	var tier: String = ""
	var title_zh: String = ""
	var title_en: String = ""
	var log_zh: String = ""
	var log_en: String = ""
	var requires_bond: int = 0

class BranchRecord:
	var id: String = ""
	var tone: String = ""
	var text_zh: String = ""
	var text_en: String = ""
	var log_zh: String = ""
	var log_en: String = ""
	var effects: Dictionary = {}
	var next_id: String = ""
	var ending: Ending = null
	var hidden_ending: Ending = null

class NodeRecord:
	var id: String = ""
	var stage: int = 0
	var text_zh: String = ""
	var text_en: String = ""
	var branches: Array = []

class RouteRecord:
	var id: String = ""
	var branches: Array = []
	var effects: Dictionary = {}
	var bond_accumulated: int = 0
	var ending_id: String = ""
	var hidden_unlocked: bool = false
	var hidden_requires_bond: int = 0

class Chain:
	var id: String = ""
	var theme: String = ""
	var title_zh: String = ""
	var title_en: String = ""
	var hook_zh: String = ""
	var hook_en: String = ""
	var tags: Array = []
	var start: String = ""
	var stage_count: int = 0
	var nodes: Dictionary = {}
	var routes: Array = []

# --- loaded document ----------------------------------------------------------

var loaded: bool = false
var source_path: String = ""
var schema: String = ""
var version: String = ""
var themes: Array = []
var stats: Dictionary = {}
var bands: Dictionary = {}
var chains: Dictionary = {}
var chain_order: Array = []
var last_error: String = ""

# --- runtime session ----------------------------------------------------------

var active_chain: Chain = null
var active_node_id: String = ""
var chosen: Array = []
var bond_total: int = 0
var effects_total: Dictionary = {}
var pending_refine: float = 1.0
var finished: bool = false
var ending: Dictionary = {}

# ------------------------------------------------------------------------------
# 1. Localisation / number helpers (tolerant readers)
# ------------------------------------------------------------------------------

func _localized(container: Variant, key: String, lang: String) -> String:
	if typeof(container) != TYPE_DICTIONARY:
		return ""
	var source: Dictionary = container
	var text: Variant = source.get(key, null)
	if typeof(text) != TYPE_DICTIONARY:
		return ""
	var map: Dictionary = text
	return String(map.get(lang, ""))

func _int_of(value: Variant, default_value: int) -> int:
	match typeof(value):
		TYPE_INT:
			return int(value)
		TYPE_FLOAT:
			if is_finite(float(value)):
				return int(floor(float(value)))
			return default_value
		TYPE_STRING:
			if String(value).is_valid_int():
				return String(value).to_int()
			return default_value
		_:
			return default_value

func _float_of(value: Variant, default_value: float) -> float:
	match typeof(value):
		TYPE_INT, TYPE_FLOAT:
			var number: float = float(value)
			return number if is_finite(number) else default_value
		TYPE_STRING:
			if String(value).is_valid_float():
				return String(value).to_float()
			return default_value
		_:
			return default_value

func _string_of(value: Variant, default_value: String = "") -> String:
	if typeof(value) == TYPE_STRING:
		return String(value)
	return default_value

func _effects_of(source: Variant) -> Dictionary:
	var out: Dictionary = {"dust": 0, "fuel": 0, "refineMult": 1.0,
		"cores": 0, "pirateAmbush": 0, "escortBond": 0}
	if typeof(source) != TYPE_DICTIONARY:
		return out
	var dict: Dictionary = source
	out["dust"] = _int_of(dict.get("dust", 0), 0)
	out["fuel"] = _int_of(dict.get("fuel", 0), 0)
	out["refineMult"] = _float_of(dict.get("refineMult", 1.0), 1.0)
	out["cores"] = _int_of(dict.get("cores", 0), 0)
	out["pirateAmbush"] = _int_of(dict.get("pirateAmbush", 0), 0)
	out["escortBond"] = _int_of(dict.get("escortBond", 0), 0)
	return out

func _parse_ending(source: Variant) -> Ending:
	if typeof(source) != TYPE_DICTIONARY:
		return null
	var dict: Dictionary = source
	var record: Ending = Ending.new()
	record.id = _string_of(dict.get("id", ""))
	record.tier = _string_of(dict.get("tier", ""))
	record.title_zh = _localized(dict, "title", "zh")
	record.title_en = _localized(dict, "title", "en")
	record.log_zh = _localized(dict, "log", "zh")
	record.log_en = _localized(dict, "log", "en")
	record.requires_bond = _int_of(dict.get("requiresBond", 0), 0)
	return record

func _parse_branch(source: Variant) -> BranchRecord:
	if typeof(source) != TYPE_DICTIONARY:
		return null
	var dict: Dictionary = source
	var record: BranchRecord = BranchRecord.new()
	record.id = _string_of(dict.get("id", ""))
	record.tone = _string_of(dict.get("tone", ""))
	record.text_zh = _localized(dict, "text", "zh")
	record.text_en = _localized(dict, "text", "en")
	record.log_zh = _localized(dict, "log", "zh")
	record.log_en = _localized(dict, "log", "en")
	record.effects = _effects_of(dict.get("effects", null))
	record.next_id = _string_of(dict.get("next", ""))
	record.ending = _parse_ending(dict.get("ending", null))
	record.hidden_ending = _parse_ending(dict.get("hiddenEnding", null))
	return record

func _parse_node(source: Variant) -> NodeRecord:
	if typeof(source) != TYPE_DICTIONARY:
		return null
	var dict: Dictionary = source
	var record: NodeRecord = NodeRecord.new()
	record.id = _string_of(dict.get("id", ""))
	record.stage = _int_of(dict.get("stage", 0), 0)
	record.text_zh = _localized(dict, "text", "zh")
	record.text_en = _localized(dict, "text", "en")
	var branches_value: Variant = dict.get("branches", [])
	if typeof(branches_value) == TYPE_ARRAY:
		var list: Array = branches_value
		for entry in list:
			var branch: BranchRecord = _parse_branch(entry)
			if branch != null:
				record.branches.append(branch)
	return record

func _parse_route(source: Variant) -> RouteRecord:
	if typeof(source) != TYPE_DICTIONARY:
		return null
	var dict: Dictionary = source
	var record: RouteRecord = RouteRecord.new()
	record.id = _string_of(dict.get("id", ""))
	var branches_value: Variant = dict.get("branches", [])
	if typeof(branches_value) == TYPE_ARRAY:
		record.branches = (branches_value as Array).duplicate()
	record.effects = _effects_of(dict.get("effects", null))
	record.bond_accumulated = _int_of(dict.get("bondAccumulated", 0), 0)
	record.ending_id = _string_of(dict.get("ending", ""))
	record.hidden_unlocked = bool(dict.get("hiddenUnlocked", false))
	record.hidden_requires_bond = _int_of(dict.get("hiddenRequiresBond", 0), 0)
	return record

func _parse_chain(source: Dictionary) -> Chain:
	var record: Chain = Chain.new()
	record.id = _string_of(source.get("id", ""))
	record.theme = _string_of(source.get("theme", ""))
	record.title_zh = _localized(source, "title", "zh")
	record.title_en = _localized(source, "title", "en")
	record.hook_zh = _localized(source, "hook", "zh")
	record.hook_en = _localized(source, "hook", "en")
	record.start = _string_of(source.get("start", ""))
	record.stage_count = _int_of(source.get("stageCount", 0), 0)
	var tags_value: Variant = source.get("tags", [])
	if typeof(tags_value) == TYPE_ARRAY:
		record.tags = (tags_value as Array).duplicate()
	var nodes_value: Variant = source.get("nodes", {})
	if typeof(nodes_value) == TYPE_DICTIONARY:
		var node_map: Dictionary = nodes_value
		for node_id in node_map.keys():
			var node: NodeRecord = _parse_node(node_map[node_id])
			if node != null:
				record.nodes[node_id] = node
	var routes_value: Variant = source.get("routes", [])
	if typeof(routes_value) == TYPE_ARRAY:
		var route_list: Array = routes_value
		for entry in route_list:
			var route: RouteRecord = _parse_route(entry)
			if route != null:
				record.routes.append(route)
	return record

# ------------------------------------------------------------------------------
# 2. Loading (compatibility layer)
# ------------------------------------------------------------------------------

func resolve_data_path() -> String:
	for candidate in DATA_CANDIDATES:
		var candidate_path: String = String(candidate)
		if FileAccess.file_exists(candidate_path):
			return candidate_path
	var project_root: String = ProjectSettings.globalize_path("res://")
	if project_root.is_empty():
		return ""
	var dev_path: String = project_root.path_join("..").path_join("src").path_join("data").path_join("anomaly-chains.json")
	dev_path = dev_path.simplify_path()
	if FileAccess.file_exists(dev_path):
		return dev_path
	return ""

func load_default() -> bool:
	var path: String = resolve_data_path()
	if path.is_empty():
		last_error = "data-file-not-found"
		return false
	return load_from_path(path)

func load_from_path(path: String) -> bool:
	if not FileAccess.file_exists(path):
		last_error = "missing-file:" + path
		return false
	var file: FileAccess = FileAccess.open(path, FileAccess.READ)
	if file == null:
		last_error = "unreadable-file:" + path
		return false
	var text: String = file.get_as_text()
	file.close()
	if not load_from_text(text):
		return false
	source_path = path
	return true

func load_from_text(text: String) -> bool:
	var parser: JSON = JSON.new()
	if parser.parse(text) != OK:
		last_error = "invalid-json"
		return false
	return _adopt(parser.data)

func _adopt(root: Variant) -> bool:
	if typeof(root) != TYPE_DICTIONARY:
		last_error = "root-not-object"
		return false
	var document: Dictionary = root
	var schema_value: Variant = document.get("schema", "")
	if _string_of(schema_value) != SCHEMA_ID:
		last_error = "schema-mismatch"
		return false
	schema = _string_of(schema_value)
	version = _string_of(document.get("version", ""))
	var themes_value: Variant = document.get("themes", [])
	if typeof(themes_value) == TYPE_ARRAY:
		themes = (themes_value as Array).duplicate()
	var stats_value: Variant = document.get("stats", {})
	if typeof(stats_value) == TYPE_DICTIONARY:
		stats = (stats_value as Dictionary).duplicate(true)
	var bands_value: Variant = document.get("bands", {})
	if typeof(bands_value) == TYPE_DICTIONARY:
		bands = (bands_value as Dictionary).duplicate(true)
	var chains_value: Variant = document.get("chains", null)
	if typeof(chains_value) != TYPE_ARRAY:
		last_error = "chains-not-array"
		return false
	chains.clear()
	chain_order.clear()
	var list: Array = chains_value
	for entry in list:
		if typeof(entry) != TYPE_DICTIONARY:
			continue
		var chain: Chain = _parse_chain(entry)
		if chain.id.is_empty():
			continue
		chains[chain.id] = chain
		chain_order.append(chain.id)
	loaded = true
	last_error = ""
	return true

func chain_ids() -> Array:
	return chain_order.duplicate()

func chain_count() -> int:
	return chain_order.size()

func theme_ids() -> Array:
	var ids: Array = []
	for entry in themes:
		if typeof(entry) == TYPE_DICTIONARY:
			var theme: Dictionary = entry
			ids.append(_string_of(theme.get("id", "")))
	return ids

# ------------------------------------------------------------------------------
# 3. Schema protocol validation
# ------------------------------------------------------------------------------

func _band_ok(key: String, value: float) -> bool:
	if not bands.has(key):
		return true
	var band_value: Variant = bands[key]
	if typeof(band_value) != TYPE_ARRAY:
		return true
	var band: Array = band_value
	if band.size() != 2:
		return true
	return value >= float(band[0]) and value <= float(band[1])

func validate_schema() -> Array[String]:
	var issues: Array[String] = []
	if not loaded:
		issues.append("document not loaded")
		return issues
	var version_parts: PackedStringArray = version.split(".")
	if version_parts.size() < 1 or int(version_parts[0]) != SCHEMA_MAJOR:
		issues.append("schema version '" + version + "' is not " + str(SCHEMA_MAJOR) + ".x")
	var declared: int = _int_of(stats.get("chains", 0), 0)
	if declared != chain_order.size():
		issues.append("stats.chains=" + str(declared) + " but " + str(chain_order.size()) + " chains parsed")
	var declared_stages: int = _int_of(stats.get("stagesPerChain", 0), 0)
	if declared_stages != STAGES_PER_CHAIN:
		issues.append("stats.stagesPerChain must be " + str(STAGES_PER_CHAIN))
	var theme_set: Array = theme_ids()
	for chain_id in chain_order:
		var chain: Chain = chains[chain_id]
		if chain.stage_count != STAGES_PER_CHAIN:
			issues.append(chain_id + ": stageCount must be " + str(STAGES_PER_CHAIN))
		if chain.nodes.size() != STAGES_PER_CHAIN:
			issues.append(chain_id + ": must own exactly " + str(STAGES_PER_CHAIN) + " nodes")
		if not chain.nodes.has(chain.start):
			issues.append(chain_id + ": start node '" + chain.start + "' is missing")
		if chain.routes.size() != ROUTES_PER_CHAIN:
			issues.append(chain_id + ": must enumerate " + str(ROUTES_PER_CHAIN) + " routes")
		if not theme_set.has(chain.theme):
			issues.append(chain_id + ": theme '" + chain.theme + "' is not declared in themes")
		var ending_ids: Array = []
		for node_id in chain.nodes.keys():
			var node: NodeRecord = chain.nodes[node_id]
			if node.branches.size() != BRANCHES_PER_NODE:
				issues.append(node_id + ": must expose " + str(BRANCHES_PER_NODE) + " branches")
			for branch in node.branches:
				var branch_record: BranchRecord = branch
				if not TONES.has(branch_record.tone):
					issues.append(branch_record.id + ": illegal tone '" + branch_record.tone + "'")
				for key in EFFECT_KEYS:
					if not branch_record.effects.has(key):
						issues.append(branch_record.id + ": effects missing '" + key + "'")
				for key in ["dust", "fuel", "cores", "pirateAmbush", "escortBond"]:
					if not _band_ok(key, float(branch_record.effects[key])):
						issues.append(branch_record.id + ": " + key + " outside its declared band")
				if not _band_ok("refineMult", float(branch_record.effects["refineMult"])):
					issues.append(branch_record.id + ": refineMult outside its declared band")
				if node.stage == STAGES_PER_CHAIN:
					if branch_record.next_id != "END":
						issues.append(branch_record.id + ": a stage-3 branch must end the chain")
					if branch_record.ending == null:
						issues.append(branch_record.id + ": a terminal branch needs an ending")
					else:
						ending_ids.append(branch_record.ending.id)
						if not TIERS.has(branch_record.ending.tier):
							issues.append(branch_record.id + ": illegal ending tier")
					if branch_record.hidden_ending != null:
						if branch_record.hidden_ending.requires_bond < 1:
							issues.append(branch_record.id + ": hiddenEnding.requiresBond must be >= 1")
						ending_ids.append(branch_record.hidden_ending.id)
				elif not chain.nodes.has(branch_record.next_id):
					issues.append(branch_record.id + ": next node '" + branch_record.next_id + "' is missing")
		for route in chain.routes:
			var route_record: RouteRecord = route
			if route_record.branches.size() != STAGES_PER_CHAIN:
				issues.append(route_record.id + ": a route must visit " + str(STAGES_PER_CHAIN) + " branches")
			for branch_id in route_record.branches:
				if _find_branch(chain, String(branch_id)) == null:
					issues.append(route_record.id + ": unknown branch '" + String(branch_id) + "'")
			if not ending_ids.has(route_record.ending_id):
				issues.append(route_record.id + ": ending '" + route_record.ending_id + "' is not a terminal ending of this chain")
	return issues

func _find_branch(chain: Chain, branch_id: String) -> BranchRecord:
	for node_id in chain.nodes.keys():
		var node: NodeRecord = chain.nodes[node_id]
		for branch in node.branches:
			var branch_record: BranchRecord = branch
			if branch_record.id == branch_id:
				return branch_record
	return null

# ------------------------------------------------------------------------------
# 4. Runtime: start / choose / finish / resolve route
# ------------------------------------------------------------------------------

func start(chain_id: String) -> bool:
	if not chains.has(chain_id):
		return false
	active_chain = chains[chain_id]
	active_node_id = active_chain.start
	chosen.clear()
	bond_total = 0
	effects_total = _effects_of(null)
	pending_refine = 1.0
	finished = false
	ending = {}
	chain_started.emit(chain_id, active_chain.title_zh)
	return true

func current_node() -> NodeRecord:
	if active_chain == null or not active_chain.nodes.has(active_node_id):
		return null
	return active_chain.nodes[active_node_id]

func options() -> Array:
	var node: NodeRecord = current_node()
	if node == null:
		return []
	return node.branches.duplicate()

func choose(index: int) -> BranchRecord:
	if finished or active_chain == null:
		return null
	var node: NodeRecord = current_node()
	if node == null:
		return null
	if index < 0 or index >= node.branches.size():
		return null
	var branch: BranchRecord = node.branches[index]
	chosen.append(branch.id)
	_accumulate(branch)
	branch_chosen.emit(node.id, branch.id, branch.tone, branch.effects)
	if branch.next_id == "END":
		_finish(branch)
	else:
		active_node_id = branch.next_id
	return branch

func _accumulate(branch: BranchRecord) -> void:
	effects_total["dust"] = int(effects_total["dust"]) + int(branch.effects["dust"])
	effects_total["fuel"] = int(effects_total["fuel"]) + int(branch.effects["fuel"])
	effects_total["cores"] = int(effects_total["cores"]) + int(branch.effects["cores"])
	effects_total["pirateAmbush"] = int(effects_total["pirateAmbush"]) + int(branch.effects["pirateAmbush"])
	effects_total["escortBond"] = int(effects_total["escortBond"]) + int(branch.effects["escortBond"])
	pending_refine = maxf(pending_refine, float(branch.effects["refineMult"]))
	bond_total += int(branch.effects["escortBond"])

func _finish(branch: BranchRecord) -> void:
	finished = true
	var resolved: Ending = branch.ending
	var hidden: bool = false
	if branch.hidden_ending != null and bond_total >= branch.hidden_ending.requires_bond:
		resolved = branch.hidden_ending
		hidden = true
	var route: RouteRecord = resolve_route(chosen)
	if resolved != null:
		ending = {"id": resolved.id, "tier": resolved.tier, "title_zh": resolved.title_zh,
			"title_en": resolved.title_en, "log_zh": resolved.log_zh,
			"hidden": hidden, "requires_bond": resolved.requires_bond}
	var route_id: String = ""
	if route != null:
		route_id = route.id
	var summary: Dictionary = {
		"chain_id": active_chain.id,
		"theme": active_chain.theme,
		"ending": ending,
		"bond_total": bond_total,
		"hidden": hidden,
		"route_id": route_id,
		"effects": effects_total.duplicate(true),
		"pending_refine": pending_refine,
		"chosen": chosen.duplicate(),
	}
	chain_finished.emit(summary)

func resolve_route(sequence: Array) -> RouteRecord:
	if active_chain == null:
		return null
	for route in active_chain.routes:
		var route_record: RouteRecord = route
		if route_record.branches.size() != sequence.size():
			continue
		var matches: bool = true
		for index in range(sequence.size()):
			if String(route_record.branches[index]) != String(sequence[index]):
				matches = false
				break
		if matches:
			return route_record
	return null

# ------------------------------------------------------------------------------
# 5. Economy bridge: settle the accumulated effects onto ExtractionCargo
# ------------------------------------------------------------------------------

func apply_to(extraction: ExtractionCargo) -> Dictionary:
	var applied: Dictionary = {}
	if extraction == null:
		return applied
	var dust: int = int(effects_total.get("dust", 0))
	if dust > 0:
		applied["stardust"] = extraction.add_secured_credits(float(dust), false)
	elif dust < 0:
		applied["spent"] = extraction.spend_secured_credits(-dust)
	applied["fuel"] = int(effects_total.get("fuel", 0))
	var cores: int = int(effects_total.get("cores", 0))
	if cores > 0:
		applied["cores"] = extraction.add_cores(cores)
	if pending_refine > 1.0:
		extraction.set_deep_refine_mult(pending_refine)
		applied["refine_mult"] = pending_refine
	var ambush: int = int(effects_total.get("pirateAmbush", 0))
	if ambush > 0:
		extraction.spawn_pirate_patrol(ambush, "anomaly-chain")
		applied["ambush"] = ambush
	applied["escort_bond"] = bond_total
	effects_total = _effects_of(null)
	pending_refine = 1.0
	return applied

func abort() -> void:
	active_chain = null
	active_node_id = ""
	chosen.clear()
	bond_total = 0
	effects_total = _effects_of(null)
	pending_refine = 1.0
	finished = false
	ending = {}

# ------------------------------------------------------------------------------
# 6. Headless self-test helper (tests/test_gameplay_headless.gd calls this)
# ------------------------------------------------------------------------------

func debug_selftest() -> Array[String]:
	var issues: Array[String] = []
	if not loaded:
		load_default()
	if not loaded:
		issues.append("anomaly chain data is not reachable; last_error=" + last_error)
		return issues
	var validation: Array[String] = validate_schema()
	if not validation.is_empty():
		issues.append("schema validation: " + validation[0])
	if chain_order.size() != 30:
		issues.append("chain table must hold exactly 30 chains")
	if theme_ids().size() != 5:
		issues.append("theme table must hold exactly 5 themes")
	var first_id: String = String(chain_order[0])
	if not start(first_id):
		issues.append("start() must accept the first chain id")
		return issues
	for _step in range(STAGES_PER_CHAIN):
		if finished:
			break
		if choose(0) == null:
			issues.append("choose() returned null before the chain finished")
			break
	if not finished:
		issues.append("a 3-stage chain must finish after 3 choices")
	if chosen.size() != STAGES_PER_CHAIN:
		issues.append("a finished chain must remember 3 chosen branches")
	var route: RouteRecord = resolve_route(chosen)
	if route == null:
		issues.append("every complete branch sequence must resolve to an enumerated route")
	return issues
