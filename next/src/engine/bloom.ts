// HDR bloom + ACES Filmic tone mapping, the r128-compatible way.
//
// Pipeline per frame (all offscreen; the only thing that touches the canvas is the composite):
//   1. scene -> sceneRT          RGBA16F HDR render target, depth on
//   2. sceneRT -> bloomA         bright pass (soft knee threshold, linear luminance)
//   3. bloomA -> bloomB          gaussian pass 1 (horizontal)
//   4. bloomB -> bloomA          gaussian pass 2 (vertical)
//   5. composite                 sceneRT + bloomA*intensity -> ACES filmic -> sRGB -> canvas
//
// Both gaussian passes use the 5-tap linear-sampling gaussian (weights 0.227/0.316/0.070 at
// 1.3846 and 3.2308 texels): same kernel as a 9-tap, half the fetches. The ACES fit is copied
// from three r128's tonemapping_pars_fragment (ACESInputMat/RRTAndODTFit/ACESOutputMat plus the
// /0.6 exposure normalisation) so an engine frame and a three-material frame match.

export interface BloomOptions {
  /** Luminance above which a pixel contributes to bloom. */
  threshold: number;
  /** Soft-knee width around the threshold; avoids hard popping on gradients. */
  knee: number;
  /** Additive bloom gain in the composite. */
  intensity: number;
  /** Gaussian texel spread multiplier. */
  radius: number;
  /** ACES exposure multiplier (three's toneMappingExposure). */
  exposure: number;
  /** Bloom buffer denominator: 2 means half-resolution bloom. */
  downscale: number;
}

export const DEFAULT_BLOOM_OPTIONS: BloomOptions = {
  threshold: 0.75,
  knee: 0.25,
  intensity: 0.85,
  radius: 1.25,
  exposure: 1.0,
  downscale: 2,
};

const FULLSCREEN_VERT = [
  'varying vec2 vUv;',
  'void main() {',
  '  vUv = uv;',
  '  gl_Position = vec4(position.xy, 0.0, 1.0);',
  '}',
].join('\n');

const BRIGHT_FRAG = [
  'uniform sampler2D tScene;',
  'uniform float threshold;',
  'uniform float knee;',
  'varying vec2 vUv;',
  'void main() {',
  '  vec3 c = texture2D(tScene, vUv).rgb;',
  '  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));',
  '  float weight = smoothstep(threshold - knee, threshold + knee, luma);',
  '  gl_FragColor = vec4(c * weight, 1.0);',
  '}',
].join('\n');

const BLUR_FRAG = [
  'uniform sampler2D tInput;',
  'uniform vec2 texelDir;',
  'varying vec2 vUv;',
  'void main() {',
  '  vec3 sum = texture2D(tInput, vUv).rgb * 0.2270270270;',
  '  sum += texture2D(tInput, vUv + texelDir * 1.3846153846).rgb * 0.3162162162;',
  '  sum += texture2D(tInput, vUv - texelDir * 1.3846153846).rgb * 0.3162162162;',
  '  sum += texture2D(tInput, vUv + texelDir * 3.2307692308).rgb * 0.0702702703;',
  '  sum += texture2D(tInput, vUv - texelDir * 3.2307692308).rgb * 0.0702702703;',
  '  gl_FragColor = vec4(sum, 1.0);',
  '}',
].join('\n');

const COMPOSITE_FRAG = [
  'uniform sampler2D tScene;',
  'uniform sampler2D tBloom;',
  'uniform float bloomIntensity;',
  'uniform float exposure;',
  'varying vec2 vUv;',
  'vec3 rrtOdtFit(vec3 v) {',
  '  vec3 a = v * (v + 0.0245786) - 0.000090537;',
  '  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;',
  '  return a / b;',
  '}',
  'vec3 acesFilmic(vec3 color) {',
  '  const mat3 acesInputMat = mat3(',
  '    0.59719, 0.07600, 0.02840,',
  '    0.35458, 0.90834, 0.13383,',
  '    0.04823, 0.01566, 0.83777',
  '  );',
  '  const mat3 acesOutputMat = mat3(',
  '    1.60475, -0.10208, -0.00327,',
  '    -0.53108, 1.10813, -0.07276,',
  '    -0.07367, -0.00605, 1.07602',
  '  );',
  '  color *= exposure / 0.6;',
  '  color = acesInputMat * color;',
  '  color = rrtOdtFit(color);',
  '  color = acesOutputMat * color;',
  '  return clamp(color, 0.0, 1.0);',
  '}',
  'vec3 linearToSrgb(vec3 c) {',
  '  vec3 low = c * 12.92;',
  '  vec3 high = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;',
  '  return mix(low, high, step(vec3(0.0031308), c));',
  '}',
  'void main() {',
  '  vec3 hdr = texture2D(tScene, vUv).rgb + texture2D(tBloom, vUv).rgb * bloomIntensity;',
  '  gl_FragColor = vec4(linearToSrgb(acesFilmic(hdr)), 1.0);',
  '}',
].join('\n');

export interface BloomPassStats {
  sceneWidth: number;
  sceneHeight: number;
  bloomWidth: number;
  bloomHeight: number;
  passes: number;
}

