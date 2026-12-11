class_name ExtractionCargo
extends RefCounted

# ==============================================================================
# STARFIELD // RISK CARGO, SLINGSHOT REFINING & EXTRACTION STATE MACHINE
# (GODOT 4.3)
# Ported from starfield.html Build 212/213:
#   StarfieldInFlightExtraction (cargo bay, evac gate, supply station) +
#   triggerSlingshotBoost / updateSlingshotMechanic (gravity slingshot refine).
#
# Three systems live here because they share one economy ledger:
#   1. RISK CARGO   - fixed bay of battle loot; high-tier loot draws pirate
#                     patrols (legendary/epic always, otherwise a 40% roll);
#   2. SLING REFINE - a slingshot surge enriches every bay item by
#                     max(15, value * 15%) and pays 280 ST scaled by the
#                     "引力弹弓增幅" trait and the PHOENIX WING formation;
#   3. EVAC STATE   - SEARCHING -> GATE_AHEAD -> CHARGING -> EVACUATED ->
#                     IMPLODING -> COMPLETE, plus STATION_DOCKED for the deep
#                     space supply station. Charge only accumulates inside the
#                     gate radius (2400 * formation gate tolerance) and decays
#                     outside it, exactly like the web build.
# ==============================================================================

signal cargo_changed(count: int, max_cargo: int)
signal stardust_changed(total: int, delta: int)
signal gate_phase_changed(next_phase: int, label: String)
signal evacuation_completed(summary: Dictionary)
signal cargo_jettisoned(lost_count: int, lost_value: int)
signal slingshot_refine_applied(gain: int, percent: float)
signal ambush_triggered(count: int, reason: String)
signal supply_station_docked(summary: Dictionary)

enum EvacPhase {
	SEARCHING = 0,
	GATE_AHEAD = 1,
	CHARGING = 2,
	EVACUATED = 3,
	IMPLODING = 4,
	COMPLETE = 5,
	STATION_DOCKED = 6,
}

# --- economy reference (numbers extracted read-only from starfield.html) ------
const CARGO_SLOTS_BASE: int = 6
const HOLD_MULT_PER_ITEM: float = 0.18
const HOLD_MULT_CAP: float = 1.5
const DEEP_REFINE_MAX: float = 2.0
const CORE_CARGO_THRESHOLD: int = 4
const CORE_DIVISOR: int = 1900
const EVAC_BONUS_ST: int = 600
const SUPPLY_STATION_MULT: float = 1.15
const SUPPLY_STATION_DOCK_ST: int = 80
const TRACTOR_LEVEL_STEP: float = 0.3
const TRACTOR_MUL_CAP: float = 2.2
const CODEX_BONUS_CAP: float = 0.35
const CREDITS_CAP: int = 1000000000
const CORES_CAP: int = 1000000

# --- gravity slingshot --------------------------------------------------------
const SLINGSHOT_ENRICH_PCT: float = 0.15
const SLINGSHOT_ENRICH_MIN_ST: int = 15
const SLINGSHOT_STARDUST_BASE: float = 280.0
const SLINGSHOT_WARP_DELTA: float = 2.0
const SLINGSHOT_WARP_CAP: float = 3.8
const SLINGSHOT_FUEL_RATIO: float = 0.25

# --- salvage / ambush ---------------------------------------------------------
const SALVAGE_RADIUS: float = 4600.0
const SALVAGE_TARGET_RADIUS: float = 2600.0
const SALVAGE_RATE: float = 0.48
const AMBUSH_RANDOM_CHANCE: float = 0.4
const AMBUSH_COUNT: int = 2

# --- evac gate / station ------------------------------------------------------
const GATE_SPAWN_AHEAD: float = 8500.0
const GATE_REGION_RADIUS: float = 1200.0
const GATE_CHARGE_RADIUS: float = 2400.0
const GATE_PROGRESS_RATE: float = 0.65
const GATE_DECAY_RATE: float = 0.2
const GATE_IMPLODE_RATE: float = 1.5
const GATE_DERELICT_CULL: float = 12000.0

var secured_credits: int = 0
var unopened_cores: int = 0
var cargo: Array[Dictionary] = []
var max_cargo: int = CARGO_SLOTS_BASE
var phase: EvacPhase = EvacPhase.SEARCHING
var gate_position: Vector3 = Vector3.ZERO
var gate_progress: float = 0.0
var gate_imploding: float = 0.0
var salvage_progress: float = 0.0
var deep_refine_mult: float = 1.0
var tractor_level: int = 1
var codex_bonus: float = 0.0

