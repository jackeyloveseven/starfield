// WebGL2 renderer: one context, one renderer, HDR bloom + ACES, context-loss self-healing.
//
// Boot order is asserted, not assumed: the context guard must see a clean page, the engine then
// creates the single webgl2 context and hands it to three, and the guard must see exactly one
// live context owned by this canvas. A second renderer attempt is refused by the guard.
// While lost we mark state and skip renders; on restore we rebuild our GPU resources (bloom
// targets + passes), reset three's GL state and let the app draw again. The harness loses the
// context via WEBGL_lose_context and requires a non-black frame within 1 s.

import { BloomPipeline, DEFAULT_BLOOM_OPTIONS, type BloomOptions, type BloomPassStats } from './bloom';
import { ContextGuard, type GuardState } from './context-guard';

export type ContextState = 'running' | 'lost' | 'restoring' | 'disposed';

export interface FrameSample {
  rendered: boolean; frame: number; width: number; height: number; samples: number;
  meanLuma: number; nonBlackRatio: number; maxLuma: number; glError: number;
}

export interface RendererCapabilities {
  isWebGL2: boolean; halfFloatColorBuffer: boolean; floatLinearFilter: boolean;
  maxTextureSize: number; vendor: string; renderer: string; threeRevision: string;
}

export interface EngineRendererOptions {
  canvas: HTMLCanvasElement;
  width?: number;
  height?: number;
  pixelRatio?: number;
  clearColor?: number;
  bloom?: Partial<BloomOptions>;
  preserveDrawingBuffer?: boolean;
  onContextLost?: () => void; onContextRestored?: () => void;
}

export class EngineWebGLError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineWebGLError';
  }
}

