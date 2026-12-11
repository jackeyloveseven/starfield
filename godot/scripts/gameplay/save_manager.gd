class_name SaveManager
extends RefCounted

# ==============================================================================
# STARFIELD // VERSIONED JSON SAVE + DIRTY-DATA SELF-HEALING (GODOT 4.3)
# Ported from src/sf-save-manager.js (Build 213 / W9) and its 12 dirty-store
# scenarios (tools/verify_save_resilience.py).
#
# Design rules kept from the web build:
#   1. Versioned schema: every key declares a version, an encoding and a
#      validator, so an old save can always be upgraded in place.
#   2. Atomic repair: a value is rebuilt in memory first and only the rebuilt
#      value is ever written back; a half-repaired record never reaches disk.
#   3. Surgical repair: one corrupt field is repaired in place, the rest of the
#      record and every other key are left untouched.
#   4. Never fabricate: a missing key is reported, never created.
#
# Value semantics for numbers (identical to numIn() in the web module):
#   NaN  -> the key default      (a value that never existed cannot be clamped)
#   +Inf -> maximum, -Inf -> minimum (clamping keeps the player's intent)
#   out of window -> nearest bound, integers are floored, floats rounded 3dp.
#
# Storage: a JSON envelope {"schema","version","keys","crc32"} written either to
# disk (user://starfield_save.json) or exported as a Base64 save code. The
# CRC32 is taken over canonical (key-sorted) JSON so the importer can recompute
# it regardless of the key order the exporter happened to produce.
# ==============================================================================

signal save_loaded(report: Dictionary)
signal save_repaired(repaired_keys: Array)
signal save_written(path: String, byte_count: int)
signal save_rejected(reason: String)

const MANAGER_VERSION: int = 1
const ENVELOPE_VERSION: int = 1
const SAVE_SCHEMA_ID: String = "sf.godot.save"
const SAVE_FILE_DEFAULT: String = "user://starfield_save.json"

# --- hard limits (identical to LIMIT in src/sf-save-manager.js) ---------------
const CREDITS_CAP: int = 1000000000
const FUEL_CAP: float = 400.0
const FUEL_DEFAULT: float = 100.0
const TOTAL_FOCUS_CAP: int = 100000000
const ROLLS_CAP: int = 1000000000
const DRY_CAP: int = 1000000
const CORES_CAP: int = 1000000
const STREAK_CAP: int = 1000000
const RANK_IDX_CAP: int = 8
const COLLECTION_CAP: int = 200
const ESCORTS_CAP: int = 3
const HISTORY_CAP: int = 50
const HULLS: int = 4
const TRAILS: int = 4
const TS_CAP: int = 9007199254740991

const TIERS = ["common", "rare", "epic", "legend", "myth"]
const MINUTES = [15, 30, 60]
const PROFILES = ["2k", "balanced", "powersave"]
const FPS_MODES = ["uncapped", "60", "45"]
const HISTORY_STATUS = ["SUCCESS", "FAILED"]

const KEY_ORDER = [
	"starfield_fleet_custom_v1",
	"starfield_codex_v1",
	"sf_ship_upgrades_v1",
	"sf_secured_credits_v1",
	"sf_fuel_level_v1",
	"sf_escorts_v1",
	"starfield_focus_v1",
	"sf_total_focus_v1",
	"sf_collection_v1",
	"sf_rolls_v1",
	"sf_dry_v1",
	"sf_unopened_cores_v1",
	"sf_pending_planet_v1",
	"sf_pilot_progression_v1",
	"sf_contract_streak_v1",
	"sf_quality_profile",
	"sf_fps_mode",
	"sf_focus_eco",
	"sf_perf_hud",
]

const SCHEMA = {
	"starfield_fleet_custom_v1": {"version": 1, "encoding": "json"},
	"starfield_codex_v1": {"version": 1, "encoding": "json"},
	"sf_ship_upgrades_v1": {"version": 1, "encoding": "json"},
	"sf_secured_credits_v1": {"version": 1, "encoding": "int"},
	"sf_fuel_level_v1": {"version": 1, "encoding": "float"},
	"sf_escorts_v1": {"version": 1, "encoding": "json"},
	"starfield_focus_v1": {"version": 1, "encoding": "json"},
	"sf_total_focus_v1": {"version": 1, "encoding": "int"},
	"sf_collection_v1": {"version": 1, "encoding": "json"},
	"sf_rolls_v1": {"version": 1, "encoding": "int"},
	"sf_dry_v1": {"version": 1, "encoding": "int"},
	"sf_unopened_cores_v1": {"version": 1, "encoding": "int"},
	"sf_pending_planet_v1": {"version": 1, "encoding": "json"},
	"sf_pilot_progression_v1": {"version": 1, "encoding": "json"},
	"sf_contract_streak_v1": {"version": 1, "encoding": "int"},
	"sf_quality_profile": {"version": 1, "encoding": "enum"},
	"sf_fps_mode": {"version": 1, "encoding": "enum"},
	"sf_focus_eco": {"version": 1, "encoding": "bool"},
	"sf_perf_hud": {"version": 1, "encoding": "bool"},
}

# The 12 dirty-store scenarios from tools/verify_save_resilience.py.
const DIRTY_SCENARIOS = [
	"truncated_json",
	"null_payloads",
	"negative_resources",
	"nan_text_values",
	"infinity_values",
	"oversized_arrays",
	"illegal_enums",
	"legacy_missing_fields",
	"wrong_type_fields",
	"corrupted_array_items",
	"tampered_save_code",
	"empty_localstorage",
]

