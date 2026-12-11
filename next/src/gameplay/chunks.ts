/**
 * Procedural universe chunk scheduler (pure logic, no rendering).
 *
 * procedural-gen core workflow:
 *  1. own the randomness  -> every chunk seed is derived from the universe seed
 *     plus its integer cell, so chunk (cx,cy) is identical on every runtime;
 *  2. generate plain data  -> ChunkData (nodes + lanes + hazard), no engine types;
 *  3. validate every result -> jump-lane connectivity is flood-filled and a chunk
 *     that fails (or spawns in a hazard band) is regenerated from a derived seed,
 *     with a hard attempt cap so generation can never spin forever;
 *  4. bound memory          -> LRU eviction keeps chunks.size <= capacity.
 */

import { deriveSeed, fnv1a32, hex32, SplitMix64, weightedPick } from './rng.js';

export const CHUNK_SIZE = 4096;
export const DEFAULT_CAPACITY = 24;
export const DEFAULT_VIEW_RADIUS = 1;
export const MAX_GENERATE_ATTEMPTS = 8;
export const MAX_SAFE_HAZARD = 0.75;
export const MAX_STREAM_STEPS = 4096;

export type NodeKind = 'beacon' | 'ruin' | 'landmark' | 'gate';

export interface ChunkNode {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly kind: NodeKind;
}

export interface ChunkLane {
  readonly a: number;
  readonly b: number;
}

export interface ChunkData {
  readonly key: string;
  readonly cx: number;
  readonly cy: number;
  readonly attempts: number;
  readonly hazard: number;
  readonly anomaly: number;
  readonly nodes: readonly ChunkNode[];
  readonly lanes: readonly ChunkLane[];
}

const NODE_KINDS: readonly { item: NodeKind; weight: number }[] = [
  { item: 'ruin', weight: 45 },
  { item: 'beacon', weight: 30 },
  { item: 'landmark', weight: 18 },
  { item: 'gate', weight: 7 },
];

export function chunkCoord(worldValue: number): number {
  if (!Number.isFinite(worldValue)) throw new Error('chunkCoord: world coordinate must be finite');
  return Math.floor(worldValue / CHUNK_SIZE);
}

export function chunkKey(cx: number, cy: number): string {
  return cx + ':' + cy;
}

export function parseChunkKey(key: string): { cx: number; cy: number } {
  const parts = key.split(':');
  const cx = Number(parts[0]);
  const cy = Number(parts[1]);
  if (parts.length !== 2 || !Number.isInteger(cx) || !Number.isInteger(cy)) throw new Error('parseChunkKey: not a chunk key: ' + key);
  return { cx, cy };
}

/** Deterministic 32-bit fingerprint of one chunk cell under one universe seed. */
export function chunkFingerprint(baseSeed: bigint, cx: number, cy: number): number {
  return fnv1a32('chunk:' + baseSeed.toString(16) + ':' + cx + ':' + cy);
}

export function chunkFingerprintHex(baseSeed: bigint, cx: number, cy: number): string { return hex32(chunkFingerprint(baseSeed, cx, cy)); }

/** Count nodes reachable from `start` across the lane graph (flood fill). */
export function reachableNodeCount(nodeCount: number, lanes: readonly ChunkLane[], start: number = 0): number {
  const adjacency: number[][] = [];
  for (let i = 0; i < nodeCount; i++) adjacency.push([]);
  for (let i = 0; i < lanes.length; i++) {
    const lane = lanes[i]!;
    if (lane.a < 0 || lane.a >= nodeCount || lane.b < 0 || lane.b >= nodeCount) continue;
    adjacency[lane.a]!.push(lane.b);
    adjacency[lane.b]!.push(lane.a);
  }
  const seen = new Array<boolean>(nodeCount).fill(false);
  const queue: number[] = [start];
  seen[start] = true;
  let count = 1;
  while (queue.length > 0) {
    const cur = queue.shift() as number;
    const neighbours = adjacency[cur]!;
    for (let i = 0; i < neighbours.length; i++) {
      const next = neighbours[i]!;
      if (!seen[next]) {
        seen[next] = true;
        count++;
        queue.push(next);
      }
    }
  }
  return count;
}
/** Deterministic node cells on a 5x5 lattice, Fisher-Yates shuffled by the chunk RNG. */
function sampleCells(rng: SplitMix64, cells: number, take: number): number[] {
  const pool: number[] = [];
  for (let i = 0; i < cells; i++) pool.push(i);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }
  return pool.slice(0, take);
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Generate one chunk from the universe seed. Identical (seed, cx, cy) always
 * returns a deeply identical ChunkData: the attempt counter is part of the
 * derived seed, so retries are deterministic too.
 */