var _tactics: FormationTactics = null
var _traits: EscortTraits = null
var _aux_cache: Dictionary = {}
var _station_docked: bool = false

func _init(tactics: FormationTactics = null, traits: EscortTraits = null) -> void:
	_aux_cache = FormationTactics.multipliers_for(FormationTactics.Formation.DELTA_V)
	if tactics != null:
		bind_tactics(tactics)
	if traits != null:
		bind_escort_traits(traits)
	_refresh_cargo_slots()

# ------------------------------------------------------------------------------
# 1. Wiring (signals are the only coupling to the other gameplay systems)
# ------------------------------------------------------------------------------

func bind_tactics(tactics: FormationTactics) -> void:
	if _tactics != null and _tactics.formation_changed.is_connected(_on_formation_changed):
		_tactics.formation_changed.disconnect(_on_formation_changed)
	_tactics = tactics
	if _tactics == null:
		return
	_aux_cache = _tactics.multipliers()
	if not _tactics.formation_changed.is_connected(_on_formation_changed):
		_tactics.formation_changed.connect(_on_formation_changed)

func bind_escort_traits(traits: EscortTraits) -> void:
	if _traits != null and _traits.bonuses_recomputed.is_connected(_on_traits_recomputed):
		_traits.bonuses_recomputed.disconnect(_on_traits_recomputed)
	_traits = traits
	if _traits == null:
		return
	if not _traits.bonuses_recomputed.is_connected(_on_traits_recomputed):
		_traits.bonuses_recomputed.connect(_on_traits_recomputed)
	_on_traits_recomputed(_traits.get_bonuses(), _traits.bond_level())

func _on_formation_changed(index: int, display_name: String) -> void:
	_aux_cache = FormationTactics.multipliers_for(index)
	# The gate tolerance moves with the formation, so the HUD has to re-read the
	# charge window immediately instead of waiting for the next phase change.
	gate_phase_changed.emit(int(phase), phase_label())

func _on_traits_recomputed(bonus: Dictionary, bond_level: int) -> void:
	if _traits != null:
		max_cargo = _traits.cargo_slots()
	else:
		max_cargo = CARGO_SLOTS_BASE
	cargo_changed.emit(cargo.size(), max_cargo)

func _refresh_cargo_slots() -> void:
	if _traits != null:
		max_cargo = _traits.cargo_slots()
	else:
		max_cargo = CARGO_SLOTS_BASE

func _multiplier(key: String) -> float:
	if _aux_cache.is_empty():
		return 1.0
	return float(_aux_cache.get(key, 1.0))

# ------------------------------------------------------------------------------
# 2. Risk cargo bay
# ------------------------------------------------------------------------------

func add_cargo(item: Dictionary) -> bool:
	if item.is_empty():
		return false
	if not item.has("id"):
		return false
	if cargo.size() >= max_cargo:
		return false
	cargo.append(item.duplicate(true))
	cargo_changed.emit(cargo.size(), max_cargo)
	return true

func cargo_value() -> int:
	var total: int = 0
	for item in cargo:
		total += int(item.get("value", 0))
	return total

func cargo_count() -> int:
	return cargo.size()

func clear_cargo() -> void:
	cargo.clear()
	cargo_changed.emit(0, max_cargo)

# High-value loot draws a patrol. The web build always spawns 2 for
# legendary/epic and rolls 40% for everything else.
static func ambush_for_tier(tier: String, roll: float) -> int:
	if tier == "legendary" or tier == "epic":
		return AMBUSH_COUNT
	if roll < AMBUSH_RANDOM_CHANCE:
		return AMBUSH_COUNT
	return 0

func spawn_pirate_patrol(count: int, reason: String = "high-value-cargo") -> void:
	if count <= 0:
		return
	ambush_triggered.emit(count, reason)

# Salvage tick: the tractor trait and the ECHELON formation both speed this up.
func salvage_tick(delta: float) -> bool:
	salvage_progress = minf(1.0, salvage_progress + delta * SALVAGE_RATE * tractor_multiplier())
	if salvage_progress >= 1.0:
		salvage_progress = 0.0
		return true
	return false

func tractor_multiplier() -> float:
	var level: int = maxi(1, tractor_level)
	var from_upgrade: float = 1.0 + float(level - 1) * TRACTOR_LEVEL_STEP
	var capped: float = minf(from_upgrade, TRACTOR_MUL_CAP)
	return capped * _multiplier("tractor_rate")