# Minimum repair / missing counts each scenario must produce to be useful.
const SCENARIO_EXPECTATIONS = {
	"truncated_json": {"min_repaired": 4, "min_missing": 11},
	"null_payloads": {"min_repaired": 6, "min_missing": 11},
	"negative_resources": {"min_repaired": 7, "min_missing": 12},
	"nan_text_values": {"min_repaired": 8, "min_missing": 11},
	"infinity_values": {"min_repaired": 7, "min_missing": 10},
	"oversized_arrays": {"min_repaired": 3, "min_missing": 16},
	"illegal_enums": {"min_repaired": 5, "min_missing": 13},
	"legacy_missing_fields": {"min_repaired": 2, "min_missing": 13},
	"wrong_type_fields": {"min_repaired": 3, "min_missing": 10},
	"corrupted_array_items": {"min_repaired": 1, "min_missing": 16},
	"tampered_save_code": {"min_repaired": 0, "min_missing": 0},
	"empty_localstorage": {"min_repaired": 0, "min_missing": 19},
}

var _crc_table: PackedInt64Array = PackedInt64Array()
var _date_regex: RegEx = RegEx.new()

func _init() -> void:
	_build_crc_table()
	_date_regex.compile("^[0-9]{4}-[0-9]{2}-[0-9]{2}$")

# ------------------------------------------------------------------------------
# 1. Primitive helpers
# ------------------------------------------------------------------------------

func _is_object(value: Variant) -> bool:
	return typeof(value) == TYPE_DICTIONARY

func _is_array(value: Variant) -> bool:
	return typeof(value) == TYPE_ARRAY

func _is_number(value: Variant) -> bool:
	var kind: int = typeof(value)
	return kind == TYPE_INT or kind == TYPE_FLOAT

func _non_empty_string(value: Variant) -> bool:
	return typeof(value) == TYPE_STRING and String(value).length() > 0

func _in_list(list: Array, value: Variant) -> bool:
	return list.has(value)

# NaN-aware deep equality (same contract as deepEqual() in the web module).
func _deep_equal(a: Variant, b: Variant) -> bool:
	if typeof(a) != typeof(b):
		if _is_number(a) and _is_number(b):
			return float(a) == float(b)
		return false
	match typeof(a):
		TYPE_NIL:
			return true
		TYPE_INT, TYPE_FLOAT:
			if is_nan(float(a)) or is_nan(float(b)):
				return is_nan(float(a)) and is_nan(float(b))
			return float(a) == float(b)
		TYPE_STRING, TYPE_BOOL:
			return a == b
		TYPE_ARRAY:
			var left: Array = a
			var right: Array = b
			if left.size() != right.size():
				return false
			for index in range(left.size()):
				if not _deep_equal(left[index], right[index]):
					return false
			return true
		TYPE_DICTIONARY:
			var left_dict: Dictionary = a
			var right_dict: Dictionary = b
			if left_dict.size() != right_dict.size():
				return false
			for key in left_dict.keys():
				if not right_dict.has(key):
					return false
				if not _deep_equal(left_dict[key], right_dict[key]):
					return false
			return true
		_:
			return a == b

func _parse_number_text(text: String) -> float:
	var trimmed: String = text.strip_edges()
	if trimmed.is_empty():
		return NAN
	var lower: String = trimmed.to_lower()
	if lower == "nan":
		return NAN
	if lower == "infinity" or lower == "inf" or lower == "+infinity" or lower == "+inf":
		return INF
	if lower == "-infinity" or lower == "-inf":
		return -INF
	if trimmed.is_valid_int():
		return float(trimmed.to_int())
	if trimmed.is_valid_float():
		return trimmed.to_float()
	return NAN

# Number coercion with an explicit legal window (port of numIn()).
func _coerce_number(value: Variant) -> float:
	match typeof(value):
		TYPE_INT, TYPE_FLOAT:
			return float(value)
		TYPE_STRING:
			return _parse_number_text(String(value))
		_:
			return NAN

func _int_in(value: Variant, min_value: int, max_value: int, default_value: int) -> int:
	var number: float = _coerce_number(value)
	if is_nan(number):
		return default_value
	if is_inf(number):
		return max_value if number > 0.0 else min_value
	var floored: int = int(floor(number))
	if floored < min_value:
		return min_value
	if floored > max_value:
		return max_value
	return floored

func _float_in(value: Variant, min_value: float, max_value: float, default_value: float) -> float:
	var number: float = _coerce_number(value)
	if is_nan(number):
		return default_value
	if is_inf(number):
		return max_value if number > 0.0 else min_value
	var rounded: float = roundf(number * 1000.0) / 1000.0
	if rounded < min_value:
		return min_value
	if rounded > max_value:
		return max_value
	return rounded

func _norm_hue(value: Variant) -> int:
	var number: int = _int_in(value, -1000000000, 1000000000, 0)
	var hue: int = ((number % 360) + 360) % 360
	return hue

func _parse_json_text(text: String) -> Dictionary:
	var parser: JSON = JSON.new()
	var error: int = parser.parse(text)
	if error != OK:
		return {"ok": false, "value": null}
	return {"ok": true, "value": parser.data}

# ------------------------------------------------------------------------------
# 2. CRC32 (IEEE 802.3) + canonical JSON + Base64 save code
# ------------------------------------------------------------------------------

func _build_crc_table() -> void:
	_crc_table.clear()
	for n in range(256):
		var c: int = n
		for _k in range(8):
			if (c & 1) != 0:
				c = 0xEDB88320 ^ (c >> 1)
			else:
				c = c >> 1
		_crc_table.append(c & 0xFFFFFFFF)

func _crc32(text: String) -> int:
	var bytes: PackedByteArray = text.to_utf8_buffer()
	var crc: int = 0xFFFFFFFF
	for byte in bytes:
		var slot: int = (crc ^ int(byte)) & 0xFF
		crc = (crc >> 8) ^ _crc_table[slot]
	return (crc ^ 0xFFFFFFFF) & 0xFFFFFFFF

