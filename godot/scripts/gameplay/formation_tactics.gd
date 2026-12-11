class_name FormationTactics
extends RefCounted

# ==============================================================================
# STARFIELD // FLEET FORMATION TACTICS ENGINE (GODOT 4.3)
# 5 formations: slot geometry (ported verbatim) + the real tactical modifiers
# Ported from starfield.html Build 214 (FleetFormations, line 12424).
#
# Slot geometry and tactical numbers are two halves of the same system:
#   * slot_position() reproduces the exact per-ship offsets of the web build
#     (DELTA V / ECHELON / ORBITAL RING / TANDEM NEEDLE / PHOENIX WING);
#   * the modifier accessors carry the shipped balance values:
#       DELTA V        fuel burn   -12%   -> x0.88
#       ECHELON        sonar+tr.   +25%   -> x1.25
#       ORBITAL RING   damage taken -35%  -> x0.65
#       TANDEM NEEDLE  gate window +20%   -> x1.20
#       PHOENIX WING   sling + stardust +18% -> x1.18
# Every consumer reads the multiplier, never a hard-coded 0.88/1.25/... .
# ==============================================================================

signal formation_changed(index: int, display_name: String)

enum Formation { DELTA_V = 0, ECHELON = 1, ORBITAL_RING = 2, TANDEM_NEEDLE = 3, PHOENIX_WING = 4 }

const COUNT: int = 5
const LEAD_INDEX: int = 0

const DELTA_V_FUEL_BURN_SAVING: float = 0.12
const ECHELON_AUX_BOOST: float = 0.25
const ORBITAL_RING_DAMAGE_REDUCTION: float = 0.35
const TANDEM_NEEDLE_GATE_TOLERANCE: float = 0.20
const PHOENIX_WING_SLING_STARDUST: float = 0.18

const NAMES = [
	"楔形突防 (DELTA V)",
	"梯次雁行 (ECHELON)",
	"双环护航 (ORBITAL RING)",
	"长蛇针列 (TANDEM NEEDLE)",
	"银翼天鹏 (PHOENIX WING)",
]

const IDS = ["delta_v", "echelon", "orbital_ring", "tandem_needle", "phoenix_wing"]

const TACTICAL = [
	"突防 · 油耗 -12%",
	"侦察 · 声呐+牵引 +25%",
	"护航 · 减伤 +35%",
	"针列 · 共振门宽容 +20%",
	"奇袭 · 弹弓与星尘 +18%",
]

# Delta-V wing constants (kept as named values so the slot math stays readable).
const DELTA_ROW_SPACING: float = 36.0
const DELTA_COLUMN_SPACING: float = 12.0
const DELTA_DEPTH_SPACING: float = 44.0

var current: int = Formation.DELTA_V

func _init(start_index: int = Formation.DELTA_V) -> void:
	set_formation(start_index)

# ------------------------------------------------------------------------------
# 1. Selection
# ------------------------------------------------------------------------------

func cycle() -> int:
	return set_formation((current + 1) % COUNT)

func set_formation(index: int) -> int:
	var clamped: int = clampi(index, 0, COUNT - 1)
	var changed: bool = clamped != current
	current = clamped
	formation_changed.emit(current, display_name())
	return current

func display_name() -> String:
	return String(NAMES[current])

func formation_id() -> String:
	return String(IDS[current])

func tactical_summary() -> String:
	return String(TACTICAL[current])

# ------------------------------------------------------------------------------
# 2. Tactical multipliers (single source of truth for the shipped numbers)
# ------------------------------------------------------------------------------

func fuel_burn_multiplier() -> float:
	if current == Formation.DELTA_V:
		return 1.0 - DELTA_V_FUEL_BURN_SAVING
	return 1.0

func sonar_range_multiplier() -> float:
	if current == Formation.ECHELON:
		return 1.0 + ECHELON_AUX_BOOST
	return 1.0

