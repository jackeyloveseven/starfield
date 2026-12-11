# M3 — Pure gameplay kernel (next/src/gameplay)

Zero-rendering, zero-DOM, headless-testable logic layer for Starfield Wave 6.
Nothing here imports three.js, touches the canvas, reads `window` or calls
`Date.now`/`Math.random`: every value comes from a seed, so a run replays exactly.

## Files

| file | lines | role |
|---|---:|---|
| `rng.ts` | 191 | hand-written SplitMix64 + FNV-1a 32/64, UTF-8 codec, per-system seed derivation, weighted pick |
| `chunks.ts` | 347 | procedural universe chunks: deterministic seeds, validated layouts, LRU with a hard `chunks.size` bound |
| `cards.ts` | 346 | 6 card categories, weighted rarity, affix data, bond/synergy tiers, deck summary multipliers |
| `formations.ts` | 279 | the 5 formation tactics + analytic (frame-rate independent) flight integrator + closed-form slot poses |
| `extraction.ts` | 349 | search/fight/extract cargo-risk state machine: 5 s prompt with a safe default, hard mission cap, event log |
| `focus.ts` | 298 | pomodoro focus engine: 15/30/60 min, rarity ladder, pity timer, history cap, rewards |
| `save-repairs.ts` | 338 | field-level repair rules for 14 save records / 12 dirty families |
| `save-schema.ts` | 128 | versioned schema table, family classification, migration gate |
| `save.ts` | 286 | CRC32 (IEEE) + Base64 by hand, envelope export/import, `validateAll` heal report |
| `../tests/harness.ts` | 132 | dependency-free assert harness (assert / close / deep equal / throws + suite runner) |
| `../tests/suites/*.ts` | 149 / 229 / 230 / 229 / 284 | rng, physics, economy, saves, machines suites |
| `../tests/gameplay.test.ts` | 118 | headless entry, English-only stdout, `--self-test` mutants first |

Every source file is <= 350 lines (the table above is the proof; re-check with
`Get-ChildItem *.ts | % { (gc $_).Count }`).

## Build and run (node 22, local typescript already installed in `next/node_modules`)

```powershell
cd next/src/gameplay
node ../../node_modules/typescript/bin/tsc -p tsconfig.json          # type-check + emit
node ../../node_modules/typescript/bin/tsc -p tsconfig.json --noEmit # type-check only
node dist/tests/gameplay.test.js             # suites only
node dist/tests/gameplay.test.js --self-test # mutants must be caught first, then suites
```

The emitted `dist/` is plain ESM JavaScript, so the kernel also runs with the
TypeScript compiler uninstalled (`node dist/tests/gameplay.test.js`). No npm
install, no test framework, no network.

Note: `next/tsconfig.json` and `next/package.json` belong to the M1 engine agent.
This module keeps its own config at `next/src/gameplay/tsconfig.json` with its own
`package.json` (`type: module`) + `.gitignore` so builds never collide.

## Design numbers (all asserted in tests)

Formations (`tacticModifiers`):

| id | effect | number |
|---|---|---|
| `delta` | fuel burn -12% | `fuelBurnMul 0.88` |
| `echelon` | sonar + tractor radius +25% | `sonarRangeMul 1.25`, `tractorRadiusMul 1.25` |
| `ring` | shield damage -35% | `shieldDamageTakenMul 0.65` |
| `needle` | resonance gate tolerance +20% | `gateToleranceMul 1.20` |
| `phoenix` | slingshot boost + stardust +18% | `slingshotBoostMul 1.18`, `stardustMul 1.18` |

Extraction: `DECISION_TIMEOUT_SEC 5` -> safe default banks the cargo and is
terminal; `EXTRACT_DURATION_SEC 2`; `MISSION_HARD_CAP_SEC 90`; cargo capacity 8;
heat limit 100; any dt is split into <= 0.25 s slices.

Focus (from `DESIGN-focus-loop.md`): 15/30/60 min tables, `common..myth` ladder,
pity threshold 120 focused minutes (= 8 x 15 min without an epic+), history cap 50.