func _hex8(value: int) -> String:
	var text: String = "%x" % (value & 0xFFFFFFFF)
	while text.length() < 8:
		text = "0" + text
	return text

# Canonical (key-sorted) JSON: the checksum is taken over this form so the
# importer can recompute it from the parsed payload regardless of key order.
func _canonical(value: Variant) -> String:
	match typeof(value):
		TYPE_NIL:
			return "null"
		TYPE_BOOL:
			return "true" if bool(value) else "false"
		TYPE_INT, TYPE_FLOAT:
			return JSON.stringify(value)
		TYPE_STRING:
			return JSON.stringify(String(value))
		TYPE_ARRAY:
			var items: Array = value
			var item_parts: Array[String] = []
			for item in items:
				item_parts.append(_canonical(item))
			return "[" + _join_parts(item_parts, ",") + "]"
		TYPE_DICTIONARY:
			var source: Dictionary = value
			var keys: Array = source.keys()
			keys.sort()
			var pairs: Array[String] = []
			for key in keys:
				pairs.append(JSON.stringify(String(key)) + ":" + _canonical(source[key]))
			return "{" + _join_parts(pairs, ",") + "}"
		_:
			return "null"

func _join_parts(parts: Array[String], glue: String) -> String:
	var out: String = ""
	for index in range(parts.size()):
		if index > 0:
			out += glue
		out += parts[index]
	return out

func encode_store(store: Dictionary) -> String:
	var keys: Dictionary = {}
	for key in KEY_ORDER:
		if store.has(key):
			keys[key] = store[key]
	var payload: Dictionary = {
		"schema": SAVE_SCHEMA_ID,
		"version": ENVELOPE_VERSION,
		"keys": keys,
	}
	payload["crc32"] = _hex8(_crc32(_canonical(payload)))
	return JSON.stringify(payload)

func decode_store(text: String) -> Dictionary:
	var parsed: Dictionary = _parse_json_text(text)
	if not bool(parsed["ok"]):
		save_rejected.emit("invalid-json")
		return {"ok": false, "store": {}, "reason": "invalid-json", "version": 0}
	var payload: Variant = parsed["value"]
	if not _is_object(payload):
		save_rejected.emit("not-object")
		return {"ok": false, "store": {}, "reason": "not-object", "version": 0}
	var source: Dictionary = payload
	if String(source.get("schema", "")) != SAVE_SCHEMA_ID:
		save_rejected.emit("schema-mismatch")
		return {"ok": false, "store": {}, "reason": "schema-mismatch", "version": 0}
	var version: int = _int_in(source.get("version", 0), 1, 9999, 0)
	if version > ENVELOPE_VERSION:
		save_rejected.emit("future-version")
		return {"ok": false, "store": {}, "reason": "future-version", "version": version}
	var checksum: String = String(source.get("crc32", ""))
	var copy: Dictionary = source.duplicate(true)
	copy.erase("crc32")
	if _hex8(_crc32(_canonical(copy))) != checksum:
		save_rejected.emit("crc32-mismatch")
		return {"ok": false, "store": {}, "reason": "crc32-mismatch", "version": version}
	var keys: Variant = source.get("keys", {})
	var extracted_keys: Dictionary = {}
	if _is_object(keys):
		var keyed: Dictionary = keys
		extracted_keys = keyed.duplicate(true)
	var migrated: Dictionary = _migrate(extracted_keys, version)
	return {"ok": true, "store": migrated, "reason": "", "version": version}

# Version hook: envelope v1 is current, older envelopes get their defaults
# forward-filled here instead of inside every validator.
func _migrate(store: Dictionary, from_version: int) -> Dictionary:
	var out: Dictionary = store.duplicate(true)
	if from_version < ENVELOPE_VERSION:
		for key in KEY_ORDER:
			if not out.has(key):
				continue
			out[key] = _repair_value(key, out[key], [])
	return out

func export_code(store: Dictionary) -> String:
	return Marshalls.raw_to_base64(encode_store(store).to_utf8_buffer())

func import_code(code: String) -> Dictionary:
	var bytes: PackedByteArray = Marshalls.base64_to_raw(code.strip_edges())
	if bytes.is_empty():
		save_rejected.emit("damaged-base64")
		return {"ok": false, "store": {}, "reason": "damaged-base64", "version": 0}
	return decode_store(bytes.get_string_from_utf8())

# ------------------------------------------------------------------------------
# 3. Disk I/O
# ------------------------------------------------------------------------------

func save_to_disk(store: Dictionary, path: String = SAVE_FILE_DEFAULT) -> bool:
	var file: FileAccess = FileAccess.open(path, FileAccess.WRITE)
	if file == null:
		return false
	var text: String = encode_store(store)
	file.store_string(text)
	file.close()
	save_written.emit(path, text.to_utf8_buffer().size())
	return true

func load_from_disk(path: String = SAVE_FILE_DEFAULT) -> Dictionary:
	if not FileAccess.file_exists(path):
		return {"ok": false, "store": {}, "reason": "missing-file", "version": 0}
	var file: FileAccess = FileAccess.open(path, FileAccess.READ)
	if file == null:
		return {"ok": false, "store": {}, "reason": "unreadable-file", "version": 0}
	var text: String = file.get_as_text()
	file.close()
	var result: Dictionary = decode_store(text)
	if bool(result["ok"]):
		var report: Dictionary = heal_store(result["store"])
		save_loaded.emit(report)
		return {"ok": true, "store": report["store"], "reason": "", "version": int(result["version"])}
	return result