func set_tractor_level(level: int) -> void:
	tractor_level = clampi(level, 1, 5)

func set_codex_bonus(bonus: float) -> void:
	codex_bonus = clampf(bonus, 0.0, CODEX_BONUS_CAP)

func codex_multiplier() -> float:
	return 1.0 + codex_bonus

# ------------------------------------------------------------------------------
# 3. Stardust ledger
# ------------------------------------------------------------------------------

func add_secured_credits(amount: float, ignore_multiplier: bool = false) -> int:
	if not is_finite(amount):
		return 0
	var scaled: float = amount
	if not ignore_multiplier:
		scaled = amount * codex_multiplier()
	var delta: int = maxi(0, int(round(scaled)))
	secured_credits = mini(CREDITS_CAP, secured_credits + delta)
	stardust_changed.emit(secured_credits, delta)
	return delta

func spend_secured_credits(amount: int) -> bool:
	if amount <= 0:
		return false
	if secured_credits < amount:
		return false
	secured_credits -= amount
	stardust_changed.emit(secured_credits, -amount)
	return true

func add_cores(count: int) -> int:
	if count <= 0:
		return unopened_cores
	unopened_cores = mini(CORES_CAP, unopened_cores + count)
	return unopened_cores

func set_deep_refine_mult(mult: float) -> void:
	# One-shot multiplier banked by a deep-space choice; consumed by the next
	# extract_all_cargo() call, exactly like window.__sfDeepRefine.
	deep_refine_mult = clampf(mult, 1.0, DEEP_REFINE_MAX)

# ------------------------------------------------------------------------------
# 4. Extraction (bay -> stardust), the "满舱倍率" payout
# ------------------------------------------------------------------------------

func hold_multiplier(refine_bonus: float = 0.0) -> float:
	var count_mult: float = minf(HOLD_MULT_CAP, float(cargo.size()) * HOLD_MULT_PER_ITEM)
	return 1.0 + count_mult + refine_bonus

func refine_trait_bonus() -> float:
	if _traits == null:
		return 0.0
	return _traits.bonus_of("refine")

func extract_all_cargo(source_label: String, bonus_mult: float = 1.0) -> Dictionary:
	if cargo.is_empty():
		return {"count": 0, "total_value": 0, "core_awarded": 0,
			"hold_mult": 1.0, "source": source_label}
	var raw_value: int = cargo_value()
	var hold: float = hold_multiplier(refine_trait_bonus()) * deep_refine_mult
	var final_value: int = maxi(0, int(round(float(raw_value) * hold * bonus_mult)))
	deep_refine_mult = 1.0
	var count: int = cargo.size()
	var core_awarded: int = 1 if count >= CORE_CARGO_THRESHOLD else 0
	if core_awarded > 0:
		add_cores(1)
	clear_cargo()
	add_secured_credits(float(final_value), true)
	return {"count": count, "total_value": final_value, "core_awarded": core_awarded,
		"hold_mult": hold, "source": source_label}

func jettison_cargo_on_crash() -> Dictionary:
	var lost_count: int = cargo.size()
	var lost_value: int = cargo_value()
	clear_cargo()
	cargo_jettisoned.emit(lost_count, lost_value)
	return {"lost_count": lost_count, "lost_value": lost_value}

# ------------------------------------------------------------------------------
# 5. Gravity slingshot: warp surge + stardust + bay refining
# ------------------------------------------------------------------------------

# Enrich every bay item by max(15, value * percent). percent already carries the
# 引力弹弓增幅 trait (0.15 * (1 + bonus)); gain_mult carries the PHOENIX WING
# +18% formation bonus.
func enrich_cargo_by_slingshot(percent: float = SLINGSHOT_ENRICH_PCT, gain_mult: float = 1.0) -> int:
	if cargo.is_empty():
		return 0
	var pct: float = percent * gain_mult
	var gain: int = 0
	for index in range(cargo.size()):
		var item: Dictionary = cargo[index]
		var value: int = int(item.get("value", 0))
		var add: int = maxi(SLINGSHOT_ENRICH_MIN_ST, int(round(float(value) * pct)))
		item["value"] = value + add
		cargo[index] = item
		gain += add
	if gain > 0:
		cargo_changed.emit(cargo.size(), max_cargo)
		slingshot_refine_applied.emit(gain, pct)
	return gain