const GL_ATTRS: WebGLContextAttributes = {
  alpha: false, antialias: false, depth: true, stencil: false, premultipliedAlpha: false,
  preserveDrawingBuffer: false, powerPreference: 'high-performance',
  failIfMajorPerformanceCaveat: false, desynchronized: false,
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class EngineRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly guard: ContextGuard;
  readonly three: WebGLRendererLike;
  readonly gl: WebGL2RenderingContext;
  readonly capabilities: RendererCapabilities;
  readonly bloomOptions: BloomOptions;

  private bloomPipeline: BloomPipeline;
  private width: number;
  private height: number;
  private pixelRatio: number;
  private readBuffer: Uint8Array | null = null;
  private readSize = 0;
  private readonly drawingSize = new THREE.Vector2();
  private readonly loseContextExtension: { loseContext(): void; restoreContext(): void } | null;

  private readonly boundLost: (event: Event) => void;
  private readonly boundRestored: () => void;
  private readonly onContextLost?: () => void;
  private readonly onContextRestored?: () => void;

  state: ContextState = 'running';
  frame = 0;
  lostEvents = 0;
  restoredEvents = 0;
  rebuilds = 0;
  skippedRenders = 0;
  renderErrors = 0;
  glErrorCount = 0;
  lostContextErrors = 0;
  lastGlError = 0;
  lastGlErrorWhere = '';
  lastError = '';
  lastLostAt = 0;
  lastRestoredAt = 0;

  constructor(options: EngineRendererOptions) {
    this.canvas = options.canvas;
    this.width = Math.max(1, Math.floor(options.width ?? this.canvas.width ?? 1));
    this.height = Math.max(1, Math.floor(options.height ?? this.canvas.height ?? 1));
    this.pixelRatio = Math.min(Math.max(options.pixelRatio ?? Math.min(window.devicePixelRatio || 1, 1.5), 0.5), 2);
    this.onContextLost = options.onContextLost;
    this.onContextRestored = options.onContextRestored;

    this.guard = ContextGuard.install(window);
    this.guard.assertCleanBeforeBoot();
    const context = this.canvas.getContext('webgl2', GL_ATTRS);
    if (context === null) throw new EngineWebGLError('webgl2 context creation failed (WebGL2 is required)');
    this.gl = context as WebGL2RenderingContext;
    this.guard.claim(this.canvas);

    const three = new THREE.WebGLRenderer({
      canvas: this.canvas,
      context: this.gl,
      antialias: false,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: options.preserveDrawingBuffer === true,
    });
    this.three = three;
    three.debug.checkShaderErrors = true;
    if (!three.capabilities.isWebGL2) throw new EngineWebGLError('three did not bind a WebGL2 backend');

    const halfFloat = this.gl.getExtension('EXT_color_buffer_float') !== null;
    if (!halfFloat) throw new EngineWebGLError('EXT_color_buffer_float missing: RGBA16F HDR target required');
    const debugInfo = this.gl.getExtension('WEBGL_debug_renderer_info');
    this.capabilities = {
      isWebGL2: true,
      halfFloatColorBuffer: halfFloat,
      floatLinearFilter: this.gl.getExtension('OES_texture_float_linear') !== null,
      maxTextureSize: Number(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE)),
      vendor: String(debugInfo === null ? this.gl.getParameter(this.gl.VENDOR) : this.gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL)),
      renderer: String(debugInfo === null ? this.gl.getParameter(this.gl.RENDERER) : this.gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)),
      threeRevision: String(THREE.REVISION),
    };

    // The engine owns tone mapping (composite pass); three materials stay linear in the HDR pass.
    three.toneMapping = THREE.NoToneMapping;
    three.outputEncoding = THREE.LinearEncoding;
    three.toneMappingExposure = 1;
    three.autoClear = false;
    three.info.autoReset = false;
    three.setPixelRatio(this.pixelRatio);
    three.setSize(this.width, this.height, false);
    three.setClearColor(options.clearColor ?? 0x05060a, 1);
    three.getDrawingBufferSize(this.drawingSize);

    // Cache WEBGL_lose_context at boot: getExtension() may return null once the context is lost,
    // and restoreContext() has to be callable exactly then.
    this.loseContextExtension = this.gl.getExtension('WEBGL_lose_context') as { loseContext(): void; restoreContext(): void } | null;

    this.bloomOptions = { ...DEFAULT_BLOOM_OPTIONS, ...(options.bloom ?? {}) };
    this.bloomPipeline = new BloomPipeline(three, this.drawingSize.x, this.drawingSize.y, this.bloomOptions);

    this.boundLost = (event: Event) => this.handleContextLost(event);
    this.boundRestored = () => this.handleContextRestored();
    this.canvas.addEventListener('webglcontextlost', this.boundLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.boundRestored, false);
    this.checkGlErrors('boot');
  }

  get bloom(): BloomPipeline {
    return this.bloomPipeline;
  }

  private handleContextLost(event: Event): void {
    event.preventDefault();
    if (this.state !== 'running') return;
    this.state = 'lost';
    this.lostEvents += 1;
    this.lastLostAt = performance.now();
    if (this.onContextLost !== undefined) this.onContextLost();
  }

  private handleContextRestored(): void {
    if (this.state !== 'lost') return;
    this.state = 'restoring';
    try {
      this.rebuildGpuResources();
    } catch (error) {
      this.lastError = errorMessage(error);
    }
    this.state = 'running';
    this.restoredEvents += 1;
    this.lastRestoredAt = performance.now();
    if (this.onContextRestored !== undefined) this.onContextRestored();
  }

  /** Rebuild every resource this engine owns after the driver handed a fresh context back. */
  private rebuildGpuResources(): void {
    // Old GL objects died with the previous context: deleting them would raise GL_INVALID_OPERATION,
    // so we abandon the pipeline and build a fresh one instead of disposing GPU objects.
    this.bloomPipeline.abandonAfterContextLoss();
    this.three.resetState();
    this.bloomPipeline = new BloomPipeline(this.three, this.drawingSize.x, this.drawingSize.y, this.bloomOptions);
    this.readBuffer = null;
    this.readSize = 0;
    this.rebuilds += 1;
    this.checkGlErrors('restore');
  }

  resize(width: number, height: number): void {
    if (this.state === 'disposed') return;
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.three.setSize(this.width, this.height, false);
    this.three.getDrawingBufferSize(this.drawingSize);
    this.bloomPipeline.setSize(this.drawingSize.x, this.drawingSize.y);
    this.readBuffer = null;
    this.readSize = 0;
  }

  setPixelRatio(pixelRatio: number): void {
    this.pixelRatio = Math.min(Math.max(pixelRatio, 0.5), 2);
    this.three.setPixelRatio(this.pixelRatio);
    this.resize(this.width, this.height);
  }

  private checkGlErrors(where: string): number {
    const error = this.gl.getError();
    if (error === 37442) {
      // 0x9242 CONTEXT_LOST_WEBGL: expected while lost, not an engine defect.
      this.lostContextErrors += 1;
      return error;
    }
    if (error !== 0) {
      this.glErrorCount += 1;
      this.lastGlError = error;
      this.lastGlErrorWhere = where;
    }
    return error;
  }

  /** Render one frame synchronously. False when the context is lost or the engine is disposed. */
  render(scene: unknown, camera: CameraLike): boolean {
    if (this.state !== 'running') {
      this.skippedRenders += 1;
      return false;
    }
    if (scene === null || scene === undefined || camera === null || camera === undefined) {
      this.lastError = 'render called without a scene or camera';
      this.renderErrors += 1;
      return false;
    }
    this.frame += 1;
    try {
      this.bloomPipeline.render(scene, camera);
    } catch (error) {
      this.renderErrors += 1;
      this.lastError = errorMessage(error);
      return false;
    }
    this.checkGlErrors('render');
    return true;
  }

  get glError(): number {
    return this.checkGlErrors('query');
  }

  /** Render then read the back buffer: proves a non-black frame without screenshots. */
  sampleFrame(scene: unknown, camera: CameraLike): FrameSample {
    const rendered = this.render(scene, camera);
    const width = this.drawingSize.x;
    const height = this.drawingSize.y;
    const sample: FrameSample = {
      rendered,
      frame: this.frame,
      width,
      height,
      samples: 0,
      meanLuma: 0,
      nonBlackRatio: 0,
      maxLuma: 0,
      glError: this.lastGlError,
    };
    if (!rendered) return sample;
    const pixels = width * height * 4;
    if (this.readBuffer === null || this.readSize !== pixels) {
      this.readBuffer = new Uint8Array(pixels);
      this.readSize = pixels;
    }
    this.gl.readPixels(0, 0, width, height, this.gl.RGBA, this.gl.UNSIGNED_BYTE, this.readBuffer);
    const buffer = this.readBuffer;
    let sum = 0;
    let nonBlack = 0;
    let maxLuma = 0;
    let samples = 0;
    for (let i = 0; i < buffer.length; i += 16) {
      const luma = 0.2126 * buffer[i] + 0.7152 * buffer[i + 1] + 0.0722 * buffer[i + 2];
      sum += luma;
      if (luma > 8) nonBlack += 1;
      if (luma > maxLuma) maxLuma = luma;
      samples += 1;
    }
    sample.samples = samples;
    sample.meanLuma = samples > 0 ? sum / samples : 0;
    sample.nonBlackRatio = samples > 0 ? nonBlack / samples : 0;
    sample.maxLuma = maxLuma;
    sample.glError = this.checkGlErrors('sample');
    return sample;
  }

  forceContextLoss(): void {
    if (this.loseContextExtension === null) throw new EngineWebGLError('WEBGL_lose_context unavailable');
    this.loseContextExtension.loseContext();
  }

  forceContextRestore(): void {
    if (this.loseContextExtension === null) throw new EngineWebGLError('WEBGL_lose_context unavailable');
    this.loseContextExtension.restoreContext();
  }

  get guardState(): GuardState & { ownedCanvases: number } {
    return this.guard.snapshot();
  }

  stats(): Record<string, unknown> {
    return {
      state: this.state,
      frame: this.frame,
      size: [this.width, this.height],
      drawingBuffer: [this.drawingSize.x, this.drawingSize.y],
      pixelRatio: this.pixelRatio,
      drawCalls: this.three.info.render.calls,
      triangles: this.three.info.render.triangles,
      lostEvents: this.lostEvents,
      restoredEvents: this.restoredEvents,
      rebuilds: this.rebuilds,
      skippedRenders: this.skippedRenders,
      renderErrors: this.renderErrors,
      glErrorCount: this.glErrorCount,
      lostContextErrors: this.lostContextErrors,
      lastGlError: this.lastGlError,
      lastGlErrorWhere: this.lastGlErrorWhere,
      lastError: this.lastError,
      bloom: this.bloomPipeline.stats as BloomPassStats,
      capabilities: this.capabilities,
      guard: this.guardState,
    };
  }

  dispose(): void {
    if (this.state === 'disposed') return;
    this.state = 'disposed';
    this.canvas.removeEventListener('webglcontextlost', this.boundLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.boundRestored, false);
    this.bloomPipeline.dispose();
    this.three.dispose();
    this.guard.release(this.canvas);
    this.readBuffer = null;
    this.readSize = 0;
  }
}