# ------------------------------------------------------------------------------
# 4. Schema: defaults + raw encoding
# ------------------------------------------------------------------------------

func default_for(key: String) -> Variant:
	match key:
		"starfield_fleet_custom_v1":
			return {"hull": 0, "trail": 0, "updatedAt": 0}
		"starfield_codex_v1":
			return {}
		"sf_ship_upgrades_v1":
			return {"engineSpeed": 1, "fuelCapacity": 1, "burnEfficiency": 1,
				"shieldHarmonics": 1, "deepRadar": 1, "tractorBeam": 1}
		"sf_secured_credits_v1":
			return 0
		"sf_fuel_level_v1":
			return FUEL_DEFAULT
		"sf_escorts_v1":
			return []
		"starfield_focus_v1":
			return {"totalFocusMinutes": 0, "completedVoyages": 0, "failedVoyages": 0,
				"currentStreak": 0, "bestStreak": 0,
				"unlockedRewards": {"hull_titan": false, "trail_golden": false, "relic_focus": false},
				"history": []}
		"sf_total_focus_v1":
			return 0
		"sf_collection_v1":
			return []
		"sf_rolls_v1":
			return 0
		"sf_dry_v1":
			return 0
		"sf_unopened_cores_v1":
			return 3
		"sf_pending_planet_v1":
			return null
		"sf_pilot_progression_v1":
			return {"xp": 0, "rankIdx": 1, "totalScans": 0, "totalSlings": 0, "totalRelics": 0,
				"totalEvades": 0, "totalContracts": 0, "totalUpgrades": 0, "totalHatched": 0}
		"sf_contract_streak_v1":
			return 0
		"sf_quality_profile":
			return "balanced"
		"sf_fps_mode":
			return "uncapped"
		"sf_focus_eco":
			return false
		"sf_perf_hud":
			return false
		_:
			return null

func encoding_for(key: String) -> String:
	if not SCHEMA.has(key):
		return "json"
	var entry: Dictionary = SCHEMA[key]
	return String(entry.get("encoding", "json"))

func version_for(key: String) -> int:
	if not SCHEMA.has(key):
		return 0
	var entry: Dictionary = SCHEMA[key]
	return int(entry.get("version", 0))

func to_raw(key: String, value: Variant) -> String:
	match encoding_for(key):
		"json":
			return JSON.stringify(value)
		"int":
			return str(int(value))
		"float":
			return "%.1f" % float(value)
		"enum":
			return String(value)
		"bool":
			return "true" if bool(value) else "false"
		_:
			return ""

# ------------------------------------------------------------------------------
# 5. Field-by-field repair
# ------------------------------------------------------------------------------

func _copy_object(value: Variant, trace: Array, fallback: Dictionary) -> Dictionary:
	if not _is_object(value):
		trace.append("wrong-type-object")
		return fallback.duplicate(true)
	var source: Dictionary = value
	return source.duplicate(true)

func _int_field(target: Dictionary, key: String, min_value: int, max_value: int,
		default_value: int, trace: Array) -> void:
	var current: Variant = target.get(key, null)
	var fixed: int = _int_in(current, min_value, max_value, default_value)
	if not _deep_equal(fixed, current):
		trace.append("field:" + key)
	target[key] = fixed

func _repair_collection_item(item: Variant, trace: Array, where: String) -> Variant:
	if not _is_object(item):
		trace.append(where + ":drop-non-object")
		return null
	var source: Dictionary = item
	if not _non_empty_string(source.get("id", null)):
		trace.append(where + ":drop-missing-id")
		return null
	var out: Dictionary = source.duplicate(true)
	if not _in_list(TIERS, out.get("tier", null)):
		trace.append(where + ":tier")
		out["tier"] = TIERS[0]
	if not _non_empty_string(out.get("name", null)):
		trace.append(where + ":name")
		out["name"] = "未知星体"
	if not _in_list(MINUTES, out.get("minutes", null)):
		trace.append(where + ":minutes")
		out["minutes"] = MINUTES[0]
	var hue: int = _norm_hue(out.get("hue", null))
	if not _deep_equal(hue, out.get("hue", null)):
		trace.append(where + ":hue")
	out["hue"] = hue
	var at_value: Variant = out.get("at", null)
	var at_ok: bool = typeof(at_value) == TYPE_STRING and _date_regex.search(String(at_value)) != null
	var at_text: String = String(at_value) if at_ok else ""
	if at_text != String(at_value):
		trace.append(where + ":at")
	out["at"] = at_text
	var ts: int = _int_in(out.get("ts", null), 0, TS_CAP, 0)
	if not _deep_equal(ts, out.get("ts", null)):
		trace.append(where + ":ts")
	out["ts"] = ts
	var birth: int = _int_in(out.get("focusAtBirth", null), 0, TOTAL_FOCUS_CAP, 0)
	if not _deep_equal(birth, out.get("focusAtBirth", null)):
		trace.append(where + ":focusAtBirth")
	out["focusAtBirth"] = birth
	var bound: bool = bool(out.get("bound", false))
	if typeof(out.get("bound", null)) != TYPE_BOOL:
		trace.append(where + ":bound")
	out["bound"] = bound
	var from_value: Variant = out.get("from", null)
	if from_value == null:
		out["from"] = null
	elif _is_object(from_value):
		var from_dict: Dictionary = from_value
		if typeof(from_dict.get("kind", null)) == TYPE_STRING and typeof(from_dict.get("name", null)) == TYPE_STRING:
			out["from"] = {"kind": String(from_dict["kind"]), "name": String(from_dict["name"])}
		else:
			trace.append(where + ":from")
			out["from"] = null
	else:
		trace.append(where + ":from")
		out["from"] = null
	if out.has("named"):
		var named: bool = bool(out["named"])
		if typeof(out["named"]) != TYPE_BOOL:
			trace.append(where + ":named")
		out["named"] = named
	return out