export function generateChunk(baseSeed: bigint, cx: number, cy: number): ChunkData {
  for (let attempt = 0; attempt < MAX_GENERATE_ATTEMPTS; attempt++) {
    const rng = new SplitMix64(deriveSeed(baseSeed, 'chunk', 'layout', cx, cy, attempt));
    const hazard = round3(rng.float());
    const anomaly = round3(rng.float());
    // Spawn safety: a chunk whose entry cell sits in a dense hazard band is
    // re-rolled with a derived seed instead of being handed to the player.
    if (hazard > MAX_SAFE_HAZARD) continue;

    const nodeCount = 2 + rng.below(5);
    const cells = sampleCells(rng, 25, nodeCount);
    const cellSpan = CHUNK_SIZE / 5;
    const nodes: ChunkNode[] = cells.map((cell, id) => {
      const col = cell % 5;
      const row = Math.floor(cell / 5);
      const jitterX = round3((rng.float() - 0.5) * cellSpan * 0.4);
      const jitterY = round3((rng.float() - 0.5) * cellSpan * 0.4);
      return {
        id,
        x: cx * CHUNK_SIZE + col * cellSpan + cellSpan / 2 + jitterX,
        y: cy * CHUNK_SIZE + row * cellSpan + cellSpan / 2 + jitterY,
        kind: weightedPick(rng, NODE_KINDS),
      };
    });

    // Spanning tree guarantees connectivity; extra lanes add route choice.
    const lanes: ChunkLane[] = [];
    for (let i = 1; i < nodes.length; i++) lanes.push({ a: i, b: rng.below(i) });
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 2; j < nodes.length; j++) {
        if (rng.below(100) < 30) lanes.push({ a: i, b: j });
      }
    }

    if (reachableNodeCount(nodes.length, lanes, 0) !== nodes.length) continue;
    return { key: chunkKey(cx, cy), cx, cy, attempts: attempt + 1, hazard, anomaly, nodes, lanes };
  }
  throw new Error('generateChunk(' + cx + ',' + cy + '): no valid layout within ' + MAX_GENERATE_ATTEMPTS + ' attempts');
}
export interface ChunkStats {
  readonly size: number;
  readonly capacity: number;
  readonly generates: number;
  readonly evictions: number;
  readonly hits: number;
  readonly misses: number;
}

export interface StreamResult {
  readonly visited: readonly string[];
  readonly loaded: readonly string[];
  readonly capped: boolean;
}

export interface ChunkSchedulerOptions {
  seed: bigint | number | string;
  capacity?: number;
  viewRadius?: number;
}

function seedToBigInt(seed: bigint | number | string): bigint {
  if (typeof seed === 'bigint') return seed;
  if (typeof seed === 'number') {
    if (!Number.isFinite(seed)) throw new Error('ChunkScheduler: numeric seed must be finite');
    return BigInt(Math.trunc(seed));
  }
  return BigInt(fnv1a32('seed:' + seed));
}

/**
 * LRU chunk cache. Streaming decisions read absolute world positions only, and
 * long gaps are split into <= CHUNK_SIZE/2 sub-steps, so a frame-rate change
 * cannot skip a chunk cell.
 */
export class ChunkScheduler {
  readonly baseSeed: bigint;
  readonly capacity: number;
  readonly viewRadius: number;

  private readonly entries = new Map<string, { data: ChunkData; touched: number }>();
  private clock = 0;
  private generates = 0;
  private evictions = 0;
  private hits = 0;
  private misses = 0;

  constructor(options: ChunkSchedulerOptions) {
    const capacity = Math.floor(options.capacity ?? DEFAULT_CAPACITY);
    const viewRadius = Math.floor(options.viewRadius ?? DEFAULT_VIEW_RADIUS);
    if (capacity < 1) throw new Error('ChunkScheduler: capacity must be >= 1');
    if (viewRadius < 0) throw new Error('ChunkScheduler: viewRadius must be >= 0');
    this.baseSeed = seedToBigInt(options.seed);
    this.capacity = capacity;
    this.viewRadius = viewRadius;
  }