func slingshot_enrich_percent() -> float:
	var trait_bonus: float = 0.0
	if _traits != null:
		trait_bonus = _traits.bonus_of("sling")
	return SLINGSHOT_ENRICH_PCT * (1.0 + trait_bonus)

# Full slingshot pipeline, mirroring triggerSlingshotBoost():
#   warp += 2.0 * (1 + slingTrait), capped at 3.8, scaled by the formation;
#   +280 ST * (1 + slingTrait) * formation stardust;
#   fuel +25% of maxFuel (returned to the caller, the fuel ledger owns it);
#   bay items refined by 15% * (1 + slingTrait) * formation sling bonus.
func trigger_slingshot(warp_current: float = 0.0) -> Dictionary:
	var trait_bonus: float = 0.0
	if _traits != null:
		trait_bonus = _traits.bonus_of("sling")
	var sling_scale: float = 1.0 + trait_bonus
	var warp_delta: float = SLINGSHOT_WARP_DELTA * sling_scale
	if _tactics != null:
		warp_delta = _tactics.sling_warp_delta(warp_delta)
	var warp_next: float = minf(SLINGSHOT_WARP_CAP, warp_current + warp_delta)
	var stardust: float = SLINGSHOT_STARDUST_BASE * sling_scale
	if _tactics != null:
		stardust = float(_tactics.sling_stardust(stardust))
	var stardust_gain: int = add_secured_credits(stardust, true)
	var gain_mult: float = 1.0
	if _tactics != null:
		gain_mult = _tactics.sling_boost_multiplier()
	var cargo_gain: int = enrich_cargo_by_slingshot(slingshot_enrich_percent(), gain_mult)
	return {"warp": warp_next, "warp_delta": warp_delta, "stardust": stardust_gain,
		"cargo_gain": cargo_gain, "fuel_ratio": SLINGSHOT_FUEL_RATIO,
		"enrich_percent": slingshot_enrich_percent() * gain_mult}

# ------------------------------------------------------------------------------
# 6. Evacuation state machine
# ------------------------------------------------------------------------------

func phase_label() -> String:
	match phase:
		EvacPhase.SEARCHING:
			return "✦ 搜寻撤离门中..."
		EvacPhase.GATE_AHEAD:
			return "✦ 撤离门已定位"
		EvacPhase.CHARGING:
			return "✦ 折跃撤离中 %d%%" % int(round(gate_progress * 100.0))
		EvacPhase.EVACUATED:
			return "✦ 折跃完成"
		EvacPhase.IMPLODING:
			return "✦ 奇点坍缩"
		EvacPhase.COMPLETE:
			return "✦ 撤离门已关闭"
		EvacPhase.STATION_DOCKED:
			return "✦ 补给站停靠"
		_:
			return "✦ 未知撤离阶段"

func gate_distance(lead_position: Vector3) -> float:
	if phase == EvacPhase.SEARCHING:
		return 0.0
	return lead_position.distance_to(gate_position)

func gate_charge_radius() -> float:
	return GATE_CHARGE_RADIUS * _multiplier("gate_tolerance")

func spawn_evac_gate(position: Vector3) -> void:
	gate_position = position
	gate_progress = 0.0
	gate_imploding = 0.0
	_station_docked = false
	_set_phase(EvacPhase.GATE_AHEAD)

func tick(delta: float, lead_position: Vector3) -> void:
	match phase:
		EvacPhase.GATE_AHEAD:
			if gate_distance(lead_position) < gate_charge_radius():
				_set_phase(EvacPhase.CHARGING)
		EvacPhase.CHARGING:
			if gate_distance(lead_position) < gate_charge_radius():
				gate_progress = minf(1.0, gate_progress + delta * GATE_PROGRESS_RATE)
				if gate_progress >= 1.0:
					_trigger_evacuation()
			else:
				gate_progress = maxf(0.0, gate_progress - delta * GATE_DECAY_RATE)
				if gate_progress <= 0.0:
					_set_phase(EvacPhase.GATE_AHEAD)
		EvacPhase.EVACUATED:
			gate_imploding -= delta * GATE_IMPLODE_RATE
			if gate_imploding <= 0.0:
				_set_phase(EvacPhase.COMPLETE)
		_:
			pass

func _set_phase(next_phase: EvacPhase) -> void:
	if phase == next_phase:
		return
	phase = next_phase
	gate_phase_changed.emit(int(phase), phase_label())