func _repair_collection(value: Variant, trace: Array) -> Array:
	if not _is_array(value):
		trace.append("not-array")
		return []
	var source: Array = value
	var items: Array = source
	if items.size() > COLLECTION_CAP:
		trace.append("truncate:%d->%d" % [items.size(), COLLECTION_CAP])
		items = items.slice(items.size() - COLLECTION_CAP, items.size())
	var out: Array = []
	for index in range(items.size()):
		var repaired: Variant = _repair_collection_item(items[index], trace, "item[%d]" % index)
		if repaired != null:
			out.append(repaired)
	return out

func _repair_codex(value: Variant, trace: Array) -> Dictionary:
	if not _is_object(value):
		trace.append("not-object")
		return {}
	var source: Dictionary = value
	var out: Dictionary = {}
	for entry_id in source.keys():
		var entry: Variant = source[entry_id]
		if typeof(entry) == TYPE_BOOL:
			trace.append("entry:" + String(entry_id))
			out[entry_id] = {"time": 0, "travel": 0}
			continue
		if not _is_object(entry):
			trace.append("entry:" + String(entry_id))
			out[entry_id] = {"time": 0, "travel": 0}
			continue
		var fixed: Dictionary = entry.duplicate(true)
		var time: int = _int_in(fixed.get("time", null), 0, TS_CAP, 0)
		var travel: int = _int_in(fixed.get("travel", null), 0, TS_CAP, 0)
		if not _deep_equal(time, fixed.get("time", null)) or not _deep_equal(travel, fixed.get("travel", null)):
			trace.append("entry:" + String(entry_id))
		fixed["time"] = time
		fixed["travel"] = travel
		out[entry_id] = fixed
	return out

func _repair_escorts(value: Variant, trace: Array) -> Array:
	if not _is_array(value):
		trace.append("not-array")
		return []
	var source: Array = value
	var out: Array = []
	for index in range(source.size()):
		var entry: Variant = source[index]
		if not _non_empty_string(entry):
			trace.append("item[%d:drop]" % index)
			continue
		var escort_id: String = String(entry)
		if out.has(escort_id):
			trace.append("item[%d:duplicate]" % index)
			continue
		out.append(escort_id)
	if out.size() > ESCORTS_CAP:
		trace.append("truncate:%d->%d" % [out.size(), ESCORTS_CAP])
		out = out.slice(0, ESCORTS_CAP)
	return out

func _repair_history(value: Variant, trace: Array) -> Array:
	if not _is_array(value):
		trace.append("field:history")
		return []
	var source: Array = value
	var rows: Array = source
	if rows.size() > HISTORY_CAP:
		trace.append("truncate:history->%d" % HISTORY_CAP)
		rows = rows.slice(0, HISTORY_CAP)
	var out: Array = []
	for index in range(rows.size()):
		var row: Variant = rows[index]
		if not _is_object(row):
			trace.append("history[%d:drop]" % index)
			continue
		var row_dict: Dictionary = row
		var fixed: Dictionary = row_dict.duplicate(true)
		if typeof(row_dict.get("date", null)) != TYPE_STRING:
			trace.append("history[%d:date]" % index)
			fixed["date"] = ""
		var minutes: int = _int_in(row_dict.get("minutes", null), 0, TOTAL_FOCUS_CAP, 0)
		if not _deep_equal(minutes, row_dict.get("minutes", null)):
			trace.append("history[%d:minutes]" % index)
		fixed["minutes"] = minutes
		if not _in_list(HISTORY_STATUS, row_dict.get("status", null)):
			trace.append("history[%d:status]" % index)
			fixed["status"] = "SUCCESS"
		out.append(fixed)
	return out

func _repair_focus_stats(value: Variant, trace: Array) -> Dictionary:
	var fallback: Dictionary = default_for("starfield_focus_v1")
	var out: Dictionary = _copy_object(value, trace, fallback)
	for key in ["totalFocusMinutes", "completedVoyages", "failedVoyages", "currentStreak", "bestStreak"]:
		_int_field(out, key, 0, TOTAL_FOCUS_CAP, 0, trace)
	var rewards: Dictionary = fallback["unlockedRewards"].duplicate(true)
	if _is_object(out.get("unlockedRewards", null)):
		var source_rewards: Dictionary = out["unlockedRewards"]
		rewards = source_rewards.duplicate(true)
		for flag in ["hull_titan", "trail_golden", "relic_focus"]:
			if typeof(source_rewards.get(flag, null)) != TYPE_BOOL:
				trace.append("field:unlockedRewards." + flag)
			rewards[flag] = bool(source_rewards.get(flag, false))
	else:
		trace.append("field:unlockedRewards")
	out["unlockedRewards"] = rewards
	out["history"] = _repair_history(out.get("history", null), trace)
	return out

func _repair_pending_planet(value: Variant, trace: Array) -> Variant:
	if value == null:
		return null
	if not _is_object(value):
		trace.append("wrong-type-object")
		return null
	var source: Dictionary = value
	if not _non_empty_string(source.get("name", null)):
		trace.append("field:name")
		return null
	var out: Dictionary = {}
	var kind: Variant = source.get("kind", null)
	out["kind"] = String(kind) if _non_empty_string(kind) else "unknown"
	out["name"] = String(source["name"])
	out["hue"] = _norm_hue(source.get("hue", null))
	var at_value: Variant = source.get("at", null)
	out["at"] = String(at_value) if typeof(at_value) == TYPE_STRING else ""
	var travel_value: Variant = source.get("travel", null)
	if _is_number(travel_value) and is_finite(float(travel_value)):
		out["travel"] = _int_in(travel_value, 0, TS_CAP, 0)
	else:
		out["travel"] = null
	return out