func tractor_rate_multiplier() -> float:
	if current == Formation.ECHELON:
		return 1.0 + ECHELON_AUX_BOOST
	return 1.0

func damage_taken_multiplier() -> float:
	if current == Formation.ORBITAL_RING:
		return 1.0 - ORBITAL_RING_DAMAGE_REDUCTION
	return 1.0

func gate_tolerance_multiplier() -> float:
	if current == Formation.TANDEM_NEEDLE:
		return 1.0 + TANDEM_NEEDLE_GATE_TOLERANCE
	return 1.0

func sling_boost_multiplier() -> float:
	if current == Formation.PHOENIX_WING:
		return 1.0 + PHOENIX_WING_SLING_STARDUST
	return 1.0

func stardust_multiplier() -> float:
	if current == Formation.PHOENIX_WING:
		return 1.0 + PHOENIX_WING_SLING_STARDUST
	return 1.0

static func multipliers_for(index: int) -> Dictionary:
	var clamped: int = clampi(index, 0, COUNT - 1)
	return {
		"fuel_burn": (1.0 - DELTA_V_FUEL_BURN_SAVING) if clamped == Formation.DELTA_V else 1.0,
		"sonar_range": (1.0 + ECHELON_AUX_BOOST) if clamped == Formation.ECHELON else 1.0,
		"tractor_rate": (1.0 + ECHELON_AUX_BOOST) if clamped == Formation.ECHELON else 1.0,
		"damage_taken": (1.0 - ORBITAL_RING_DAMAGE_REDUCTION) if clamped == Formation.ORBITAL_RING else 1.0,
		"gate_tolerance": (1.0 + TANDEM_NEEDLE_GATE_TOLERANCE) if clamped == Formation.TANDEM_NEEDLE else 1.0,
		"sling_boost": (1.0 + PHOENIX_WING_SLING_STARDUST) if clamped == Formation.PHOENIX_WING else 1.0,
		"stardust": (1.0 + PHOENIX_WING_SLING_STARDUST) if clamped == Formation.PHOENIX_WING else 1.0,
	}

func multipliers() -> Dictionary:
	return multipliers_for(current)

# ------------------------------------------------------------------------------
# 3. Consumer helpers (the numbers actually land on the gameplay systems)
# ------------------------------------------------------------------------------

func burn_for(base_burn_per_second: float, delta: float) -> float:
	return base_burn_per_second * fuel_burn_multiplier() * delta

func mitigate_incoming(raw_damage: float) -> float:
	return raw_damage * damage_taken_multiplier()

func gate_window(seconds: float) -> float:
	return seconds * gate_tolerance_multiplier()

# The web build does warp = min(3.8, warp + 2.0 * (1 + slingTraitBonus)); the
# formation multiplies the same delta, so a Phoenix-wing surge is +18% longer.
func sling_warp_delta(base_delta: float) -> float:
	return base_delta * sling_boost_multiplier()

func sling_stardust(base_stardust: float) -> int:
	return int(round(base_stardust * stardust_multiplier()))

# ------------------------------------------------------------------------------
# 4. Slot geometry (verbatim port of FleetFormations.getSlot)
# ------------------------------------------------------------------------------

