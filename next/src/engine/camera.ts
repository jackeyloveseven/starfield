// Frame-rate independent camera rig: damped position with look-ahead, damped orientation,
// pitch clamp, roll, FOV breathing and last-of-all shake application.
//
// Every smoothing here folds 1 - exp(-rate * dt), so the camera trails the target by the same
// distance at 30/60/144 fps. Shake is deliberately the last step (camera-systems: smooth follow
// first, add the shake offset last) so shake never fights the follow and never touches the
// simulation. The shake input is a structural type, not a Feel import: camera does not know what
// produced the numbers.

import { clamp, clamp01, dampFactor, dampNumber } from './mathx';

export interface CameraShakeInput {
  offset: Vec3;
  roll: number;
  zoom: number;
}

export interface CameraRigOptions {
  camera: CameraLike;
  positionRate?: number;
  rotationRate?: number;
  velocityRate?: number;
  lookAhead?: number;
  pitchLimit?: number;
  fovBreathAmplitude?: number;
  fovBreathRate?: number;
  fovSpeedAmplitude?: number;
  fovShakeAmplitude?: number;
  maxShakeOffset?: number;
  maxShakeRoll?: number;
  roll?: number;
}

export class CameraRig {
  readonly camera: CameraLike;
  readonly target = new THREE.Vector3();
  readonly lookTarget = new THREE.Vector3();
  readonly positionFocus = new THREE.Vector3();

  private readonly positionRate: number;
  private readonly rotationRate: number;
  private readonly velocityRate: number;
  private readonly lookAhead: number;
  private readonly pitchLimit: number;
  private readonly breathAmplitude: number;
  private readonly breathRate: number;
  private readonly speedFovAmplitude: number;
  private readonly shakeFovAmplitude: number;
  private readonly maxShakeOffset: number;
  private readonly maxShakeRoll: number;
  private readonly baseFov: number;

  private readonly velocity = new THREE.Vector3();
  private readonly previousTarget = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly lookAtPoint = new THREE.Vector3();
  private readonly quatTarget = new THREE.Quaternion();
  private readonly quatRoll = new THREE.Quaternion();
  private readonly quatFinal = new THREE.Quaternion();
  private readonly axisZ = new THREE.Vector3(0, 0, 1);
  private readonly matrix = new THREE.Matrix4();

  private roll: number;
  private phase = 0;
  private smoothSpeed = 0;
  private currentFov: number;
  private initialized = false;

  constructor(options: CameraRigOptions) {
    this.camera = options.camera;
    this.positionRate = options.positionRate ?? 6;
    this.rotationRate = options.rotationRate ?? 9;
    this.velocityRate = options.velocityRate ?? 8;
    this.lookAhead = options.lookAhead ?? 0.12;
    this.pitchLimit = clamp(options.pitchLimit ?? 1.45, 0.05, Math.PI / 2 - 0.01);
    this.breathAmplitude = options.fovBreathAmplitude ?? 1.6;
    this.breathRate = options.fovBreathRate ?? 0.32;
    this.speedFovAmplitude = options.fovSpeedAmplitude ?? 4;
    this.shakeFovAmplitude = options.fovShakeAmplitude ?? 5;
    this.maxShakeOffset = options.maxShakeOffset ?? 0.9;
    this.maxShakeRoll = options.maxShakeRoll ?? 0.05;
    this.roll = options.roll ?? 0;
    this.baseFov = options.camera.fov;
    this.currentFov = options.camera.fov;
  }

  setTarget(x: number, y: number, z: number): void {
    this.target.set(x, y, z);
  }

  setLookTarget(x: number, y: number, z: number): void {
    this.lookTarget.set(x, y, z);
  }

  /** Hard cut: snap position and orientation, clear smoothing state (respawn/teleport). */
  teleport(position: Vec3, lookAt?: Vec3): void {
    this.target.copy(position);
    this.previousTarget.copy(position);
    this.velocity.set(0, 0, 0);
    this.camera.position.copy(position);
    if (lookAt !== undefined) this.lookTarget.copy(lookAt);
    this.applyOrientation(0, this.roll, null);
    this.initialized = true;
  }

  /** World-space speed estimate, m/s (smoothed; the FOV kick uses it). */
  get speed(): number {
    return this.smoothSpeed;
  }

  get fov(): number {
    return this.currentFov;
  }

  /** Roll in radians; shake adds to this, it never replaces it. */
  setRoll(roll: number): void {
    this.roll = clamp(roll, -this.pitchLimit, this.pitchLimit);
  }