func _repair_progression(value: Variant, trace: Array) -> Dictionary:
	var fallback: Dictionary = default_for("sf_pilot_progression_v1")
	var out: Dictionary = _copy_object(value, trace, fallback)
	_int_field(out, "xp", 0, TOTAL_FOCUS_CAP, 0, trace)
	_int_field(out, "rankIdx", 1, RANK_IDX_CAP, 1, trace)
	for key in ["totalScans", "totalSlings", "totalRelics", "totalEvades",
			"totalContracts", "totalUpgrades", "totalHatched"]:
		_int_field(out, key, 0, CORES_CAP, 0, trace)
	return out

func _repair_upgrades(value: Variant, trace: Array) -> Dictionary:
	var fallback: Dictionary = default_for("sf_ship_upgrades_v1")
	var out: Dictionary = _copy_object(value, trace, fallback)
	for key in ["engineSpeed", "fuelCapacity", "burnEfficiency",
			"shieldHarmonics", "deepRadar", "tractorBeam"]:
		_int_field(out, key, 1, 5, 1, trace)
	return out

func _repair_fleet_custom(value: Variant, trace: Array) -> Dictionary:
	var fallback: Dictionary = default_for("starfield_fleet_custom_v1")
	var out: Dictionary = _copy_object(value, trace, fallback)
	_int_field(out, "hull", 0, HULLS - 1, 0, trace)
	_int_field(out, "trail", 0, TRAILS - 1, 0, trace)
	_int_field(out, "updatedAt", 0, TS_CAP, 0, trace)
	return out

func _repair_enum(value: Variant, allowed: Array, trace: Array, reason: String) -> String:
	if typeof(value) == TYPE_STRING and allowed.has(String(value)):
		return String(value)
	trace.append(reason)
	return String(allowed[0])

func _repair_bool(value: Variant, trace: Array, reason: String) -> bool:
	if typeof(value) == TYPE_BOOL:
		return bool(value)
	trace.append(reason)
	return false

func _repair_value(key: String, value: Variant, trace: Array) -> Variant:
	match key:
		"starfield_fleet_custom_v1":
			return _repair_fleet_custom(value, trace)
		"starfield_codex_v1":
			return _repair_codex(value, trace)
		"sf_ship_upgrades_v1":
			return _repair_upgrades(value, trace)
		"sf_secured_credits_v1":
			var credits: int = _int_in(value, 0, CREDITS_CAP, 0)
			if not _deep_equal(credits, value):
				trace.append("credits")
			return credits
		"sf_fuel_level_v1":
			var fuel: float = _float_in(value, 0.0, FUEL_CAP, FUEL_DEFAULT)
			if not _deep_equal(fuel, value):
				trace.append("fuel")
			return fuel
		"sf_escorts_v1":
			return _repair_escorts(value, trace)
		"starfield_focus_v1":
			return _repair_focus_stats(value, trace)
		"sf_total_focus_v1":
			var total: int = _int_in(value, 0, TOTAL_FOCUS_CAP, 0)
			if not _deep_equal(total, value):
				trace.append("totalFocus")
			return total
		"sf_collection_v1":
			return _repair_collection(value, trace)
		"sf_rolls_v1":
			var rolls: int = _int_in(value, 0, ROLLS_CAP, 0)
			if not _deep_equal(rolls, value):
				trace.append("rolls")
			return rolls
		"sf_dry_v1":
			var dry: int = _int_in(value, 0, DRY_CAP, 0)
			if not _deep_equal(dry, value):
				trace.append("dryMinutes")
			return dry
		"sf_unopened_cores_v1":
			var cores: int = _int_in(value, 0, CORES_CAP, 3)
			if not _deep_equal(cores, value):
				trace.append("cores")
			return cores
		"sf_pending_planet_v1":
			return _repair_pending_planet(value, trace)
		"sf_pilot_progression_v1":
			return _repair_progression(value, trace)
		"sf_contract_streak_v1":
			var streak: int = _int_in(value, 0, STREAK_CAP, 0)
			if not _deep_equal(streak, value):
				trace.append("streak")
			return streak
		"sf_quality_profile":
			return _repair_enum(value, PROFILES, trace, "enum:quality")
		"sf_fps_mode":
			return _repair_enum(value, FPS_MODES, trace, "enum:fps")
		"sf_focus_eco":
			return _repair_bool(value, trace, "bool:focusEco")
		"sf_perf_hud":
			return _repair_bool(value, trace, "bool:perfHud")
		_:
			return value

# ------------------------------------------------------------------------------
# 6. Validation entry points
# ------------------------------------------------------------------------------

func heal_key(key: String, raw: Variant) -> Dictionary:
	var encoding: String = encoding_for(key)
	var parsed: Variant = null
	var parse_ok: bool = true
	var reason: String = ""
	match encoding:
		"json":
			if typeof(raw) == TYPE_STRING:
				var result: Dictionary = _parse_json_text(String(raw))
				parse_ok = bool(result["ok"])
				parsed = result["value"]
				if not parse_ok:
					reason = "invalid-json"
			else:
				parsed = raw
		"int", "float":
			if typeof(raw) == TYPE_STRING:
				parsed = _parse_number_text(String(raw))
			else:
				parsed = raw
		_:
			parsed = raw
	if encoding == "json" and not parse_ok:
		parsed = null
	var trace: Array = []
	var healed: Variant = _repair_value(key, parsed, trace)
	if not parse_ok:
		trace.push_front(reason)
	var ok: bool = parse_ok and _deep_equal(parsed, healed)
	if trace.is_empty() and not ok:
		trace.append("repaired")
	return {"ok": ok, "value": healed, "reason": String(trace[0]) if not trace.is_empty() else ""}