func slot_position(ship_index: int, lead: Vector3, time: float, phase: float) -> Vector3:
	var k: int = ship_index - 1 if ship_index > LEAD_INDEX else ship_index
	if current == Formation.ECHELON or current == Formation.PHOENIX_WING:
		var span: float = float(k - 6) if k < 6 else float(k - 5)
		if current == Formation.ECHELON:
			return Vector3(
				lead.x + span * 48.0 + sin(time * 0.6 + phase) * 10.0,
				lead.y + sin(float(k) * 0.5 + time) * 16.0,
				lead.z - absf(span) * 22.0 + cos(time * 0.5 + phase) * 8.0)
		var curve: float = absf(span) * 0.12
		return Vector3(
			lead.x + span * 56.0,
			lead.y + sin(time * 1.6 + absf(span) * 0.4) * 24.0 - curve * 18.0,
			lead.z - curve * 32.0 + cos(time * 1.2 + phase) * 10.0)
	if current == Formation.DELTA_V:
		var side: float = -1.0 if k % 2 == 0 else 1.0
		var row: float = float(k / 2) + 1.0
		return Vector3(
			lead.x + side * (row * DELTA_ROW_SPACING + sin(time * 0.5 + phase) * 8.0),
			lead.y + (float(k % 3) - 1.0) * DELTA_COLUMN_SPACING + sin(time * 0.7 + phase) * 6.0,
			lead.z - row * DELTA_DEPTH_SPACING + cos(time * 0.4 + phase) * 10.0)
	if current == Formation.ORBITAL_RING:
		var is_outer: bool = k >= 7
		var angle: float = 0.0
		var radius: float = 0.0
		var y_offset: float = 0.0
		var z_base: float = 0.0
		if is_outer:
			angle = (float(k - 7) / 6.0) * TAU + time * 0.18
			radius = 240.0
			y_offset = 16.0
			z_base = -105.0
		else:
			angle = (float(k) / 7.0) * TAU + time * 0.24
			radius = 160.0
			y_offset = -12.0
			z_base = -35.0
		return Vector3(
			lead.x + cos(angle) * radius,
			lead.y + sin(angle) * (radius * 0.45) + y_offset,
			lead.z + z_base + sin(angle * 2.0) * 12.0)
	# TANDEM NEEDLE: single aerodynamic column, 60 units of separation per ship.
	return Vector3(
		lead.x + sin(time * 1.2 + float(k) * 0.3) * 8.0,
		lead.y + cos(time * 0.9 + float(k) * 0.3) * 6.0,
		lead.z - float(k + 1) * 60.0)

func slot_offset(ship_index: int, time: float, phase: float) -> Vector3:
	return slot_position(ship_index, Vector3.ZERO, time, phase)

# ------------------------------------------------------------------------------
# 5. Headless self-test helper (tests/test_gameplay_headless.gd calls this)
# ------------------------------------------------------------------------------

func debug_selftest() -> Array[String]:
	var issues: Array[String] = []
	if NAMES.size() != COUNT or IDS.size() != COUNT or TACTICAL.size() != COUNT:
		issues.append("formation tables must hold exactly 5 entries each")
	if absf(fuel_burn_multiplier() - 0.88) > 0.0001:
		issues.append("DELTA V must cut fuel burn by 12 percent (x0.88)")
	set_formation(Formation.ECHELON)
	if absf(sonar_range_multiplier() - 1.25) > 0.0001 or absf(tractor_rate_multiplier() - 1.25) > 0.0001:
		issues.append("ECHELON must give sonar and tractor +25 percent (x1.25)")
	set_formation(Formation.ORBITAL_RING)
	if absf(mitigate_incoming(1.0) - 0.65) > 0.0001:
		issues.append("ORBITAL RING must reduce incoming damage by 35 percent (x0.65)")
	set_formation(Formation.TANDEM_NEEDLE)
	if absf(gate_window(1.0) - 1.20) > 0.0001:
		issues.append("TANDEM NEEDLE must widen the gate window by 20 percent (x1.20)")
	if absf(slot_offset(3, 0.0, 0.0).z + 2.0 * 60.0) > 0.0001:
		issues.append("TANDEM NEEDLE ships must trail the lead by 60 units per rank")
	set_formation(Formation.PHOENIX_WING)
	if absf(sling_boost_multiplier() - 1.18) > 0.0001 or absf(stardust_multiplier() - 1.18) > 0.0001:
		issues.append("PHOENIX WING must boost sling and stardust by 18 percent (x1.18)")
	cycle()
	if current != Formation.DELTA_V:
		issues.append("cycle() from the last formation must wrap to DELTA V")
	return issues
