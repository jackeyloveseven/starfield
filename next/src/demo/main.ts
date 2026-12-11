// Demo / integration page for the M1 engine base.
// One canvas, one renderer, one loop. The scene mixes HDR emitters (bloom) with lit geometry
// (tone mapping) and a moving camera target (damped follow + FOV breathing). window.SF exposes a
// small, deterministic API so the verification harness never has to guess at internals.

import { CameraRig, EngineLoop, EnginePools, EngineRenderer, Feel } from '../engine';

const CANVAS_ID = 'gl';
const WIDTH = 640;
const HEIGHT = 360;

interface DemoApi {
  state(): unknown;
  renderOnce(): number;
  sample(): unknown;
  glError(): number;
  loseContext(): boolean;
  restoreContext(): boolean;
  churn(iterations?: number): unknown;
  addTrauma(amount?: number): unknown;
  tickFeel(iterations?: number, dt?: number): unknown;
  feelState(): unknown;
  poolSnapshot(): unknown;
  bootSecondRenderer(): unknown;
}

function fail(message: string): void {
  (window as unknown as { SF: unknown }).SF = { ready: false, bootError: message };
}

function boot(): void {
  const canvas = document.getElementById(CANVAS_ID) as HTMLCanvasElement | null;
  if (canvas === null) {
    fail('canvas#' + CANVAS_ID + ' missing');
    return;
  }

  const renderer = new EngineRenderer({
    canvas,
    width: WIDTH,
    height: HEIGHT,
    pixelRatio: 1,
    clearColor: 0x05060a,
    bloom: { threshold: 0.82, knee: 0.24, intensity: 0.9, radius: 1.3, exposure: 1.02 },
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05060a);
  const camera = new THREE.PerspectiveCamera(55, WIDTH / HEIGHT, 0.1, 240);
  camera.position.set(7, 3, 7);

  const emitters = new THREE.Group();
  const emitterMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(7.5, 2.6, 0.8) });
  const emitterMaterial2 = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 3.4, 8.0) });
  const sphereGeometry = new THREE.SphereGeometry(0.55, 24, 16);
  const sphereA = new THREE.Mesh(sphereGeometry, emitterMaterial);
  sphereA.position.set(-2.6, 0.4, 0);
  const sphereB = new THREE.Mesh(sphereGeometry, emitterMaterial2);
  sphereB.position.set(2.8, -0.5, -1.2);
  const sphereC = new THREE.Mesh(sphereGeometry, emitterMaterial);
  sphereC.position.set(0.2, 2.1, -3.2);
  emitters.add(sphereA);
  emitters.add(sphereB);
  emitters.add(sphereC);
  scene.add(emitters);

  const boxMaterial = new THREE.MeshStandardMaterial({ color: 0x99a8bb, roughness: 0.35, metalness: 0.25 });
  const box = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 2.2), boxMaterial);
  scene.add(box);
  const ring = new THREE.Group();
  for (let i = 0; i < 8; i += 1) {
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.24), boxMaterial);
    const angle = (i / 8) * Math.PI * 2;
    cube.position.set(Math.cos(angle) * 4.2, Math.sin(angle * 2) * 0.8, Math.sin(angle) * 4.2);
    ring.add(cube);
  }
  scene.add(ring);
  const ambient = new THREE.AmbientLight(0x3b4158, 0.75);
  scene.add(ambient);
  const key = new THREE.DirectionalLight(0xfff1dd, 1.35);
  key.position.set(6, 9, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x5f7cff, 0.9);
  rim.position.set(-6, -4, -7);
  scene.add(rim);

  const pools = new EnginePools({ vec3: 128, mat4: 32, color: 32, quat: 32 });
  const feel = new Feel({ decay: 1.6, maxOffset: 0.03, maxRoll: 0.1 });
  const rig = new CameraRig({
    camera,
    positionRate: 3.4,
    rotationRate: 4.6,
    lookAhead: 0.1,
    maxShakeOffset: 1.5,
    maxShakeRoll: 0.075,
    fovBreathAmplitude: 1.1,
    fovBreathRate: 0.13,
  });
  rig.setTarget(7, 3, 7);
  rig.setLookTarget(0, 0, 0);

  const state = { simRotation: 0, previousRotation: 0, renderRotation: 0, elapsed: 0 };

  const loop = new EngineLoop({
    driver: renderer.three,
    fixedStep: 1 / 60,
    maxSubSteps: 5,
    getTimeScale: () => feel.timeScale,
    onFixed: (dt: number): void => {
      state.previousRotation = state.simRotation;
      state.simRotation += dt * 0.9;
      state.elapsed += dt;
    },
    onRender: (alpha: number, realDt: number): void => {
      // Render-only transform: interpolated between fixed steps, so it is smooth at any fps.
      state.renderRotation = state.previousRotation + (state.simRotation - state.previousRotation) * alpha;
      box.rotation.y = state.renderRotation;
      ring.rotation.y = state.renderRotation * -0.6;
      emitters.rotation.y = state.renderRotation * 0.35;
      const t = state.elapsed;
      rig.setTarget(Math.cos(t * 0.22) * 7.2, 2.6 + Math.sin(t * 0.31) * 0.9, Math.sin(t * 0.22) * 7.2);
      const shake = feel.tick(realDt);
      rig.update(realDt, shake);
      renderer.render(scene, camera);
    },
  });

  function feelState(): unknown {
    const sample = feel.tick(0);
    return {
      trauma: feel.trauma,
      offset: [sample.offset.x, sample.offset.y, sample.offset.z],
      roll: sample.roll,
      zoom: sample.zoom,
      shake: sample.shake,
      strength: feel.strength,
      timeScale: feel.timeScale,
    };
  }

  const api: DemoApi = {
    state: (): unknown => ({
      ready: true,
      canvasCount: document.querySelectorAll('canvas').length,
      guard: renderer.guardState,
      context: {
        state: renderer.state,
        lostEvents: renderer.lostEvents,
        restoredEvents: renderer.restoredEvents,
        rebuilds: renderer.rebuilds,
        lastLostAt: renderer.lastLostAt,
        lastRestoredAt: renderer.lastRestoredAt,
      },
      renderer: renderer.stats(),
      loop: loop.stats,
      feel: { trauma: feel.trauma, offset: [feel.sample.offset.x, feel.sample.offset.y, feel.sample.offset.z] },
      pools: pools.snapshot(),
      demoSafety: { pixelRatio: 1, width: WIDTH, height: HEIGHT },
    }),
    renderOnce: (): number => renderer.sampleFrame(scene, camera).glError,
    sample: (): unknown => {
      const sample = renderer.sampleFrame(scene, camera);
      return { ...sample };
    },
    glError: (): number => renderer.glError,
    loseContext: (): boolean => {
      try {
        renderer.forceContextLoss();
        return true;
      } catch {
        return false;
      }
    },
    restoreContext: (): boolean => {
      try {
        renderer.forceContextRestore();
        return true;
      } catch {
        return false;
      }
    },
    churn: (iterations = 10000): unknown => {
      pools.churn(iterations);
      return pools.snapshot();
    },
    addTrauma: (amount = 1): unknown => {
      feel.addTrauma(amount);
      return feelState();
    },
    tickFeel: (iterations = 300, dt = 1 / 60): unknown => {
      for (let i = 0; i < iterations; i += 1) feel.tick(dt);
      return feelState();
    },
    feelState,
    poolSnapshot: (): unknown => pools.snapshot(),
    bootSecondRenderer: (): unknown => {
      const second = document.createElement('canvas');
      second.width = 32;
      second.height = 32;
      const context = second.getContext('webgl2');
      let bootError = '';
      try {
        const engine = new EngineRenderer({ canvas: second, width: 32, height: 32 });
        engine.dispose();
      } catch (error) {
        bootError = error instanceof Error ? error.message : String(error);
      }
      return {
        blocked: context === null,
        bootError,
        guard: renderer.guardState,
      };
    },
  };

  (window as unknown as { SF: unknown }).SF = { ready: true, bootError: null, api, engine: renderer, loop, scene, camera };

  window.addEventListener('resize', () => {
    const width = Math.max(1, Math.floor(window.innerWidth));
    const height = Math.max(1, Math.floor(window.innerHeight));
    renderer.resize(width, height);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  });

  loop.start();
}

try {
  boot();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