func validate_key(key: String, value: Variant) -> Dictionary:
	var trace: Array = []
	var healed: Variant = _repair_value(key, value, trace)
	return {"ok": _deep_equal(value, healed), "fixed": healed,
		"reason": String(trace[0]) if not trace.is_empty() else ""}

func heal_store(raw_store: Dictionary) -> Dictionary:
	var healed: Dictionary = {}
	var raw_out: Dictionary = {}
	var repaired: Array = []
	var missing: Array = []
	var reasons: Array = []
	for key in KEY_ORDER:
		if not raw_store.has(key):
			missing.append(key)
			continue
		var result: Dictionary = heal_key(key, raw_store[key])
		var value: Variant = result["value"]
		healed[key] = value
		raw_out[key] = to_raw(key, value)
		if not bool(result["ok"]):
			repaired.append(key)
			reasons.append("%s:%s" % [key, String(result["reason"])])
	var report: Dictionary = {
		"store": healed,
		"raw": raw_out,
		"repaired": repaired,
		"missing": missing,
		"reasons": reasons,
		"ok": repaired.is_empty(),
	}
	if not repaired.is_empty():
		save_repaired.emit(repaired)
	return report

func load_all(raw_store: Dictionary) -> Dictionary:
	var report: Dictionary = heal_store(raw_store)
	save_loaded.emit(report)
	return report

# ------------------------------------------------------------------------------
# 7. The 12 dirty-store scenarios (headless reproducible)
# ------------------------------------------------------------------------------

func seed_scenario(scenario_id: String) -> Dictionary:
	match scenario_id:
		"truncated_json":
			return {
				"sf_ship_upgrades_v1": "{\"engineSpeed\":2,\"fuelCap",
				"sf_pilot_progression_v1": "{\"xp\":12,",
				"starfield_focus_v1": "{\"totalFocus",
				"sf_collection_v1": "[{\"id\":\"trunc1\",\"tier\":\"rare\"",
				"sf_pending_planet_v1": "{\"kind\":\"pulsar\",\"na",
				"sf_escorts_v1": "[\"markerA\",\"markerB\"]",
				"sf_contract_streak_v1": "4",
				"sf_dry_v1": "45",
			}
		"null_payloads":
			return {
				"sf_ship_upgrades_v1": "null",
				"starfield_codex_v1": "null",
				"sf_collection_v1": "null",
				"starfield_focus_v1": "null",
				"sf_escorts_v1": "null",
				"sf_pilot_progression_v1": "null",
				"starfield_fleet_custom_v1": "null",
				"sf_pending_planet_v1": "null",
			}
		"negative_resources":
			return {
				"sf_unopened_cores_v1": "-7",
				"sf_secured_credits_v1": "-500",
				"sf_total_focus_v1": "-3",
				"sf_rolls_v1": "-2",
				"sf_dry_v1": "-9",
				"sf_contract_streak_v1": "-11",
				"sf_fuel_level_v1": "-42.5",
			}
		"nan_text_values":
			return {
				"sf_fuel_level_v1": "NaN",
				"sf_secured_credits_v1": "NaN",
				"sf_total_focus_v1": "NaN",
				"sf_unopened_cores_v1": "NaN",
				"sf_rolls_v1": "NaN",
				"sf_contract_streak_v1": "NaN",
				"sf_dry_v1": "NaN",
				"sf_ship_upgrades_v1": "{\"engineSpeed\":NaN}",
			}
		"infinity_values":
			return {
				"sf_fuel_level_v1": "Infinity",
				"sf_secured_credits_v1": "Infinity",
				"sf_total_focus_v1": "Infinity",
				"sf_unopened_cores_v1": "Infinity",
				"sf_rolls_v1": "Infinity",
				"sf_contract_streak_v1": "Infinity",
				"sf_dry_v1": "Infinity",
				"starfield_fleet_custom_v1": "{\"hull\":1e999,\"trail\":-1e999,\"updatedAt\":1e999}",
				"starfield_focus_v1": "{\"totalFocusMinutes\":1e999,\"completedVoyages\":1e999,\"bestStreak\":1e999,\"history\":[]}",
			}
		"oversized_arrays":
			var collection: Array = []
			for index in range(5000):
				collection.append({"id": "planet_%d" % index, "tier": "rare",
					"name": "行星%d" % index, "minutes": 30, "hue": index % 360,
					"at": "2026-12-11", "ts": 1000 + index, "focusAtBirth": 0,
					"bound": false, "from": null})
			var history: Array = []
			for index in range(500):
				history.append({"date": "2026-12-11", "minutes": 25, "status": "SUCCESS"})
			var escorts: Array = []
			for index in range(50):
				escorts.append("escort_%d" % index)
			return {
				"sf_collection_v1": JSON.stringify(collection),
				"starfield_focus_v1": JSON.stringify({"totalFocusMinutes": 100,
					"completedVoyages": 3, "failedVoyages": 0, "currentStreak": 1,
					"bestStreak": 2, "unlockedRewards": {"hull_titan": true,
						"trail_golden": false, "relic_focus": false}, "history": history}),
				"sf_escorts_v1": JSON.stringify(escorts),
			}
		"illegal_enums":
			return {
				"sf_collection_v1": JSON.stringify([{"id": "enum_1", "tier": "mythical",
					"name": "非法品阶", "minutes": 45, "hue": 400, "at": "not-a-date",
					"ts": 5, "focusAtBirth": 0, "bound": false, "from": null}]),
				"sf_quality_profile": "ultra",
				"sf_fps_mode": "240",
				"sf_focus_eco": "yes",
				"sf_perf_hud": "1",
			}
		"legacy_missing_fields":
			return {
				"sf_collection_v1": JSON.stringify([{"id": "legacy_1"},
					{"id": "legacy_2", "tier": "rare", "name": "旧存档"}]),
				"starfield_codex_v1": JSON.stringify({"old_discovery": true}),
			}
		"wrong_type_fields":
			return {
				"starfield_focus_v1": "{\"totalFocusMinutes\":\"12\",\"history\":\"nope\"}",
				"sf_escorts_v1": "{\"not\":\"an-array\"}",
				"sf_collection_v1": "\"just-a-string\"",
				"sf_ship_upgrades_v1": "[]",
				"sf_quality_profile": "42",
			}
		"corrupted_array_items":
			var mixed: Array = [null, 42, {"id": ""}, {"id": "good_1", "tier": "rare",
				"name": "完好", "minutes": 30, "hue": 12, "at": "2026-12-11",
				"ts": 9, "focusAtBirth": 0, "bound": false, "from": null},
				{"id": "good_1", "tier": "rare"}, "garbage"]
			return {"sf_collection_v1": JSON.stringify(mixed)}
		"tampered_save_code":
			var healthy: Dictionary = {}
			for key in KEY_ORDER:
				healthy[key] = default_for(key)
			var envelope: String = encode_store(healthy)
			var tampered: String = envelope.replace("\"crc32\":\"", "\"crc32\":\"0")
			return {"__save_code__": export_code_from_text(tampered)}
		"empty_localstorage":
			return {}
		_:
			return {}

