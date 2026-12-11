// Zero-GC object pools. Everything is allocated once in the constructor; acquire/release only
// move preallocated slots and preallocated numbers, so the hot path allocates nothing and the
// capacity never grows at runtime (performance-optimization: pool instead of allocate/free).
//
// Overflow policy is deliberately fail-fast: acquire() throws PoolExhaustedError and increments
// the overflow counter. A silent "just allocate one more" fallback is how pools decay back into
// garbage generators, so the engine makes overflow visible instead.

export interface PoolStats {
  name: string;
  capacity: number;
  inUse: number;
  peakInUse: number;
  acquires: number;
  releases: number;
  overflows: number;
  doubleReleases: number;
}

export class PoolExhaustedError extends Error {
  constructor(name: string, capacity: number) {
    super('pool "' + name + '" exhausted at fixed capacity ' + capacity + ' (no runtime growth)');
    this.name = 'PoolExhaustedError';
  }
}

export class PoolOwnershipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PoolOwnershipError';
  }
}

interface Slot<T> {
  readonly obj: T;
  inUse: boolean;
}

export class Pool<T extends object> {
  readonly name: string;
  readonly capacity: number;
  private readonly slots: Slot<T>[] = [];
  private readonly freeStack: number[];
  private readonly indexOf = new WeakMap<T, number>();
  private readonly reset: (obj: T) => void;
  private freeTop = 0;
  private inUse = 0;
  private peakInUse = 0;
  private acquires = 0;
  private releases = 0;
  private overflows = 0;
  private doubleReleases = 0;

  constructor(name: string, capacity: number, factory: () => T, reset: (obj: T) => void) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError('pool capacity must be a positive integer, got ' + capacity);
    }
    this.name = name;
    this.capacity = capacity;
    this.reset = reset;
    this.freeStack = new Array<number>(capacity);
    for (let i = 0; i < capacity; i += 1) {
      const obj = factory();
      this.slots.push({ obj, inUse: false });
      this.indexOf.set(obj, i);
      this.freeStack[i] = capacity - 1 - i;
    }
    this.freeTop = capacity;
  }

  /** Take an object. Throws PoolExhaustedError instead of allocating beyond capacity. */
  acquire(): T {
    if (this.freeTop <= 0) {
      this.overflows += 1;
      throw new PoolExhaustedError(this.name, this.capacity);
    }
    this.freeTop -= 1;
    const slot = this.slots[this.freeStack[this.freeTop]];
    slot.inUse = true;
    this.acquires += 1;
    this.inUse += 1;
    if (this.inUse > this.peakInUse) this.peakInUse = this.inUse;
    return slot.obj;
  }

  /** Non-throwing variant for optional work. */
  tryAcquire(): T | null {
    if (this.freeTop <= 0) {
      this.overflows += 1;
      return null;
    }
    return this.acquire();
  }

  /** Return an object. Throws on foreign objects and double releases (both are bugs). */
  release(obj: T): void {
    const index = this.indexOf.get(obj);
    if (index === undefined) {
      throw new PoolOwnershipError('release of an object that does not belong to pool "' + this.name + '"');
    }
    const slot = this.slots[index];
    if (!slot.inUse) {
      this.doubleReleases += 1;
      throw new PoolOwnershipError('double release into pool "' + this.name + '"');
    }
    this.reset(slot.obj);
    slot.inUse = false;
    this.freeStack[this.freeTop] = index;
    this.freeTop += 1;
    this.releases += 1;
    this.inUse -= 1;
  }

  /** Write current counters into out (reusable; zero allocation for periodic HUD stats). */
  readStats(out: PoolStats): PoolStats {
    out.name = this.name;
    out.capacity = this.capacity;
    out.inUse = this.inUse;
    out.peakInUse = this.peakInUse;
    out.acquires = this.acquires;
    out.releases = this.releases;
    out.overflows = this.overflows;
    out.doubleReleases = this.doubleReleases;
    return out;
  }

  /** Allocating snapshot for tests and debug output only; never call this per frame. */
  stats(): PoolStats {
    return this.readStats({
      name: '',
      capacity: 0,
      inUse: 0,
      peakInUse: 0,
      acquires: 0,
      releases: 0,
      overflows: 0,
      doubleReleases: 0,
    });
  }
}

/** Fixed-size acquire/release churn used by the HUD and the verification harness. */
export function poolChurn<T extends object>(
  pool: Pool<T>,
  iterations: number,
  init?: (obj: T, index: number) => void
): void {
  for (let i = 0; i < iterations; i += 1) {
    const obj = pool.acquire();
    if (init !== undefined) init(obj, i);
    pool.release(obj);
  }
}

export interface EnginePoolOptions {
  vec3?: number;
  mat4?: number;
  color?: number;
  quat?: number;
}

export interface PoolsSnapshot extends PoolStats {
  totalCapacity: number;
  totalInUse: number;
  vec3: PoolStats;
  mat4: PoolStats;
  color: PoolStats;
  quat: PoolStats;
}

export class EnginePools {
  readonly vec3: Pool<Vec3>;
  readonly mat4: Pool<Mat4>;
  readonly color: Pool<Color>;
  readonly quat: Pool<Quat>;

  constructor(options: EnginePoolOptions = {}) {
    this.vec3 = new Pool<Vec3>('vec3', options.vec3 ?? 512, () => new THREE.Vector3(), (v) => {
      v.set(0, 0, 0);
    });
    this.mat4 = new Pool<Mat4>('mat4', options.mat4 ?? 192, () => new THREE.Matrix4(), (m) => {
      m.identity();
    });
    this.color = new Pool<Color>('color', options.color ?? 96, () => new THREE.Color(0, 0, 0), (c) => {
      c.setRGB(0, 0, 0);
    });
    this.quat = new Pool<Quat>('quat', options.quat ?? 96, () => new THREE.Quaternion(), (q) => {
      q.set(0, 0, 0, 1);
    });
  }

  /** Churn every pool: acquire/release iterations times on each. Allocated once at call site. */
  churn(iterations: number): void {
    poolChurn(this.vec3, iterations);
    poolChurn(this.mat4, iterations);
    poolChurn(this.color, iterations);
    poolChurn(this.quat, iterations);
  }

  snapshot(): PoolsSnapshot {
    const vec3 = this.vec3.stats();
    const mat4 = this.mat4.stats();
    const color = this.color.stats();
    const quat = this.quat.stats();
    return {
      ...vec3,
      name: 'all',
      capacity: vec3.capacity + mat4.capacity + color.capacity + quat.capacity,
      inUse: vec3.inUse + mat4.inUse + color.inUse + quat.inUse,
      peakInUse: 0,
      acquires: vec3.acquires + mat4.acquires + color.acquires + quat.acquires,
      releases: vec3.releases + mat4.releases + color.releases + quat.releases,
      overflows: vec3.overflows + mat4.overflows + color.overflows + quat.overflows,
      doubleReleases: vec3.doubleReleases + mat4.doubleReleases + color.doubleReleases + quat.doubleReleases,
      totalCapacity: vec3.capacity + mat4.capacity + color.capacity + quat.capacity,
      totalInUse: vec3.inUse + mat4.inUse + color.inUse + quat.inUse,
      vec3,
      mat4,
      color,
      quat,
    };
  }
}
