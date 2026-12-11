// Ambient typed subset of the THREE r128 UMD global shipped in ../../libs/three.min.js.
// The runtime loads three as a classic <script> (global THREE), never as an ES module, so this
// file types exactly the surface the engine uses and nothing else. Deep material/mesh internals
// stay 'any' on purpose: the engine governs them, it does not wrap them.

declare class Vec2 {
  constructor(x?: number, y?: number);
  x: number;
  y: number;
  set(x: number, y: number): this;
  copy(v: Vec2): this;
  clone(): Vec2;
  add(v: Vec2): this;
  subVectors(a: Vec2, b: Vec2): this;
  addScaledVector(v: Vec2, s: number): this;
  multiplyScalar(s: number): this;
}

declare class Vec3 {
  constructor(x?: number, y?: number, z?: number);
  x: number;
  y: number;
  z: number;
  set(x: number, y: number, z: number): this;
  setScalar(s: number): this;
  copy(v: Vec3): this;
  clone(): Vec3;
  add(v: Vec3): this;
  addVectors(a: Vec3, b: Vec3): this;
  sub(v: Vec3): this;
  subVectors(a: Vec3, b: Vec3): this;
  addScaledVector(v: Vec3, s: number): this;
  multiplyScalar(s: number): this;
  length(): number;
  lengthSq(): number;
  normalize(): this;
  dot(v: Vec3): number;
  cross(v: Vec3): this;
  crossVectors(a: Vec3, b: Vec3): this;
  applyQuaternion(q: Quat): this;
  applyMatrix4(m: Mat4): this;
  lerp(v: Vec3, alpha: number): this;
  lerpVectors(a: Vec3, b: Vec3, alpha: number): this;
  distanceTo(v: Vec3): number;
  setFromMatrixColumn(m: Mat4, index: number): this;
  setFromSphericalCoords(radius: number, phi: number, theta: number): this;
  transformDirection(m: Mat4): this;
}

declare class Vec4 {
  constructor(x?: number, y?: number, z?: number, w?: number);
  x: number;
  y: number;
  z: number;
  w: number;
  set(x: number, y: number, z: number, w: number): this;
  copy(v: Vec4): this;
  clone(): Vec4;
}

declare class Quat {
  constructor(x?: number, y?: number, z?: number, w?: number);
  x: number;
  y: number;
  z: number;
  w: number;
  set(x: number, y: number, z: number, w: number): this;
  copy(q: Quat): this;
  clone(): Quat;
  identity(): this;
  invert(): this;
  normalize(): this;
  dot(q: Quat): number;
  multiply(q: Quat): this;
  premultiply(q: Quat): this;
  slerp(q: Quat, t: number): this;
  setFromAxisAngle(axis: Vec3, angle: number): this;
  setFromRotationMatrix(m: Mat4, order?: string): this;
  setFromEuler(e: Euler, order?: string): this;
}

declare class Mat4 {
  constructor();
  elements: number[];
  identity(): this;
  copy(m: Mat4): this;
  clone(): Mat4;
  setPosition(v: Vec3): this;
  makeRotationFromQuaternion(q: Quat): this;
  lookAt(eye: Vec3, target: Vec3, up: Vec3): this;
  extractRotation(m: Mat4): this;
  compose(p: Vec3, q: Quat, s: Vec3): this;
  decompose(p: Vec3, q: Quat, s: Vec3): this;
  multiplyMatrices(a: Mat4, b: Mat4): this;
  invert(): this;
  makePerspective(left: number, right: number, top: number, bottom: number, near: number, far: number): this;
  makePerspectiveFov(fov: number, aspect: number, near: number, far: number): this;
}

declare class Euler {
  constructor(x?: number, y?: number, z?: number, order?: string);
  x: number;
  y: number;
  z: number;
  order: string;
  set(x: number, y: number, z: number, order?: string): this;
  copy(e: Euler): this;
}

declare class Color {
  constructor(r?: number | string | Color, g?: number, b?: number);
  r: number;
  g: number;
  b: number;
  set(value: number | string | Color): this;
  setRGB(r: number, g: number, b: number): this;
  setScalar(s: number): this;
  copy(c: Color): this;
  clone(): Color;
  toArray(out?: number[], offset?: number): number[];
  convertSRGBToLinear(): this;
  convertLinearToSRGB(): this;
}

interface RenderTargetLike {
  texture: {
    minFilter: number;
    magFilter: number;
    generateMipmaps: boolean;
    wrapS: number;
    wrapT: number;
    format: number;
    type: number;
    encoding: number;
  };
  width: number;
  height: number;
  depthBuffer: boolean;
  stencilBuffer: boolean;
  setSize(width: number, height: number): void;
  dispose(): void;
}