  get size(): number {
    return this.entries.size;
  }

  has(cx: number, cy: number): boolean {
    return this.entries.has(chunkKey(cx, cy));
  }

  /** Read without refreshing recency (used by metrics/tests). */
  peek(cx: number, cy: number): ChunkData | undefined {
    return this.entries.get(chunkKey(cx, cy))?.data;
  }

  /** Keys ordered least- to most-recently touched. */
  keysOldestFirst(): string[] {
    return Array.from(this.entries.entries())
      .sort((a, b) => a[1].touched - b[1].touched || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map((entry) => entry[0]);
  }

  touch(cx: number, cy: number): ChunkData | undefined {
    const key = chunkKey(cx, cy);
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    this.hits++;
    entry.touched = ++this.clock;
    return entry.data;
  }

  load(cx: number, cy: number): ChunkData {
    const key = chunkKey(cx, cy);
    const existing = this.entries.get(key);
    if (existing) {
      this.hits++;
      existing.touched = ++this.clock;
      return existing.data;
    }
    this.misses++;
    const data = generateChunk(this.baseSeed, cx, cy);
    this.generates++;
    this.entries.set(key, { data, touched: ++this.clock });
    this.evictOverCapacity();
    return data;
  }

  get(cx: number, cy: number): ChunkData {
    return this.touch(cx, cy) ?? this.load(cx, cy);
  }

  stats(): ChunkStats {
    return {
      size: this.entries.size,
      capacity: this.capacity,
      generates: this.generates,
      evictions: this.evictions,
      hits: this.hits,
      misses: this.misses,
    };
  }

  /**
   * Stream the chunks crossed by a movement from (prevX,prevY) to (nextX,nextY).
   * The path is sampled at <= CHUNK_SIZE/2 spacing and each sample loads the
   * (2*viewRadius+1)^2 neighbourhood, so a huge dt (fast travel) still crosses
   * every cell a fine dt would have crossed.
   */
  stream(prevX: number, prevY: number, nextX: number, nextY: number): StreamResult {
    if (![prevX, prevY, nextX, nextY].every((v) => Number.isFinite(v))) {
      throw new Error('ChunkScheduler.stream: coordinates must be finite');
    }
    const dx = nextX - prevX;
    const dy = nextY - prevY;
    const distance = Math.hypot(dx, dy);
    const maxStep = CHUNK_SIZE / 2;
    const needed = Math.max(1, Math.ceil(distance / maxStep));
    const capped = needed > MAX_STREAM_STEPS;
    const steps = Math.min(needed, MAX_STREAM_STEPS);

    const visited = new Set<string>();
    const loaded: string[] = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = s === steps ? nextX : prevX + dx * t;
      const py = s === steps ? nextY : prevY + dy * t;
      const ccx = chunkCoord(px);
      const ccy = chunkCoord(py);
      for (let oy = -this.viewRadius; oy <= this.viewRadius; oy++) {
        for (let ox = -this.viewRadius; ox <= this.viewRadius; ox++) {
          const cx = ccx + ox;
          const cy = ccy + oy;
          const key = chunkKey(cx, cy);
          if (visited.has(key)) {
            this.touch(cx, cy);
            continue;
          }
          visited.add(key);
          const existed = this.has(cx, cy);
          this.load(cx, cy);
          if (!existed) loaded.push(key);
        }
      }
    }
    return { visited: Array.from(visited).sort(), loaded, capped };
  }

  private evictOverCapacity(): void {
    while (this.entries.size > this.capacity) {
      const oldest = this.keysOldestFirst()[0];
      if (oldest === undefined) break;
      this.entries.delete(oldest);
      this.evictions++;
    }
  }
}

/** Full deterministic digest of a chunk (used by the seed sweep test). */
export function chunkDigest(data: ChunkData): string {
  const payload = [data.key, data.attempts, data.hazard, data.anomaly, data.nodes, data.lanes];
  return fnv1a32(JSON.stringify(payload)).toString(16);
}