Saves: 12 dirty families =
`nan-default, infinity-clamp, range-clamp, fraction-floor, float-round,
numeric-string, enum-default, bool-coerce, object-rebuild, array-rebuild,
item-drop, list-cap`. A missing key is reported, never fabricated; unparseable
JSON is a failure, never a silent reset; `importCode` checks CRC32 before repair.

## Skill compliance

### .agents/skills/procedural-gen/SKILL.md

1. **Own the randomness (Pattern 1)** — one `SplitMix64` instance per system, child
   seeds from `deriveSeed(base, 'chunk'|'card'|'hatch'|'mission', ...)`; no global
   RNG, no `Math.random`, no per-frame draws (every extraction roll happens in the
   constructor or at a discrete decision).
2. **A PRNG whose sequence you own (Pattern 2)** — SplitMix64 re-implemented with
   bigint; the first three outputs for seed 0 are pinned in `rng.suite.ts`
   (`rng.splitmix64-pinned-vector`), plus pinned FNV-1a vectors.
3. **Generate into plain data (Core step 3)** — `ChunkData`, `Card`, `HatchRecord`,
   `ExtractionSnapshot`, `HealReport` are plain JSON-safe structures, no engine types.
4. **Validate every result (Core step 4)** — chunk lanes are flood-filled
   (`reachableNodeCount`), a disconnected or hazard-heavy layout is regenerated from
   a derived seed with `MAX_GENERATE_ATTEMPTS = 8`, spawn hazard is bounded.
5. **Tune with the seed fixed, sweep many seeds (Core step 5/6)** — 300-chunk sweep
   in `machines.chunk-generation-seed-sweep` (300/300 distinct, connected,
   `maxAttempts <= 8`), 2000-mission + 2000-hatch + 2000-card sweeps in the economy
   suite, numbers printed in the test output.
6. **Run it again in a new process** — the chunk digest
   (`7a34a5159c241e71`) is identical across separate `node` processes.
7. **Weighted drop table (Pattern 3)** — `weightedPick` with rejection-free
   `[0, total)` roll and a total-edge fallback; single-category tables are asserted
   to sum to 100 (`economy.focus-duration-tables-match-design`).

### .agents/skills/game-feel/SKILL.md

1. **"It never changes the simulation"** — the gameplay layer is the simulation and
   is proven frame-rate invariant: `physics.integrator-frame-rate-invariant`
   (analytic drag+thrust, deviation < 1e-9 between 254 Hz and 10 Hz),
   `physics.extraction-frame-rate-independent`, `physics.focus-frame-rate-independent`,
   `physics.chunk-stream-frame-rate-independent`. A juice layer that scales time for
   hit-stop cannot move a ship, finish a voyage early or skip a chunk.
2. **Discrete event hooks, never poll (Workflow step 1)** — `ExtractionRun` emits a
   time-stamped event log (`loot:`, `decision-offered`, `player-extract`,
   `press-ok`/`press-failed`, `timeout-banks-cargo`, `raid-interdiction`,
   `heat-overload`) so the feedback layer attaches to events instead of polling state.
3. **Unscaled clock for the juice layer** — `snapshot().elapsed` is mission time,
   independent of render time, so shake/hit-stop decay can use real time exactly as
   the skill requires without desyncing the sim.
4. **Accessibility-safe clarity** — the `safeDefault` flag and the 5 s countdown are
   explicit state, so a HUD can render "you are out of time -> cargo banked" instead of
   a silent loss; the draw is never hidden behind an uncancellable animation.
5. **Out of scope (renderer owns it)** — trauma shake, hit-stop, squash/stretch,
   flash and number pops are rendering concerns and are deliberately absent here; this
   module only supplies the deterministic numbers and events they read.

## Verification evidence

```
SELFTEST summary: 13/13 mutants caught
rng 9/9 | physics 10/10 | economy 7/7 | saves 8/8 | machines 12/12
TOTAL: 46 passed, 0 failed, cases=46, selftest=13 checks
RESULT: PASS   (exit code 0)
```

Sanity: `starfield.html`, `src/`, `libs/`, `.github/` and existing `tools/` files were
read only, never written. `next/tsconfig.json` / `next/package.json` are the M1
engine agent's; this module will not touch them again.