interface CameraLike {
  fov: number;
  aspect: number;
  near: number;
  far: number;
  position: Vec3;
  quaternion: Quat;
  rotation: Euler;
  matrixWorld: Mat4;
  updateProjectionMatrix(): void;
  updateMatrixWorld(force?: boolean): void;
  lookAt(x: number | Vec3, y?: number, z?: number): void;
  layers: { mask: number; test(layers: unknown): boolean };
}

interface RenderInfoLike {
  frame: number;
  calls: number;
  triangles: number;
  points: number;
  lines: number;
}

interface WebGLRendererLike {
  domElement: HTMLCanvasElement;
  autoClear: boolean;
  autoClearColor: boolean;
  autoClearDepth: boolean;
  autoClearStencil: boolean;
  outputEncoding: number;
  toneMapping: number;
  toneMappingExposure: number;
  sortObjects: boolean;
  debug: { checkShaderErrors: boolean };
  info: {
    autoReset: boolean;
    render: RenderInfoLike;
    memory: { geometries: number; textures: number };
    programs: unknown;
    reset(): void;
  };
  capabilities: {
    isWebGL2: boolean;
    precision: string;
    maxTextures: number;
    getMaxAnisotropy(): number;
  };
  extensions: { get(name: string): unknown; has(name: string): boolean };
  getContext(): WebGL2RenderingContext;
  getContextAttributes(): WebGLContextAttributes;
  getPixelRatio(): number;
  setPixelRatio(value: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  getSize(target: Vec2): Vec2;
  getDrawingBufferSize(target: Vec2): Vec2;
  setClearColor(color: number | Color, alpha?: number): void;
  setRenderTarget(target: RenderTargetLike | null): void;
  getRenderTarget(): RenderTargetLike | null;
  clear(color?: boolean, depth?: boolean, stencil?: boolean): void;
  render(scene: unknown, camera: CameraLike): void;
  compile(scene: unknown, camera: CameraLike): void;
  setAnimationLoop(callback: ((timeMs: number) => void) | null): void;
  forceContextLoss(): void;
  forceContextRestore(): void;
  resetState(): void;
  dispose(): void;
}

declare const THREE: {
  REVISION: string;
  Vector2: new (x?: number, y?: number) => Vec2;
  Vector3: new (x?: number, y?: number, z?: number) => Vec3;
  Vector4: new (x?: number, y?: number, z?: number, w?: number) => Vec4;
  Quaternion: new (x?: number, y?: number, z?: number, w?: number) => Quat;
  Matrix4: new () => Mat4;
  Euler: new (x?: number, y?: number, z?: number, order?: string) => Euler;
  Color: new (r?: number | string | Color, g?: number, b?: number) => Color;
  Scene: new () => {
    background: unknown;
    environment: unknown;
    add(...objects: unknown[]): unknown;
    remove(...objects: unknown[]): unknown;
    traverse(callback: (object: any) => void): void;
    traverseVisible(callback: (object: any) => void): void;
  };
  Group: new () => any;
  PerspectiveCamera: new (fov?: number, aspect?: number, near?: number, far?: number) => CameraLike;
  OrthographicCamera: new (
    left?: number,
    right?: number,
    top?: number,
    bottom?: number,
    near?: number,
    far?: number
  ) => CameraLike;
  WebGLRenderer: new (parameters?: Record<string, unknown>) => WebGLRendererLike;
  WebGLRenderTarget: new (width: number, height: number, options?: Record<string, unknown>) => RenderTargetLike;
  Mesh: new (geometry?: unknown, material?: unknown) => any;
  PlaneGeometry: new (width?: number, height?: number, segmentsW?: number, segmentsH?: number) => any;
  BoxGeometry: new (width?: number, height?: number, depth?: number) => any;
  SphereGeometry: new (radius?: number, widthSegments?: number, heightSegments?: number) => any;
  ShaderMaterial: new (parameters?: Record<string, unknown>) => any;
  MeshBasicMaterial: new (parameters?: Record<string, unknown>) => any;
  MeshStandardMaterial: new (parameters?: Record<string, unknown>) => any;
  MeshNormalMaterial: new (parameters?: Record<string, unknown>) => any;
  DirectionalLight: new (color?: number | Color, intensity?: number) => any;
  AmbientLight: new (color?: number | Color, intensity?: number) => any;
  PointLight: new (color?: number | Color, intensity?: number) => any;
  LinearFilter: number;
  NearestFilter: number;
  ClampToEdgeWrapping: number;
  RepeatWrapping: number;
  RGBAFormat: number;
  HalfFloatType: number;
  UnsignedByteType: number;
  NoBlending: number;
  NormalBlending: number;
  NoToneMapping: number;
  ACESFilmicToneMapping: number;
  LinearEncoding: number;
  sRGBEncoding: number;
};
