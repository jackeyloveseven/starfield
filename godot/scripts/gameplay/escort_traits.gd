class_name EscortTraits
extends RefCounted

# ==============================================================================
# STARFIELD // ESCORT TRAIT & LINEAGE BOND ENGINE (GODOT 4.3)
# 6 deterministic traits, 2/3 same-lineage bonds, FNV-1a 32-bit card derivation
# Ported 1:1 from starfield.html Build 212/213 (StarfieldHatch.ESCORT_TRAITS).
#
# Design contract (unchanged from the web build):
#   * a trait is DERIVED from the card id, never stored, so an old save needs no
#     migration: the same card is always the same trait;
#   * card tier scales the trait strength (common .. legendary);
#   * two cards of the same trait line trigger Bond I (x1.25), three trigger
#     Bond II (x1.6);
#   * bond level converts into cargo slots (+1 / +2) in ExtractionCargo.
# ==============================================================================

signal bonuses_recomputed(bonus: Dictionary, bond_level: int)

enum Trait { SLING = 0, TRACTOR = 1, REFINE = 2, WARP = 3, GATE = 4, FOCUS = 5 }

const TRAIT_COUNT: int = 6
const MAX_ESCORTS: int = 3

const FNV_OFFSET_BASIS: int = 0x811C9DC5
const FNV_PRIME: int = 0x01000193
const U32_MASK: int = 0xFFFFFFFF
const SURROGATE_HIGH_BASE: int = 0xD800
const SURROGATE_LOW_BASE: int = 0xDC00
const ASTRAL_BASE: int = 0x10000

const BOND_LEVEL_1_COUNT: int = 2
const BOND_LEVEL_2_COUNT: int = 3
const BOND_LEVEL_1_MULT: float = 1.25
const BOND_LEVEL_2_MULT: float = 1.6

const CARGO_SLOTS_BASE: int = 6
const CARGO_SLOTS_PER_BOND: int = 2

# id / display name / card short tag / unit / kind (kind drives the label shape)
const TRAITS = [
	{"id": "sling", "name": "引力弹弓增幅", "short": "弹弓", "unit": 0.18, "kind": "pct"},
	{"id": "tractor", "name": "牵引光束提速", "short": "牵引", "unit": 0.20, "kind": "pct"},
	{"id": "refine", "name": "货舱淬炼倍率", "short": "淬炼", "unit": 0.15, "kind": "flat"},
	{"id": "warp", "name": "跃迁节能", "short": "跃迁", "unit": 0.12, "kind": "pct"},
	{"id": "gate", "name": "共振门连击延长", "short": "连击", "unit": 1.20, "kind": "sec"},
	{"id": "focus", "name": "番茄钟星核掉率", "short": "星核", "unit": 1.00, "kind": "core"},
]

const TIER_TRAIT_MULT = {
	"common": 0.6,
	"uncommon": 0.8,
	"rare": 1.0,
	"epic": 1.25,
	"legendary": 1.5,
}

const TIER_FALLBACK: String = "common"

var _escort_ids: Array[String] = []
var _collection: Dictionary = {}
var _cache: Dictionary = {}
var _dirty: bool = true

func _init(collection: Dictionary = {}, escort_ids: Array = []) -> void:
	set_collection(collection)
	set_escorts(escort_ids)

# ------------------------------------------------------------------------------
# 1. FNV-1a 32-bit derivation (exact JS parity, including UTF-16 code units)
# ------------------------------------------------------------------------------

static func _fnv_step(hash_value: int, unit: int) -> int:
	var mixed: int = (hash_value ^ unit) & U32_MASK
	return (mixed * FNV_PRIME) & U32_MASK

# Hashing UTF-16 code units (not Unicode scalar values) is what makes this match
# String.prototype.charCodeAt in the web build: an astral character contributes
# two hash steps, exactly like a JavaScript string does.
static func fnv1a_32(text: String) -> int:
	var h: int = FNV_OFFSET_BASIS
	for i in range(text.length()):
		var code: int = text.unicode_at(i)
		if code <= 0xFFFF:
			h = _fnv_step(h, code)
		else:
			var astral: int = code - ASTRAL_BASE
			h = _fnv_step(h, SURROGATE_HIGH_BASE + (astral >> 10))
			h = _fnv_step(h, SURROGATE_LOW_BASE + (astral & 0x3FF))
	return h