  update(dt: number, shake?: CameraShakeInput | null): void {
    const safeDt = dt > 0 ? Math.min(dt, 0.1) : 0;

    if (!this.initialized) {
      this.camera.position.copy(this.target);
      this.previousTarget.copy(this.target);
      this.initialized = true;
    }

    // 1. velocity estimate -> look-ahead focus.
    if (safeDt > 0) {
      this.direction.subVectors(this.target, this.previousTarget).multiplyScalar(1 / safeDt);
      const velocityBlend = dampFactor(this.velocityRate, safeDt);
      this.velocity.x += (this.direction.x - this.velocity.x) * velocityBlend;
      this.velocity.y += (this.direction.y - this.velocity.y) * velocityBlend;
      this.velocity.z += (this.direction.z - this.velocity.z) * velocityBlend;
      this.previousTarget.copy(this.target);
    }
    this.positionFocus.copy(this.target).addScaledVector(this.velocity, this.lookAhead);

    // 2. damped position (frame-rate independent).
    if (safeDt > 0) {
      const positionBlend = dampFactor(this.positionRate, safeDt);
      this.camera.position.x += (this.positionFocus.x - this.camera.position.x) * positionBlend;
      this.camera.position.y += (this.positionFocus.y - this.camera.position.y) * positionBlend;
      this.camera.position.z += (this.positionFocus.z - this.camera.position.z) * positionBlend;
    }

    this.smoothSpeed = dampNumber(this.smoothSpeed, this.velocity.length(), this.velocityRate, safeDt);

    // 3. FOV breathing (idle pulse + speed kick, then shake zoom as the very last modifier).
    this.phase += safeDt * this.breathRate * Math.PI * 2;
    const breath = Math.sin(this.phase) * this.breathAmplitude;
    const speedKick = clamp01(this.smoothSpeed / 12) * this.speedFovAmplitude;
    const shakeZoom = shake === undefined || shake === null ? 0 : shake.zoom * this.shakeFovAmplitude;
    const targetFov = this.baseFov + breath + speedKick + shakeZoom;
    this.currentFov = dampNumber(this.currentFov, targetFov, 6, safeDt);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.001) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    // 4. orientation, pitch-clamped, then roll, then shake offset.
    this.applyOrientation(safeDt, this.roll, shake);
  }

  private applyOrientation(dt: number, baseRoll: number, shake?: CameraShakeInput | null): void {
    this.direction.subVectors(this.lookTarget, this.camera.position);
    if (this.direction.lengthSq() < 1e-8) this.direction.set(0, 0, -1);
    this.direction.normalize();
    const yaw = Math.atan2(this.direction.x, this.direction.z);
    const pitch = clamp(Math.asin(clamp(this.direction.y, -1, 1)), -this.pitchLimit, this.pitchLimit);
    const horizontal = Math.cos(pitch);
    this.lookAtPoint.set(
      this.camera.position.x + Math.sin(yaw) * horizontal,
      this.camera.position.y + Math.sin(pitch),
      this.camera.position.z + Math.cos(yaw) * horizontal
    );

    this.matrix.lookAt(this.camera.position, this.lookAtPoint, this.worldUp);
    this.quatTarget.setFromRotationMatrix(this.matrix);
    if (dt > 0) {
      this.camera.quaternion.slerp(this.quatTarget, dampFactor(this.rotationRate, dt));
    } else {
      this.camera.quaternion.copy(this.quatTarget);
    }

    this.quatFinal.copy(this.camera.quaternion);
    const shakeRoll = shake === undefined || shake === null ? 0 : shake.roll * this.maxShakeRoll;
    const totalRoll = baseRoll + shakeRoll;
    if (Math.abs(totalRoll) > 1e-6) {
      this.quatRoll.setFromAxisAngle(this.axisZ, totalRoll);
      this.quatFinal.multiply(this.quatRoll);
      this.camera.quaternion.copy(this.quatFinal);
    }

    if (shake !== undefined && shake !== null) {
      this.quatFinal.copy(this.camera.quaternion);
      this.right.set(1, 0, 0).applyQuaternion(this.quatFinal);
      this.up.set(0, 1, 0).applyQuaternion(this.quatFinal);
      this.forward.set(0, 0, -1).applyQuaternion(this.quatFinal);
      const amount = this.maxShakeOffset;
      this.camera.position.addScaledVector(this.right, shake.offset.x * amount);
      this.camera.position.addScaledVector(this.up, shake.offset.y * amount);
      this.camera.position.addScaledVector(this.forward, shake.offset.z * amount);
    }
  }
}