func _trigger_evacuation() -> void:
	if phase == EvacPhase.EVACUATED or phase == EvacPhase.IMPLODING:
		return
	var total_loot: int = cargo_value()
	var count: int = cargo.size()
	clear_cargo()
	gate_progress = 1.0
	gate_imploding = 1.0
	_set_phase(EvacPhase.EVACUATED)
	var cores_gained: int = 0
	var grand_total: int = total_loot
	if count > 0:
		grand_total = total_loot + EVAC_BONUS_ST
		add_secured_credits(float(grand_total), true)
		cores_gained = maxi(1, grand_total / CORE_DIVISOR)
		add_cores(cores_gained)
	var summary: Dictionary = {"count": count, "grand_total": grand_total,
		"cores_gained": cores_gained, "warp_delta": SLINGSHOT_WARP_DELTA,
		"cargo_lost": false}
	evacuation_completed.emit(summary)

func abort_evacuation() -> void:
	gate_progress = 0.0
	gate_imploding = 0.0
	_set_phase(EvacPhase.SEARCHING)

# Deep space supply station: full refuel is the caller's ledger, but the cargo
#交割 and the +80 ST docking bonus are handled here.
func dock_at_supply_station() -> Dictionary:
	if _station_docked:
		return {"count": 0, "total_value": 0, "core_awarded": 0, "hold_mult": 1.0,
			"dock_bonus": 0, "refuel": false, "already_docked": true}
	_station_docked = true
	var dock_bonus: int = add_secured_credits(float(SUPPLY_STATION_DOCK_ST), true)
	var extraction: Dictionary = extract_all_cargo("深空补给站", SUPPLY_STATION_MULT)
	extraction["dock_bonus"] = dock_bonus
	extraction["refuel"] = true
	extraction["already_docked"] = false
	_set_phase(EvacPhase.STATION_DOCKED)
	supply_station_docked.emit(extraction)
	return extraction

func release_station() -> void:
	_station_docked = false
	if phase == EvacPhase.STATION_DOCKED:
		_set_phase(EvacPhase.SEARCHING)

func is_station_docked() -> bool:
	return _station_docked

# ------------------------------------------------------------------------------
# 7. Headless self-test helper (tests/test_gameplay_headless.gd calls this)
# ------------------------------------------------------------------------------

func debug_selftest() -> Array[String]:
	var issues: Array[String] = []
	if absf(HOLD_MULT_PER_ITEM - 0.18) > 0.0001 or absf(HOLD_MULT_CAP - 1.5) > 0.0001:
		issues.append("hold multiplier must be 0.18 per item capped at 1.5")
	if EVAC_BONUS_ST != 600 or CORE_DIVISOR != 1900:
		issues.append("evac bonus / core divisor drift (600 / 1900)")
	if GATE_CHARGE_RADIUS != 2400.0 or GATE_PROGRESS_RATE != 0.65:
		issues.append("gate radius / charge rate drift (2400 / 0.65)")
	if absf(SUPPLY_STATION_MULT - 1.15) > 0.0001:
		issues.append("supply station extraction multiplier must be 1.15")
	if ambush_for_tier("legendary", 1.0) != 2:
		issues.append("legendary loot must always draw 2 interceptors")
	if ambush_for_tier("common", 0.9) != 0:
		issues.append("common loot above the 40% roll must not draw a patrol")
	add_cargo({"id": "selftest_core", "name": "测试货舱", "value": 400, "tier": "rare"})
	add_cargo({"id": "selftest_core2", "name": "测试货舱2", "value": 200, "tier": "rare"})
	var payout: Dictionary = extract_all_cargo("selftest", 1.0)
	if int(payout["count"]) != 2:
		issues.append("extract_all_cargo() must report the shipped item count")
	if absf(float(payout["hold_mult"]) - 1.36) > 0.0001:
		issues.append("two-item hold multiplier must be 1.36 (1 + 2 * 0.18)")
	if cargo_count() != 0:
		issues.append("extract_all_cargo() must empty the bay")
	spawn_evac_gate(Vector3(0.0, 0.0, 100.0))
	tick(3.0, Vector3.ZERO)
	if phase != EvacPhase.CHARGING:
		issues.append("a gate inside the radius must switch SEARCHING -> CHARGING")
	if gate_progress <= 0.0:
		issues.append("charging inside the gate radius must accumulate progress")
	return issues