static func trait_index_for_id(item_id: String) -> int:
	if item_id.is_empty():
		return -1
	return fnv1a_32(item_id) % TRAIT_COUNT

static func trait_for_id(item_id: String) -> Dictionary:
	var index: int = trait_index_for_id(item_id)
	if index < 0 or index >= TRAITS.size():
		return {}
	return TRAITS[index]

static func trait_id_for(item_id: String) -> String:
	var trait_def: Dictionary = trait_for_id(item_id)
	if trait_def.is_empty():
		return ""
	return String(trait_def["id"])

static func tier_multiplier(tier: String) -> float:
	if TIER_TRAIT_MULT.has(tier):
		return float(TIER_TRAIT_MULT[tier])
	return float(TIER_TRAIT_MULT[TIER_FALLBACK])

# Tiered trait strength, e.g. sling 0.18 * epic 1.25 = 0.225.
static func trait_value(trait_id: String, tier: String) -> float:
	for trait_def in TRAITS:
		if String(trait_def["id"]) == trait_id:
			return float(trait_def["unit"]) * tier_multiplier(tier)
	return 0.0

# Card-face label,字数受控 to stay inside a 320 px wide card.
static func format_label(item_id: String, tier: String) -> String:
	var trait_def: Dictionary = trait_for_id(item_id)
	if trait_def.is_empty():
		return ""
	var value: float = float(trait_def["unit"]) * tier_multiplier(tier)
	var kind: String = String(trait_def["kind"])
	var number_text: String = ""
	if kind == "core":
		number_text = "+" + str(maxi(1, int(round(value)))) + "颗"
	elif kind == "sec":
		number_text = "窗口+" + ("%.1f" % value) + "s"
	else:
		number_text = "+" + str(int(round(value * 100.0))) + "%"
	return "◆ " + String(trait_def["short"]) + " " + number_text

static func cargo_slots_for(bond_level: int) -> int:
	var level: int = clampi(bond_level, 0, 2)
	return CARGO_SLOTS_BASE + CARGO_SLOTS_PER_BOND * level

# ------------------------------------------------------------------------------
# 2. Escort roster (at most 3 cards, mirrors the web localStorage slice(0, 3))
# ------------------------------------------------------------------------------

func set_collection(collection: Dictionary) -> void:
	_collection = collection.duplicate(true)
	_dirty = true

func set_escorts(ids: Array) -> void:
	var sane: Array[String] = []
	for entry in ids:
		var item_id: String = String(entry)
		if item_id.is_empty():
			continue
		if sane.has(item_id):
			continue
		sane.append(item_id)
		if sane.size() >= MAX_ESCORTS:
			break
	_escort_ids = sane
	_dirty = true

func get_escorts() -> Array[String]:
	return _escort_ids.duplicate()

func is_escorted(item_id: String) -> bool:
	return _escort_ids.has(item_id)

# Returns true when the card ends up ESCORTING the fleet.
func toggle_escort(item_id: String) -> bool:
	if item_id.is_empty():
		return false
	var index: int = _escort_ids.find(item_id)
	if index >= 0:
		_escort_ids.remove_at(index)
		_dirty = true
		return false
	if _escort_ids.size() >= MAX_ESCORTS:
		_escort_ids.remove_at(0)
	_escort_ids.append(item_id)
	_dirty = true
	return true

func tier_of(item_id: String) -> String:
	if not _collection.has(item_id):
		return TIER_FALLBACK
	var record: Variant = _collection[item_id]
	if typeof(record) != TYPE_DICTIONARY:
		return TIER_FALLBACK
	var tier: Variant = record.get("tier", TIER_FALLBACK)
	if typeof(tier) != TYPE_STRING:
		return TIER_FALLBACK
	return String(tier)

func name_of(item_id: String) -> String:
	if not _collection.has(item_id):
		return ""
	var record: Variant = _collection[item_id]
	if typeof(record) != TYPE_DICTIONARY:
		return ""
	return String(record.get("name", ""))

# ------------------------------------------------------------------------------
# 3. Bonus + bond aggregation (same accumulation and bond multiply order)
# ------------------------------------------------------------------------------