# A code builder that bypasses encode_store() so a tampered envelope can be
# exported without recomputing its checksum.
func export_code_from_text(text: String) -> String:
	return Marshalls.raw_to_base64(text.to_utf8_buffer())

func run_scenario(scenario_id: String) -> Dictionary:
	var expectations: Dictionary = SCENARIO_EXPECTATIONS.get(scenario_id, {})
	var min_repaired: int = int(expectations.get("min_repaired", 0))
	var min_missing: int = int(expectations.get("min_missing", 0))
	if scenario_id == "tampered_save_code":
		var seed: Dictionary = seed_scenario(scenario_id)
		var code: String = String(seed.get("__save_code__", ""))
		var decoded: Dictionary = import_code(code)
		var rejected: bool = not bool(decoded["ok"])
		return {"id": scenario_id, "ok": rejected, "repaired_count": 0,
			"repaired": [], "missing": [], "stable": rejected,
			"detail": "rejected:" + String(decoded["reason"])}
	var raw_store: Dictionary = seed_scenario(scenario_id)
	var report: Dictionary = heal_store(raw_store)
	var second: Dictionary = heal_store(report["store"])
	var stable: bool = second.repaired.is_empty()
	var repaired_count: int = report["repaired"].size()
	var missing_count: int = report["missing"].size()
	var ok: bool = stable and repaired_count >= min_repaired and missing_count >= min_missing
	return {"id": scenario_id, "ok": ok, "repaired_count": repaired_count,
		"repaired": report["repaired"], "missing": report["missing"],
		"stable": stable, "detail": "repaired=%d missing=%d" % [repaired_count, missing_count]}

func run_all_scenarios() -> Array:
	var results: Array = []
	for scenario_id in DIRTY_SCENARIOS:
		results.append(run_scenario(scenario_id))
	return results

# ------------------------------------------------------------------------------
# 8. Headless self-test helper (tests/test_gameplay_headless.gd calls this)
# ------------------------------------------------------------------------------

func debug_selftest() -> Array[String]:
	var issues: Array[String] = []
	if _crc32("123456789") != 0xCBF43926:
		issues.append("CRC32 IEEE check vector must be 0xCBF43926")
	if DIRTY_SCENARIOS.size() != 12:
		issues.append("exactly 12 dirty-store scenarios must be registered")
	if KEY_ORDER.size() != 19:
		issues.append("the schema must own exactly 19 keys")
	var sample: Dictionary = {}
	for key in KEY_ORDER:
		sample[key] = default_for(key)
	var healed_sample: Dictionary = heal_store(sample)
	if not healed_sample["repaired"].is_empty():
		issues.append("defaults must validate clean, got " + str(healed_sample["repaired"]))
	var envelope: String = encode_store(sample)
	var decoded: Dictionary = decode_store(envelope)
	if not bool(decoded["ok"]):
		issues.append("a freshly encoded save must decode: " + String(decoded["reason"]))
	elif not _deep_equal(decoded["store"], sample):
		issues.append("encode/decode must round-trip losslessly")
	var code: String = export_code(sample)
	var imported: Dictionary = import_code(code)
	if not bool(imported["ok"]):
		issues.append("a save code must round-trip: " + String(imported["reason"]))
	var tampered: Dictionary = decode_store(envelope.replace("\"crc32\":\"", "\"crc32\":\"f"))
	if bool(tampered["ok"]):
		issues.append("a tampered CRC32 must be rejected")
	var future_payload: Dictionary = {"schema": SAVE_SCHEMA_ID, "version": 99, "keys": sample}
	future_payload["crc32"] = _hex8(_crc32(_canonical(future_payload)))
	var future: Dictionary = decode_store(JSON.stringify(future_payload))
	if bool(future["ok"]):
		issues.append("a future envelope version must be rejected")
	elif String(future["reason"]) != "future-version":
		issues.append("a future envelope must be rejected as future-version")
	for result in run_all_scenarios():
		var row: Dictionary = result
		if not bool(row["ok"]):
			issues.append("scenario " + String(row["id"]) + " failed: " + String(row["detail"]))
	return issues