export class BloomPipeline {
  private readonly renderer: WebGLRendererLike;
  readonly options: BloomOptions;
  private readonly sceneRT: RenderTargetLike;
  private readonly rtA: RenderTargetLike;
  private readonly rtB: RenderTargetLike;
  private readonly quadScene: {
    add(...objects: unknown[]): unknown;
    traverseVisible(callback: (object: any) => void): void;
  };
  private readonly quadCamera: CameraLike;
  private readonly quadMesh: any;
  private readonly brightMaterial: any;
  private readonly blurMaterial: any;
  private readonly compositeMaterial: any;
  private width: number;
  private height: number;
  private disposed = false;
  private passCount = 0;

  constructor(renderer: WebGLRendererLike, width: number, height: number, options: Partial<BloomOptions> = {}) {
    this.renderer = renderer;
    this.options = { ...DEFAULT_BLOOM_OPTIONS, ...options };
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    const bloomW = this.bloomWidth(this.width);
    const bloomH = this.bloomHeight(this.height);

    this.sceneRT = this.createTarget(this.width, this.height, true);
    this.rtA = this.createTarget(bloomW, bloomH, false);
    this.rtB = this.createTarget(bloomW, bloomH, false);

    this.brightMaterial = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BRIGHT_FRAG,
      uniforms: {
        tScene: { value: this.sceneRT.texture },
        threshold: { value: this.options.threshold },
        knee: { value: this.options.knee },
      },
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    this.blurMaterial = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLUR_FRAG,
      uniforms: {
        tInput: { value: this.rtA.texture },
        texelDir: { value: new THREE.Vector2(0, 0) },
      },
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    this.compositeMaterial = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        tScene: { value: this.sceneRT.texture },
        tBloom: { value: this.rtA.texture },
        bloomIntensity: { value: this.options.intensity },
        exposure: { value: this.options.exposure },
      },
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const geometry = new THREE.PlaneGeometry(2, 2);
    this.quadMesh = new THREE.Mesh(geometry, this.brightMaterial);
    this.quadMesh.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quadMesh);
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;
  }

  private bloomWidth(w: number): number {
    return Math.max(1, Math.floor(w / Math.max(1, this.options.downscale)));
  }

  private bloomHeight(h: number): number {
    return Math.max(1, Math.floor(h / Math.max(1, this.options.downscale)));
  }

  private createTarget(width: number, height: number, withDepth: boolean): RenderTargetLike {
    return new THREE.WebGLRenderTarget(width, height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      depthBuffer: withDepth,
      stencilBuffer: false,
      generateMipmaps: false,
      encoding: THREE.LinearEncoding,
    });
  }

  get hdrTarget(): RenderTargetLike {
    return this.sceneRT;
  }

  get stats(): BloomPassStats {
    return {
      sceneWidth: this.width,
      sceneHeight: this.height,
      bloomWidth: this.bloomWidth(this.width),
      bloomHeight: this.bloomHeight(this.height),
      passes: this.passCount,
    };
  }

  setSize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.sceneRT.setSize(w, h);
    this.rtA.setSize(this.bloomWidth(w), this.bloomHeight(h));
    this.rtB.setSize(this.bloomWidth(w), this.bloomHeight(h));
  }

  setExposure(exposure: number): void {
    this.options.exposure = exposure;
    this.compositeMaterial.uniforms.exposure.value = exposure;
  }

  setIntensity(intensity: number): void {
    this.options.intensity = intensity;
    this.compositeMaterial.uniforms.bloomIntensity.value = intensity;
  }

  setThreshold(threshold: number, knee: number): void {
    this.options.threshold = threshold;
    this.options.knee = knee;
    this.brightMaterial.uniforms.threshold.value = threshold;
    this.brightMaterial.uniforms.knee.value = knee;
  }

  /** Render the whole frame: scene to HDR, bloom, tone map, composite to the canvas. */
  render(scene: unknown, camera: CameraLike): void {
    if (this.disposed) throw new Error('BloomPipeline.render after dispose');

    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.clear(true, true, true);
    this.renderer.render(scene, camera);

    this.runPass(this.brightMaterial, this.rtA);

    const bw = this.bloomWidth(this.width);
    const bh = this.bloomHeight(this.height);
    this.blurMaterial.uniforms.tInput.value = this.rtA.texture;
    this.blurMaterial.uniforms.texelDir.value.set(this.options.radius / bw, 0);
    this.runPass(this.blurMaterial, this.rtB);

    this.blurMaterial.uniforms.tInput.value = this.rtB.texture;
    this.blurMaterial.uniforms.texelDir.value.set(0, this.options.radius / bh);
    this.runPass(this.blurMaterial, this.rtA);

    this.renderer.setRenderTarget(null);
    this.compositeMaterial.uniforms.tScene.value = this.sceneRT.texture;
    this.compositeMaterial.uniforms.tBloom.value = this.rtA.texture;
    this.runPass(this.compositeMaterial, null);
  }

  private runPass(material: unknown, target: RenderTargetLike | null): void {
    this.quadMesh.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCamera);
    this.passCount += 1;
  }

  /** After a context restore the old GL objects are already dead: drop references, delete nothing. */
  abandonAfterContextLoss(): void {
    this.disposed = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sceneRT.dispose();
    this.rtA.dispose();
    this.rtB.dispose();
    this.brightMaterial.dispose();
    this.blurMaterial.dispose();
    this.compositeMaterial.dispose();
    this.quadMesh.geometry.dispose();
  }
}