func recompute() -> Dictionary:
	var bonus: Dictionary = {}
	var counts: Dictionary = {}
	var picked: Array = []
	for trait_def in TRAITS:
		bonus[String(trait_def["id"])] = 0.0
	for item_id in _escort_ids:
		var trait_def: Dictionary = trait_for_id(item_id)
		if trait_def.is_empty():
			continue
		var trait_id: String = String(trait_def["id"])
		var tier: String = tier_of(item_id)
		var weighted: float = float(trait_def["unit"]) * tier_multiplier(tier)
		bonus[trait_id] = float(bonus[trait_id]) + weighted
		counts[trait_id] = int(counts.get(trait_id, 0)) + 1
		picked.append({
			"trait": trait_id,
			"name": String(trait_def["name"]),
			"value": weighted,
			"item_id": item_id,
			"item_name": name_of(item_id),
			"tier": tier,
		})

	var bonds: Array = []
	var bond_level: int = 0
	for trait_def in TRAITS:
		var trait_id: String = String(trait_def["id"])
		var count: int = int(counts.get(trait_id, 0))
		if count < BOND_LEVEL_1_COUNT:
			continue
		var level: int = 2 if count >= BOND_LEVEL_2_COUNT else 1
		var mult: float = BOND_LEVEL_2_MULT if level == 2 else BOND_LEVEL_1_MULT
		bonus[trait_id] = float(bonus[trait_id]) * mult
		bond_level = maxi(bond_level, level)
		bonds.append({
			"trait": trait_id,
			"name": String(trait_def["name"]),
			"count": count,
			"level": level,
			"mult": mult,
		})

	_cache = {
		"bonus": bonus,
		"counts": counts,
		"bonds": bonds,
		"bond_level": bond_level,
		"picked": picked,
		"cargo_slots": cargo_slots_for(bond_level),
	}
	_dirty = false
	bonuses_recomputed.emit(bonus, bond_level)
	return _cache

func get_bonuses(force: bool = false) -> Dictionary:
	if force or _dirty or _cache.is_empty():
		return recompute()
	return _cache

func bonus_of(trait_id: String) -> float:
	var bonuses: Dictionary = get_bonuses()
	var table: Dictionary = bonuses["bonus"]
	return float(table.get(trait_id, 0.0))

func bond_level() -> int:
	var bonuses: Dictionary = get_bonuses()
	return int(bonuses["bond_level"])

func cargo_slots() -> int:
	var bonuses: Dictionary = get_bonuses()
	return int(bonuses["cargo_slots"])

func bonds() -> Array:
	var bonuses: Dictionary = get_bonuses()
	return bonuses["bonds"]

# ------------------------------------------------------------------------------
# 4. Headless self-test helper (tests/test_gameplay_headless.gd calls this)
# ------------------------------------------------------------------------------

func debug_selftest() -> Array[String]:
	var issues: Array[String] = []
	if fnv1a_32("") != FNV_OFFSET_BASIS:
		issues.append("fnv1a_32 empty string must equal the offset basis")
	if fnv1a_32("a") != 0xE40C292C:
		issues.append("fnv1a_32('a') must equal 0xE40C292C")
	if fnv1a_32("foobar") != 0xBF9CF968:
		issues.append("fnv1a_32('foobar') must equal 0xBF9CF968")
	if TRAITS.size() != TRAIT_COUNT:
		issues.append("trait table must hold exactly 6 entries")
	if absf(tier_multiplier("legendary") - 1.5) > 0.0001:
		issues.append("legendary tier multiplier must be 1.5")
	if cargo_slots_for(0) != 6 or cargo_slots_for(2) != 10:
		issues.append("cargo slots must be 6 / 8 / 10 for bond level 0 / 1 / 2")
	var probe: EscortTraits = EscortTraits.new({}, [])
	var with_traits: Array = []
	for suffix in ["alpha", "bravo", "charlie"]:
		with_traits.append({"id": "probe_" + suffix, "tier": "rare", "name": suffix})
	probe.set_collection({"probe_alpha": {"tier": "rare", "name": "alpha"},
		"probe_bravo": {"tier": "rare", "name": "bravo"},
		"probe_charlie": {"tier": "rare", "name": "charlie"}})
	probe.set_escorts(["probe_alpha", "probe_bravo", "probe_charlie"])
	var bonuses: Dictionary = probe.recompute()
	if bonuses.size() != 6:
		issues.append("recompute() must expose exactly 6 aggregate fields")
	var ids: Array = probe.get_escorts()
	if ids.size() != 3:
		issues.append("escort roster must cap at 3 cards")
	return issues
