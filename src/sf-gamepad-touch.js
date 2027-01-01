
/* GAMEPAD & TOUCH CONTROLS MODULE INLINED */
/**
 * ============================================================================
 * STARFIELD // HTML5 GAMEPAD & MOBILE TOUCH CONTROLS ENGINE
 * File: tools/gamepad_touch.js
 * 
 * Provides console-grade Gamepad (Xbox / PlayStation / Generic) support
 * and responsive Mobile/Tablet Virtual Touch Controls for Starfield.
 * 
 * Features:
 * - HTML5 Gamepad API polling loop with smooth stick interpolation & deadzone
 * - Dual-rumble haptic vibration feedback on slingshot surge, wormholes & black holes
 * - Dynamic floating virtual analog thumbstick with spring-damper return
 * - Bottom-right quick-touch action cluster (Boost, Cam, Codex, Photo, Settings, Warp)
 * - Two-finger pinch-to-zoom camera tracking
 * - Graceful fallback to DOM & KeyboardEvent dispatching
 * ============================================================================
 */

(function(window) {
  'use strict';

  // Prevent multiple initializations
  if (window.GamepadTouchControls && window.GamepadTouchControls.isInitialized()) {
    return;
  }

  // --- Constants & Config ---
  const DEADZONE_LEFT = 0.12;
  const DEADZONE_RIGHT = 0.12;
  const STICK_MAX_RADIUS = 54; // pixels for virtual joystick
  const CAMERA_YAW_SPEED = 1.6;
  const CAMERA_PITCH_SPEED = 1.2;

  // --- State Variables ---
  let isInitialized = false;
  let isTouchCapable = false;
  let touchHudVisible = false;
  let activeGamepadIndex = -1;
  let gamepadConnected = false;

  // Flight & Camera Steering State
  let steerX = 0.0;
  let steerY = 0.0;
  let targetSteerX = 0.0;
  let targetSteerY = 0.0;

  // Gamepad Previous Button States (for edge detection)
  let prevButtons = [];
  let prevAxes = [0, 0, 0, 0];

  // Game Vibration Tracking
  let prevSurge = false;
  let prevGateT = 0;
  let prevCapturePhase = 0;

  // Virtual Joystick DOM & Touch State
  let joyContainer = null;
  let joyBase = null;
  let joyKnob = null;
  let joyTouchId = null;
  let joyOrigin = { x: 0, y: 0 };
  let joyOffset = { x: 0, y: 0 };
  let joyActive = false;
  let joySpringAnimId = null;

  // Action Cluster DOM
  let actionCluster = null;
  let gamepadBadge = null;

  // Pinch-to-Zoom State
  let activeTouches = new Map();
  let initialPinchDist = 0;
  let lastPinchDist = 0;

  // Animation Loop
  let rafId = null;
  let lastFrameTime = performance.now();

  // --- Sound & Haptic Helpers ---
  function triggerHaptic(kindOrMs = 20) {
    if (window.StarfieldHaptics && typeof window.StarfieldHaptics.trigger === 'function') {
      return window.StarfieldHaptics.trigger(kindOrMs);
    }
    try {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return false;
        navigator.vibrate(typeof kindOrMs === 'number' ? kindOrMs : 15);
      }
    } catch (_) {}
  }

  function playRumble(pad, { duration = 300, weakMagnitude = 0.6, strongMagnitude = 0.8, startDelay = 0 } = {}) {
    if (!pad) return;
    try {
      if (pad.vibrationActuator && typeof pad.vibrationActuator.playEffect === 'function') {
        pad.vibrationActuator.playEffect('dual-rumble', {
          startDelay,
          duration,
          weakMagnitude: Math.min(1, Math.max(0, weakMagnitude)),
          strongMagnitude: Math.min(1, Math.max(0, strongMagnitude))
        }).catch(() => {});
      } else if (pad.hapticActuators && pad.hapticActuators.length > 0) {
        pad.hapticActuators[0].pulse(strongMagnitude, duration).catch(() => {});
      }
    } catch (_) {}
  }

  // --- Game Dispatch Helper ---
  // Safely calls window.Starfield API or falls back to synthetic DOM / Keyboard events
  const Engine = {
    get sf() { return window.Starfield || null; },

    isFlightStarted() {
      if (this.sf && typeof this.sf.getState === 'function') {
        return !!this.sf.getState().started;
      }
      return document.getElementById('world')?.classList.contains('flying') || false;
    },

    beginFlight() {
      const beginBtn = document.getElementById('begin');
      if (beginBtn && beginBtn.offsetParent !== null) {
        beginBtn.click();
      }
      const w = document.getElementById('world');
      if (w) { w.scrollLeft = 0; w.scrollTop = 0; }
    },

    cycleWarp() {
      if (window.StarfieldSkillLoop && typeof window.StarfieldSkillLoop.noteManualInput === 'function') {
        window.StarfieldSkillLoop.noteManualInput('warp');
      }
      if (window.WarpDrive && typeof window.WarpDrive.cycle === 'function') {
        window.WarpDrive.cycle();
      } else {
        const btn = document.getElementById('warp-toggle');
        if (btn) btn.click();
        else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', code: 'KeyG', bubbles: true }));
      }
    },

    triggerSonar() {
      if (window.StarfieldSonar && typeof window.StarfieldSonar.triggerScan === 'function') {
        window.StarfieldSonar.triggerScan();
      }
      if (window.AnomalyScanner && typeof window.AnomalyScanner.triggerScan === 'function') {
        window.AnomalyScanner.triggerScan();
      }
      const radarBtn = document.getElementById('radar-toggle');
      if (radarBtn) {
        radarBtn.classList.add('pinging');
        setTimeout(() => radarBtn.classList.remove('pinging'), 1200);
      }
    },

    triggerDescent() {
      const btn = document.getElementById('sf-descent-btn');
      if (btn) btn.click();
      else if (window.SFSurface && typeof window.SFSurface.enterSurface === 'function') {
        window.SFSurface.enterSurface();
      }
    },

    applySteer(sx, sy) {
      if (this.sf && typeof this.sf.applySteer === 'function') {
        this.sf.applySteer(sx, sy);
      } else if (this.sf && typeof this.sf.feedWind === 'function') {
        const W = window.innerWidth, H = window.innerHeight;
        const tx = Math.max(0, Math.min(1, 0.42 + sx * 0.45));
        const ty = Math.max(0, Math.min(1, 0.50 + sy * 0.45));
        this.sf.feedWind({ x: tx * W, y: ty * H });
      } else {
        // PointerEvent Fallback
        const canvas = document.getElementById('landscape');
        if (canvas) {
          const clientX = (0.42 + sx * 0.45) * window.innerWidth;
          const clientY = (0.50 + sy * 0.45) * window.innerHeight;
          canvas.dispatchEvent(new PointerEvent('pointermove', {
            clientX, clientY, pointerType: 'mouse', bubbles: true
          }));
        }
      }
    },

    rotateCamera(dyaw, dpitch) {
      if (this.sf && typeof this.sf.rotateCamera === 'function') {
        this.sf.rotateCamera(dyaw, dpitch);
      } else {
        // Fallback: manually update camera or dispatch mouse drag
        const cam = this.sf && typeof this.sf.getCamera === 'function' ? this.sf.getCamera() : null;
        if (cam) {
          cam.yaw = (cam.yaw || 0) + dyaw;
          cam.pitch = Math.max(-0.16, Math.min(1.47, (cam.pitch || 0) + dpitch));
        }
      }
    },

    zoomCamera(factor) {
      if (this.sf && typeof this.sf.zoomCamera === 'function') {
        this.sf.zoomCamera(factor);
      } else {
        const canvas = document.getElementById('landscape');
        if (canvas) {
          const deltaY = (1 - factor) * 400;
          canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }));
        }
      }
    },

    toggleCockpit() {
      if (this.sf && typeof this.sf.toggleCockpit === 'function') {
        this.sf.toggleCockpit();
      } else {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', bubbles: true }));
      }
    },

    toggleCamera() {
      if (this.sf && typeof this.sf.toggleCamera === 'function') {
        this.sf.toggleCamera();
      } else {
        const btn = document.getElementById('camera-toggle');
        if (btn) btn.click();
        else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', bubbles: true }));
      }
    },

    cycleFormation(dir = 1) {
      if (this.sf && typeof this.sf.cycleFormation === 'function') {
        this.sf.cycleFormation(dir);
      } else {
        const btn = document.getElementById('formation-toggle');
        if (btn) btn.click();
        else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', bubbles: true }));
      }
    },

    throttleUp() {
      if (this.sf && typeof this.sf.throttleUp === 'function') {
        this.sf.throttleUp();
      } else {
        const btn = document.getElementById('warp-toggle');
        if (btn) btn.click();
        else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', code: 'KeyG', bubbles: true }));
      }
    },

    throttleDown() {
      if (this.sf && typeof this.sf.throttleDown === 'function') {
        this.sf.throttleDown();
      } else {
        // Fallback: cycle warp or brake
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', code: 'KeyG', bubbles: true }));
      }
    },

    slingshotBoost() {
      if (this.sf && typeof this.sf.slingshotBoost === 'function') {
        this.sf.slingshotBoost();
      } else {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', code: 'ShiftLeft', bubbles: true }));
        setTimeout(() => {
          window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', code: 'ShiftLeft', bubbles: true }));
        }, 300);
      }
    },

    setWarpHold(hold) {
      if (this.sf && typeof this.sf.setWarpHold === 'function') {
        this.sf.setWarpHold(hold);
      } else {
        const type = hold ? 'keydown' : 'keyup';
        window.dispatchEvent(new KeyboardEvent(type, { key: 'Shift', code: 'ShiftLeft', bubbles: true }));
      }
    },

    closeModal() {
      if (this.sf && typeof this.sf.closeModal === 'function') {
        this.sf.closeModal();
      } else {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
      }
    },

    isModalOpen() {
      if (this.sf && typeof this.sf.isModalOpen === 'function') {
        return this.sf.isModalOpen();
      }
      return !!(
        document.querySelector('.photo-modal.open') ||
        document.getElementById('codex-modal')?.classList.contains('open') ||
        document.getElementById('settings-drawer')?.classList.contains('open') ||
        (window.StarfieldShipUpgrades && window.StarfieldShipUpgrades.isOpen)
      );
    },

    toggleCodex() {
      if (this.sf && typeof this.sf.toggleCodex === 'function') {
        this.sf.toggleCodex();
      } else {
        const btn = document.getElementById('codex-toggle');
        if (btn) btn.click();
        else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', bubbles: true }));
      }
    },

    togglePhoto() {
      if (this.sf && typeof this.sf.togglePhoto === 'function') {
        this.sf.togglePhoto();
      } else {
        const btn = document.getElementById('photo-toggle');
        if (btn) btn.click();
        else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', bubbles: true }));
      }
    },

    toggleSettings() {
      if (this.sf && typeof this.sf.toggleSettings === 'function') {
        this.sf.toggleSettings();
      } else {
        const btn = document.getElementById('settings-toggle');
        if (btn) btn.click();
        else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
      }
    },

    isSlingshotSurge() {
      if (this.sf && typeof this.sf.isSlingshotSurge === 'function') {
        return this.sf.isSlingshotSurge();
      }
      return document.getElementById('slingshot-toast')?.classList.contains('show') || false;
    },

    getGateT() {
      if (this.sf && typeof this.sf.getGateT === 'function') {
        return this.sf.getGateT();
      }
      return 0;
    },

    getCapturePhase() {
      if (this.sf && typeof this.sf.getCapturePhase === 'function') {
        return this.sf.getCapturePhase();
      }
      return 0;
    }
  };

  // --- Inject CSS Stylesheet ---
  function injectStyles() {
    if (document.getElementById('starfield-gamepad-touch-styles')) return;

    const style = document.createElement('style');
    style.id = 'starfield-gamepad-touch-styles';
    style.textContent = `
      /* Touch Controls Overlay Layer */
      #starfield-touch-overlay {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 120;
        user-select: none;
        -webkit-user-select: none;
        overflow: hidden;
      }

      /* Floating Virtual Joystick */
      .sf-touch-joy-zone {
        position: absolute;
        left: 0;
        bottom: 0;
        width: 45vw;
        height: 55vh;
        pointer-events: auto;
        touch-action: none;
      }

      /* Dynamic Floating Virtual Joystick: 100% INVISIBLE at rest (Zero Occlusion) */
      .sf-touch-joy-base {
        position: absolute;
        width: 100px;
        height: 100px;
        border-radius: 50%;
        background: radial-gradient(circle, rgba(255, 255, 255, 0.08) 0%, rgba(11, 17, 24, 0.35) 80%) !important;
        border: 1px solid rgba(255, 255, 255, 0.28) !important;
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.4) !important;
        transform: translate(-50%, -50%);
        opacity: 0; /* Fully invisible at rest - zero bottom-left occlusion */
        transition: opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1), transform 0.1s ease;
        pointer-events: none;
        box-sizing: border-box;
      }

      /* No joystick at all: the touch zone still steers, but nothing is drawn. */
      .sf-touch-joy-base, .sf-touch-joy-knob { display: none !important; }
      /* (previous note) the ring is furniture on an otherwise empty corner */
      .sf-touch-joy-base.active {
        opacity: 0 !important;
      }
      .sf-touch-joy-knob {
        opacity: 0;
        transition: opacity 0.16s ease;
      }
      .sf-touch-joy-base.active .sf-touch-joy-knob {
        opacity: 0.5 !important;
      }

      .sf-touch-joy-base:before {
        content: "";
        position: absolute;
        top: 50%;
        left: 50%;
        width: 6px;
        height: 6px;
        transform: translate(-50%, -50%);
        border-radius: 50%;
        background: rgba(255, 255, 255, 0.6);
      }

      .sf-touch-joy-knob {
        position: absolute;
        top: 50%;
        left: 50%;
        width: 44px;
        height: 44px;
        border-radius: 50%;
        background: radial-gradient(circle at 35% 35%, rgba(255, 255, 255, 0.85) 0%, rgba(136, 192, 255, 0.4) 65%, rgba(11, 17, 24, 0.3) 100%) !important;
        border: 1.2px solid rgba(255, 255, 255, 0.85) !important;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5) !important;
        transform: translate(-50%, -50%);
        transition: transform 0.05s linear;
        pointer-events: none;
        box-sizing: border-box;
      }

      .sf-touch-joy-knob.spring-return {
        transition: transform 0.22s cubic-bezier(0.18, 0.89, 0.32, 1.28);
      }

      /* Web-Style Frosted Glass Minimalist Bottom-Right Controls: Fluid Island Capsule */
      .sf-touch-cluster {
        position: absolute;
        right: calc(env(safe-area-inset-right, 0px) + 12px);
        bottom: calc(env(safe-area-inset-bottom, 0px) + 14px);
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 8px;
        pointer-events: auto;
        touch-action: none;
        z-index: 125;
      }

      .sf-touch-primary-row {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 5px 8px;
        border-radius: 30px;
        background: rgba(10, 16, 26, 0.72) !important;
        border: 1px solid rgba(255, 255, 255, 0.14) !important;
        backdrop-filter: blur(20px) !important;
        -webkit-backdrop-filter: blur(20px) !important;
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.18) !important;
      }

      .sf-touch-btn {
        position: relative;
        height: 42px;
        width: 42px;
        min-width: 42px;
        padding: 0 !important;
        border-radius: 50% !important;
        background: rgba(255, 255, 255, 0.05) !important;
        border: 1px solid rgba(255, 255, 255, 0.08) !important;
        box-shadow: none !important;
        color: rgba(230, 242, 255, 0.9);
        font-family: inherit;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        outline: none;
        touch-action: manipulation;
        transition: transform 0.15s cubic-bezier(0.18, 0.89, 0.32, 1.28), background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
        -webkit-tap-highlight-color: transparent;
        user-select: none;
        -webkit-user-select: none;
      }

      .sf-touch-btn .icon-wrap {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        color: inherit;
        transform: translateY(-2px);
      }

      .sf-touch-btn .icon-wrap svg {
        display: block;
        width: 17px;
        height: 17px;
      }

      .sf-touch-btn span.label {
        display: none !important;
      }

      .sf-touch-btn:active, .sf-touch-btn.active {
        transform: scale(0.90);
        background: rgba(255, 255, 255, 0.22) !important;
        border-color: rgba(255, 255, 255, 0.3) !important;
        color: #ffffff;
      }

      /* In-situ Micro Status Badge */
      .sf-insitu-badge {
        position: absolute;
        bottom: 3px;
        left: 50%;
        transform: translateX(-50%);
        font-family: "SFMono-Regular", Consolas, monospace;
        font-size: 7.5px;
        font-weight: 700;
        line-height: 1;
        letter-spacing: -0.02em;
        padding: 1px 3px;
        border-radius: 4px;
        background: rgba(5, 8, 14, 0.82);
        color: rgba(200, 225, 255, 0.95);
        pointer-events: none;
        border: 0.5px solid rgba(255, 255, 255, 0.2);
        white-space: nowrap;
      }
      .sf-touch-btn.warp-tier-0 .sf-insitu-badge {
        color: #a0c8f0;
      }
      .sf-touch-btn.warp-tier-1 {
        background: rgba(0, 200, 255, 0.12) !important;
        border-color: rgba(0, 200, 255, 0.4) !important;
      }
      .sf-touch-btn.warp-tier-1 .sf-insitu-badge {
        background: rgba(0, 180, 240, 0.35);
        color: #7ce8ff;
        border-color: rgba(0, 220, 255, 0.6);
        box-shadow: 0 0 6px rgba(0, 220, 255, 0.5);
      }
      .sf-touch-btn.warp-tier-2 {
        background: rgba(255, 200, 0, 0.15) !important;
        border-color: rgba(255, 215, 0, 0.5) !important;
      }
      .sf-touch-btn.warp-tier-2 .sf-insitu-badge {
        background: rgba(255, 180, 0, 0.4);
        color: #ffe680;
        border-color: rgba(255, 215, 0, 0.8);
        box-shadow: 0 0 8px rgba(255, 215, 0, 0.6);
      }
      .sf-touch-btn.flagship-active {
        background: rgba(0, 255, 180, 0.12) !important;
        border-color: rgba(0, 255, 180, 0.4) !important;
      }
      .sf-touch-btn.flagship-active .sf-insitu-badge {
        color: #7affd4;
        border-color: rgba(0, 255, 180, 0.5);
      }

      /* Secondary Expandable Action Tray (Fluid Arc Island) */
      .sf-touch-more-tray {
        display: none;
        align-items: center;
        flex-wrap: wrap;
        justify-content: flex-end;
        max-width: min(290px, 78vw);
        box-sizing: border-box;
        gap: 8px;
        padding: 8px 12px;
        border-radius: 22px;
        background: rgba(10, 16, 26, 0.85) !important;
        border: 1px solid rgba(255, 255, 255, 0.16) !important;
        backdrop-filter: blur(24px) !important;
        -webkit-backdrop-filter: blur(24px) !important;
        box-shadow: 0 12px 36px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.16) !important;
        animation: sfTrayIn 0.25s cubic-bezier(0.16, 1, 0.3, 1) both;
      }
      .sf-touch-more-tray.open {
        display: flex;
      }
      .sf-touch-more-tray .sf-touch-btn {
        width: 44px !important;
        height: 44px !important;
        min-width: 44px !important;
        border-radius: 14px !important;
        background: rgba(255, 255, 255, 0.05) !important;
        border: 1px solid rgba(255, 255, 255, 0.1) !important;
        color: rgba(215, 235, 255, 0.9);
      }
      .sf-touch-more-tray .sf-touch-btn span.label {
        display: block !important;
        font-size: 8.5px;
        letter-spacing: 0.03em;
        opacity: 0.85;
        margin-top: 1px;
        font-family: inherit;
        white-space: nowrap;
      }
      .sf-touch-more-tray .sf-touch-btn .icon-wrap svg {
        width: 17px;
        height: 17px;
      }
      .sf-touch-more-tray .sf-touch-btn:active {
        background: rgba(255, 255, 255, 0.22) !important;
        color: #ffffff;
      }

      @keyframes sfTrayIn {
        from { opacity: 0; transform: translateY(12px) scale(0.94); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }

      /* Badges for unhatched planet cores */
      .sf-touch-core-badge {
        position: absolute;
        top: -3px;
        right: -3px;
        min-width: 15px;
        height: 15px;
        padding: 0 4px;
        border-radius: 8px;
        background: linear-gradient(135deg, #ffd700, #ff8c00);
        color: #050810;
        font-size: 9px;
        font-weight: 800;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        line-height: 15px;
        text-align: center;
        box-shadow: 0 0 8px rgba(255, 215, 0, 0.6);
        pointer-events: none;
        animation: sfBadgePulse 2s infinite ease-in-out;
      }
      .sf-more-core-dot {
        position: absolute;
        top: 5px;
        right: 5px;
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #ffd700;
        box-shadow: 0 0 6px #ffd700;
        pointer-events: none;
        animation: sfBadgePulse 2s infinite ease-in-out;
      }
      @keyframes sfBadgePulse {
        0%, 100% { transform: scale(1); box-shadow: 0 0 6px rgba(255, 215, 0, 0.5); }
        50% { transform: scale(1.18); box-shadow: 0 0 12px rgba(255, 215, 0, 0.95); }
      }
      .sf-touch-btn.has-cores {
        background: rgba(244, 208, 111, 0.14) !important;
        border-color: rgba(244, 208, 111, 0.52) !important;
        color: #fff2c6 !important;
        box-shadow: 0 0 14px rgba(244, 208, 111, 0.24) !important;
      }
      .sf-warp-hold-ring {
        position: fixed;
        left: 0;
        top: 0;
        width: 92px;
        height: 92px;
        margin-left: -46px;
        margin-top: -46px;
        pointer-events: none;
        z-index: 165;
        opacity: 0;
        transform: scale(0.76);
        transition: opacity 0.18s ease, transform 0.22s cubic-bezier(0.18, 0.89, 0.32, 1.28);
        will-change: transform, opacity;
      }
      .sf-warp-hold-ring.active {
        opacity: 1;
        transform: scale(1);
      }
      .sf-warp-hold-ring.stage-1 {
        transform: scale(1.08);
      }
      .sf-warp-hold-ring.stage-2 {
        transform: scale(1.22);
      }
      .sf-warp-hold-ring svg {
        width: 100%;
        height: 100%;
        transform: rotate(-90deg);
        overflow: visible;
      }
      .sf-warp-hold-ring .sf-wh-track {
        fill: none;
        stroke: rgba(230, 242, 255, 0.16);
        stroke-width: 2.2;
      }
      .sf-warp-hold-ring .sf-wh-arc {
        fill: none;
        stroke: #8fd8c0;
        stroke-width: 3;
        stroke-linecap: round;
        stroke-dasharray: 226.2;
        stroke-dashoffset: 226.2;
        transition: stroke 0.18s ease, stroke-dashoffset 0.28s linear;
      }
      .sf-warp-hold-ring.charging .sf-wh-arc {
        stroke-dashoffset: 113;
        transition: stroke 0.18s ease, stroke-dashoffset 0.32s linear;
      }
      .sf-warp-hold-ring.stage-1 .sf-wh-arc {
        stroke: #7ce8ff;
        stroke-dashoffset: 0;
        transition: stroke 0.16s ease, stroke-dashoffset 0.85s linear;
      }
      .sf-warp-hold-ring.stage-2 .sf-wh-arc {
        stroke: #f4d06f;
        stroke-dashoffset: 0;
        stroke-width: 3.6;
      }
      .sf-warp-hold-ring .sf-wh-tag {
        position: absolute;
        left: 50%;
        top: -22px;
        transform: translateX(-50%);
        font-family: "SFMono-Regular", Consolas, monospace;
        font-size: 9.5px;
        font-weight: 600;
        letter-spacing: 0.14em;
        white-space: nowrap;
        color: #dff4ff;
        text-shadow: 0 2px 8px rgba(0, 0, 0, 0.9);
      }
      .sf-warp-hold-ring.stage-2 .sf-wh-tag {
        color: #ffe28a;
      }
      .sf-onboard-pill {
        position: fixed;
        left: 50%;
        bottom: calc(max(env(safe-area-inset-bottom, 0px), 14px) + 138px);
        transform: translateX(-50%) translateY(8px);
        padding: 7px 14px;
        border-radius: 999px;
        background: rgba(8, 14, 24, 0.78);
        border: 1px solid rgba(244, 208, 111, 0.34);
        color: rgba(244, 235, 214, 0.94);
        font-size: 11px;
        letter-spacing: 0.08em;
        white-space: nowrap;
        pointer-events: none;
        opacity: 0;
        z-index: 90;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
        transition: opacity 0.45s ease, transform 0.45s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .sf-onboard-pill.show {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
      }
      @media (max-height: 520px) and (orientation: landscape) {
        .sf-onboard-pill {
          bottom: calc(max(env(safe-area-inset-bottom, 0px), 10px) + 84px);
          font-size: 10px;
          padding: 5px 12px;
        }
      }
      body.sf-modal-open .sf-onboard-pill,
      body.modal-open .sf-onboard-pill,
      body.sf-surface-active .sf-onboard-pill,
      body.sf-tray-open .sf-onboard-pill,
      body.cinema-mode .sf-onboard-pill,
      body:not(.flying) .sf-onboard-pill {
        opacity: 0 !important;
        visibility: hidden !important;
      }

      .sf-gamepad-badge {
        position: absolute;
        top: 24px;
        left: 50%;
        transform: translateX(-50%) translateY(-20px);
        padding: 6px 18px;
        border-radius: 20px;
        background: rgba(11, 17, 24, 0.75);
        border: 1px solid rgba(136, 192, 255, 0.45);
        color: #d6e8ff;
        font-family: "SFMono-Regular", Consolas, monospace;
        font-size: 11px;
        letter-spacing: 0.08em;
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.4s ease, transform 0.4s cubic-bezier(0.18, 0.89, 0.32, 1.28);
        z-index: 130;
        display: flex;
        align-items: center;
        gap: 8px;
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.4);
      }

      .sf-gamepad-badge.show {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
      }

      .sf-gamepad-badge .dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #00ff88;
        box-shadow: 0 0 8px #00ff88;
      }
    `;
    document.head.appendChild(style);
  }

  // --- Viewport-dependent touch geometry --------------------------------
  // Anything measured from innerWidth/innerHeight lives here, never in a
  // creation-time const: the phone can be turned while the HUD is mounted.
  function layoutTouch() {
    if (!joyBase || joyActive) return;   // a live drag keeps its own origin
    joyBase.style.left = Math.max(70, window.innerWidth * 0.14) + 'px';
    joyBase.style.top = (window.innerHeight - 100) + 'px';
  }
  window.addEventListener('resize', layoutTouch);
  // Android fires resize before innerWidth has flipped; the delayed pass is
  // the one that lands in the new orientation.
  window.addEventListener('orientationchange', () => {
    if (typeof resize === 'function') resize();
    layoutTouch();
    setTimeout(() => {
      if (typeof resize === 'function') resize();
      layoutTouch();
    }, 160);
  });

  // --- Build Virtual Touch HUD ---
  function createTouchHUD() {
    if (document.getElementById('starfield-touch-overlay')) return;
    setupLongPressSpeed();

    injectStyles();

    const overlay = document.createElement('div');
    overlay.id = 'starfield-touch-overlay';
    overlay.style.display = 'none'; // Initially hidden before flight begins

    // 1. Virtual Joystick Zone
    joyContainer = document.createElement('div');
    joyContainer.className = 'sf-touch-joy-zone';

    joyBase = document.createElement('div');
    joyBase.className = 'sf-touch-joy-base';

    joyKnob = document.createElement('div');
    joyKnob.className = 'sf-touch-joy-knob';

    joyBase.appendChild(joyKnob);
    // v139: the base is drawn in viewport coordinates - pointerdown copies
    // clientX/clientY straight into left/top. Nested in the 45vw x 55vh touch
    // zone it inherited that zone's offset (45% of the screen height), which
    // put the resting base below the screen and the knob far below the finger.
    // The zone still catches the gesture; only the artwork moves out.
    overlay.appendChild(joyContainer);
    overlay.appendChild(joyBase);

    layoutTouch();

    // 2. Quick Action Cluster
    actionCluster = document.createElement('div');
    actionCluster.className = 'sf-touch-cluster';

    // Vector SVG Icons for Flat Minimalist Mobile Touch UI
    const SVG_ICONS = {
      focus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M12 5V2M10 2h4"/></svg>',
      camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
      planet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="6"/><path d="M3.5 14.5c4-5 13-5 17 0M2.5 13c5-7 14-7 19 0"/></svg>',
      cockpit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 19 21 12 17 5 21 12 2"/></svg>',
      formation: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l4 7h-8zM6 14l3 6h-6zM18 14l3 6h-6z"/></svg>',
      codex: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20M4 19.5A2.5 2.5 0 0 0 6.5 22H20V2H6.5A2.5 2.5 0 0 0 4 4.5v15zM8 7h8M8 11h5"/></svg>',
      settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
      radar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9" stroke-dasharray="2 3"/><circle cx="12" cy="12" r="5"/><line x1="12" y1="12" x2="19" y2="5"/><circle cx="12" cy="12" r="2" fill="currentColor"/></svg>',
      warp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>',
      boost: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l7 10h-5v10h-4V12H5l7-10z"/></svg>'
    };

    // Secondary Expandable Action Tray (Hidden in normal state)
    const moreTray = document.createElement('div');
    moreTray.className = 'sf-touch-more-tray';
    moreTray.id = 'sf-touch-more-tray';
    const setMoreTrayOpen = (open) => {
      const next = !!open;
      moreTray.classList.toggle('open', next);
      if (document.body) document.body.classList.toggle('sf-tray-open', next);
      if (next && typeof window.__sfDismissMobileOnboard === 'function') {
        window.__sfDismissMobileOnboard('tray');
      }
    };
    window.__sfSetMoreTrayOpen = setMoreTrayOpen;

    const btnPlanet = createTouchButton(SVG_ICONS.planet, '星球', () => {
      if (window.StarfieldHatch && window.StarfieldHatch.openList) {
        window.StarfieldHatch.openList();
      }
      setMoreTrayOpen(false);
    });
    const btnSonar = createTouchButton(SVG_ICONS.radar, '声呐', () => {
      Engine.triggerSonar();
      setMoreTrayOpen(false);
    });
    const btnCockpit = createTouchButton(SVG_ICONS.cockpit, '旗舰', () => {
      Engine.toggleCockpit();
      setMoreTrayOpen(false);
    });
    const btnSettings = createTouchButton(SVG_ICONS.settings, '设置', () => {
      Engine.toggleSettings();
      setMoreTrayOpen(false);
    });
    const btnFocus = createTouchButton(SVG_ICONS.focus, '专注', () => {
      if (window.StarfieldFocusEngine) window.StarfieldFocusEngine.toggleDashboard();
      setMoreTrayOpen(false);
    });
    const btnRotate = createTouchButton('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 21h5v-5"/></svg>', '横/竖屏', () => {
      if (window.STARFIELD_ORIENTATION) window.STARFIELD_ORIENTATION.toggle();
      setMoreTrayOpen(false);
    });
    const btnCinema = createTouchButton('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8" stroke-dasharray="3 2"/><circle cx="12" cy="12" r="3.5"/></svg>', '视界', () => {
      if (window.StarfieldCinema) window.StarfieldCinema.toggle();
      setMoreTrayOpen(false);
    });
    btnCinema.id = 'sf-touch-cinema-btn';

    const btnUpgrades = createTouchButton('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 20 6.5 20 17.5 12 22 4 17.5 4 6.5"/><path d="M12 16V8M8.5 11.5L12 8l3.5 3.5"/></svg>', '工坊', () => {
      if (window.StarfieldAppShell && window.StarfieldAppShell.openPanel) window.StarfieldAppShell.openPanel('upgrades');
      else if (window.StarfieldShipUpgrades) window.StarfieldShipUpgrades.openModal();
      setMoreTrayOpen(false);
    });
    const btnHangarTouch = createTouchButton('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 19 9 12 22 5 9"/><line x1="5" y1="9" x2="19" y2="9"/></svg>', '折纸坞', () => {
      if (window.StarfieldAppShell && window.StarfieldAppShell.openPanel) window.StarfieldAppShell.openPanel('hangar');
      else if (typeof FleetCustomizer !== 'undefined') FleetCustomizer.open();
      setMoreTrayOpen(false);
    });
    const btnTunerTouch = createTouchButton('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 12h4l3-7 6 14 3-7h4"/></svg>', '破译', () => {
      if (window.StarfieldAppShell && window.StarfieldAppShell.openPanel) window.StarfieldAppShell.openPanel('tuner');
      else if (window.AnomalyScanner && window.AnomalyScanner.openTuner) window.AnomalyScanner.openTuner();
      setMoreTrayOpen(false);
    });
    const btnCodexTray = createTouchButton(SVG_ICONS.codex, '图鉴', () => {
      Engine.toggleCodex();
      setMoreTrayOpen(false);
    });
    const btnCam = createTouchButton(SVG_ICONS.camera, '视角', () => {
      Engine.toggleCamera();
      updateTouchInSituBadges();
    });
    const btnFormation = createTouchButton(SVG_ICONS.formation, '编队', () => {
      Engine.cycleFormation(1);
      updateTouchInSituBadges();
    });
    const btnExpedition = createTouchButton('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>', '远征', () => {
      if (window.SF_Expeditions && typeof window.SF_Expeditions.open === 'function') window.SF_Expeditions.open();
      else if (window.StarfieldDebrief && typeof window.StarfieldDebrief.show === 'function') window.StarfieldDebrief.show({ manual: true });
      setMoreTrayOpen(false);
    });
    moreTray.appendChild(btnPlanet);
    moreTray.appendChild(btnCam);
    moreTray.appendChild(btnFormation);
    moreTray.appendChild(btnCodexTray);
    moreTray.appendChild(btnExpedition);
    moreTray.appendChild(btnUpgrades);
    moreTray.appendChild(btnHangarTouch);
    moreTray.appendChild(btnSonar);
    moreTray.appendChild(btnTunerTouch);
    moreTray.appendChild(btnCockpit);
    moreTray.appendChild(btnCinema);
    moreTray.appendChild(btnFocus);
    moreTray.appendChild(btnRotate);
    moreTray.appendChild(btnSettings);
    actionCluster.appendChild(moreTray);

    // Primary Minimal Action Row (Build 224: ultra-slim 3-button capsule)
    const rowPrimary = document.createElement('div');
    rowPrimary.className = 'sf-touch-primary-row';

    // 1. Warp Gear Toggle Button (曲率)
    const btnWarp = createTouchButton(SVG_ICONS.warp, '曲率', () => {
      Engine.cycleWarp();
      updateTouchInSituBadges();
      if (window.__sfDismissMobileOnboard) window.__sfDismissMobileOnboard('warp');
    });

    // 4. Direct Star Core Hatch / Planetarium Button (星核直达 · 前 30 秒黄金钩子)
    const btnCoreQuick = createTouchButton(SVG_ICONS.planet, '星核', () => {
      if (window.__sfDismissMobileOnboard) window.__sfDismissMobileOnboard('core');
      const H = window.StarfieldHatch;
      if (H) {
        const cores = (typeof H.getUnopenedCores === 'function') ? H.getUnopenedCores() : 0;
        if (cores > 0 && typeof H.openNextCore === 'function') {
          triggerHaptic('medium');
          H.openNextCore();
          updateCoreBadges();
          return;
        }
        if (typeof H.openList === 'function') {
          H.openList();
          return;
        }
      }
      Engine.toggleCodex();
    });
    btnCoreQuick.id = 'sf-touch-core-quick';
    btnCoreQuick.classList.add('sf-touch-core-btn');

    // Real-Time In-situ Status Badge Updater (Dirty-checked)
    let _wBadgeEl = null, _cBadgeEl = null, _fBadgeEl = null;
    let _lastGear = -1, _lastCockpit = null, _lastFormIdx = -1;
    const updateTouchInSituBadges = () => {
      const S = window.Starfield;
      const gear = (S && typeof S.getWarpGear === 'function') ? S.getWarpGear() : 0;
      if (gear !== _lastGear) {
        _lastGear = gear;
        if (!_wBadgeEl) {
          _wBadgeEl = btnWarp.querySelector('.sf-insitu-badge') || document.createElement('span');
          _wBadgeEl.className = 'sf-insitu-badge';
          if (!_wBadgeEl.parentNode) btnWarp.appendChild(_wBadgeEl);
        }
        btnWarp.classList.remove('warp-tier-0', 'warp-tier-1', 'warp-tier-2');
        btnWarp.classList.add(`warp-tier-${gear}`);
        _wBadgeEl.textContent = gear === 0 ? '1x' : gear === 1 ? '5x' : '15x';
      }

      const isCockpit = !!(S && typeof S.isCockpit === 'function' && S.isCockpit());
      if (isCockpit !== _lastCockpit) {
        _lastCockpit = isCockpit;
        if (!_cBadgeEl) {
          _cBadgeEl = btnCam.querySelector('.sf-insitu-badge') || document.createElement('span');
          _cBadgeEl.className = 'sf-insitu-badge';
          if (!_cBadgeEl.parentNode) btnCam.appendChild(_cBadgeEl);
        }
        btnCam.classList.toggle('flagship-active', isCockpit);
        _cBadgeEl.textContent = isCockpit ? 'FLAG' : 'AUTO';
      }

      const fIdx = (window.FleetFormations && typeof window.FleetFormations.currentFormation !== 'undefined') ? window.FleetFormations.currentFormation : 0;
      if (fIdx !== _lastFormIdx) {
        _lastFormIdx = fIdx;
        if (!_fBadgeEl) {
          _fBadgeEl = btnFormation.querySelector('.sf-insitu-badge') || document.createElement('span');
          _fBadgeEl.className = 'sf-insitu-badge';
          if (!_fBadgeEl.parentNode) btnFormation.appendChild(_fBadgeEl);
        }
        _fBadgeEl.textContent = `F${fIdx + 1}`;
      }
    };
    window.updateTouchInSituBadges = updateTouchInSituBadges;

    // 5. More Functions Toggle Button (⋯)
    const btnMore = document.createElement('button');
    btnMore.className = 'sf-touch-btn more';
    btnMore.setAttribute('aria-label', '更多选项');
    btnMore.setAttribute('title', '更多选项');
    btnMore.innerHTML = `<span class="icon-wrap"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="1.5"/><circle cx="6" cy="12" r="1.5"/><circle cx="18" cy="12" r="1.5"/></svg></span><span class="label">更多</span>`;

    // Unopened planetary cores badges updater (syncs primary quick-core, tray planet & more dot)
    const updateCoreBadges = () => {
      const cores = (window.StarfieldHatch && window.StarfieldHatch.getUnopenedCores) ? window.StarfieldHatch.getUnopenedCores() : 0;
      const syncCoreBadgeOn = (btn) => {
        if (!btn) return;
        let b = btn.querySelector('.sf-touch-core-badge');
        if (cores > 0) {
          if (!b) {
            b = document.createElement('span');
            b.className = 'sf-touch-core-badge';
            btn.appendChild(b);
          }
          b.textContent = cores > 99 ? '99+' : String(cores);
        } else if (b) {
          b.remove();
        }
      };
      syncCoreBadgeOn(btnPlanet);
      syncCoreBadgeOn(btnCoreQuick);
      let cInsitu = btnCoreQuick.querySelector('.sf-insitu-badge');
      if (!cInsitu) {
        cInsitu = document.createElement('span');
        cInsitu.className = 'sf-insitu-badge';
        btnCoreQuick.appendChild(cInsitu);
      }
      cInsitu.textContent = cores > 0 ? '星核' : '天象';
      btnCoreQuick.classList.toggle('has-cores', cores > 0);
      btnCoreQuick.setAttribute('aria-label', cores > 0 ? `孵化星核 (${cores})` : '星球图鉴');
      btnCoreQuick.setAttribute('title', cores > 0 ? `点亮星核 (${cores})` : '星球图鉴');

      let mDot = btnMore.querySelector('.sf-more-core-dot');
      if (cores > 0) {
        if (!mDot) {
          mDot = document.createElement('span');
          mDot.className = 'sf-more-core-dot';
          btnMore.appendChild(mDot);
        }
      } else if (mDot) {
        mDot.remove();
      }
    };
    window.updateCoreBadges = updateCoreBadges;
    window.addEventListener('storage', updateCoreBadges);

    let moreHandled = false;
    const toggleMore = () => {
      updateCoreBadges();
      setMoreTrayOpen(!moreTray.classList.contains('open'));
      triggerHaptic(15);
    };
    btnMore.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      moreHandled = true;
      btnMore.classList.add('active');
      toggleMore();
      setTimeout(() => { moreHandled = false; }, 300);
    });
    btnMore.addEventListener('pointerup', () => btnMore.classList.remove('active'));
    btnMore.addEventListener('pointercancel', () => btnMore.classList.remove('active'));
    btnMore.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!moreHandled) {
        toggleMore();
      }
    });

    // Close more tray if clicked anywhere else
    document.addEventListener('pointerdown', (e) => {
      if (!actionCluster.contains(e.target)) {
        setMoreTrayOpen(false);
      }
    });

    rowPrimary.appendChild(btnWarp);
    rowPrimary.appendChild(btnCoreQuick);
    rowPrimary.appendChild(btnMore);
    updateCoreBadges();

    actionCluster.appendChild(rowPrimary);
    overlay.appendChild(actionCluster);

    // 3. Gamepad Status Badge
    gamepadBadge = document.createElement('div');
    gamepadBadge.className = 'sf-gamepad-badge';
    gamepadBadge.innerHTML = `<i class="dot"></i><span id="sf-gp-name">GAMEPAD CONNECTED</span>`;
    overlay.appendChild(gamepadBadge);

    document.body.appendChild(overlay);

    // Bind Touch Events on Joystick
    setupJoystickEvents();

    // Bind Pinch-to-Zoom on Document/Canvas
    setupPinchZoomEvents();
  }

  function createTouchButton(iconSvg, label, callback) {
    const btn = document.createElement('button');
    btn.className = 'sf-touch-btn';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.innerHTML = `<span class="icon-wrap">${iconSvg}</span><span class="label">${label}</span>`;
    let handledByPointer = false;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handledByPointer = true;
      btn.classList.add('active');
      triggerHaptic(15);
      callback();
      setTimeout(() => { handledByPointer = false; }, 300);
    });
    btn.addEventListener('pointerup', () => btn.classList.remove('active'));
    btn.addEventListener('pointercancel', () => btn.classList.remove('active'));
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!handledByPointer) {
        callback();
      }
    });
    return btn;
  }

  // --- Virtual Joystick Touch Event Handlers ---
  function setupJoystickEvents() {
    if (!joyContainer) return;

    joyContainer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (joyActive) return;

      if (!Engine.isFlightStarted()) {
        Engine.beginFlight();
      }

      joyActive = true;
      joyTouchId = e.pointerId;
      try { joyContainer.setPointerCapture(e.pointerId); } catch (_) {}

      // Reposition base dynamically at touch start point
      joyOrigin.x = e.clientX;
      joyOrigin.y = e.clientY;
      joyBase.style.left = joyOrigin.x + 'px';
      joyBase.style.top = joyOrigin.y + 'px';
      joyBase.style.opacity = '0.92';
      joyBase.classList.add('active');
      joyKnob.classList.remove('spring-return');

      updateJoystick(e.clientX, e.clientY);
      triggerHaptic('tick');
      if (window.__sfDismissMobileOnboard) window.__sfDismissMobileOnboard('steer');
    });

    joyContainer.addEventListener('pointermove', (e) => {
      if (!joyActive || e.pointerId !== joyTouchId) return;
      e.preventDefault();
      updateJoystick(e.clientX, e.clientY);
    });

    const releaseJoystick = (e) => {
      if (!joyActive || (e && e.pointerId !== joyTouchId)) return;
      joyActive = false;
      joyTouchId = null;

      // Spring-damper return to center
      joyKnob.classList.add('spring-return');
      joyKnob.style.transform = 'translate(-50%, -50%)';
      joyBase.classList.remove('active');
      joyBase.style.opacity = '0';

      targetSteerX = 0;
      targetSteerY = 0;
    };

    joyContainer.addEventListener('pointerup', releaseJoystick);
    joyContainer.addEventListener('pointercancel', releaseJoystick);
    joyContainer.addEventListener('lostpointercapture', releaseJoystick);
  }

  function updateJoystick(clientX, clientY) {
    const dx = clientX - joyOrigin.x;
    const dy = clientY - joyOrigin.y;
    const dist = Math.hypot(dx, dy);

    let clampedDist = dist;
    let normX = 0;
    let normY = 0;

    if (dist > 0) {
      clampedDist = Math.min(dist, STICK_MAX_RADIUS);
      normX = (dx / dist) * (clampedDist / STICK_MAX_RADIUS);
      normY = (dy / dist) * (clampedDist / STICK_MAX_RADIUS);
    }

    const knobX = (dx / (dist || 1)) * clampedDist;
    const knobY = (dy / (dist || 1)) * clampedDist;

    joyKnob.style.transform = `translate(calc(-50% + ${knobX.toFixed(1)}px), calc(-50% + ${knobY.toFixed(1)}px))`;

    targetSteerX = normX;
    targetSteerY = normY;
  }

  // --- Press and hold to fast-forward ---------------------------------------
  // Finger-tip radial charge ring + tiered haptics + audio/FOV snap-back:
  // 320 ms to 5x, another 850 ms to 15x, release smoothly back to 1x cruise.
  function setupLongPressSpeed() {
    let t1 = 0, t2 = 0, stage = 0, holdPtrId = null;
    let startX = 0, startY = 0;
    let ring = document.getElementById('sf-warp-hold-ring');
    if (!ring) {
      ring = document.createElement('div');
      ring.id = 'sf-warp-hold-ring';
      ring.className = 'sf-warp-hold-ring';
      ring.setAttribute('aria-hidden', 'true');
      ring.innerHTML =
        '<div class="sf-wh-tag">HOLD WARP</div>' +
        '<svg viewBox="0 0 80 80"><circle class="sf-wh-track" cx="40" cy="40" r="36"/><circle class="sf-wh-arc" cx="40" cy="40" r="36"/></svg>';
      document.body.appendChild(ring);
    }
    const tagEl = ring.querySelector('.sf-wh-tag');
    const showRing = (x, y) => {
      ring.style.left = Math.round(x) + 'px';
      ring.style.top = Math.round(y) + 'px';
      ring.classList.remove('stage-1', 'stage-2', 'charging');
      if (tagEl) tagEl.textContent = 'WARP CHARGE';
      ring.classList.add('active');
      void ring.offsetWidth;
      ring.classList.add('charging');
    };
    const hideRing = () => {
      ring.classList.remove('active', 'charging', 'stage-1', 'stage-2');
    };
    const gear = (i) => {
      const S = window.Starfield;
      if (!S || !S.setWarpGear) return;
      S.setWarpGear(i);
      if (i === 1) {
        ring.classList.remove('charging', 'stage-2');
        ring.classList.add('stage-1');
        if (tagEl) tagEl.textContent = '5× WARP';
        triggerHaptic('warp1');
        if (window.StarfieldTrauma) window.StarfieldTrauma.bump('small');
        if (window.StarfieldCinematicFX) window.StarfieldCinematicFX.triggerBurst(0.45, '124,232,255');
        if (window.StarfieldFlightAudio && window.StarfieldFlightAudio.playWarpShift) window.StarfieldFlightAudio.playWarpShift(1);
        if (window.__sfDismissMobileOnboard) window.__sfDismissMobileOnboard('hold_warp');
      } else if (i === 2) {
        ring.classList.remove('charging', 'stage-1');
        ring.classList.add('stage-2');
        if (tagEl) tagEl.textContent = '15× HYPER';
        triggerHaptic('warp2');
        if (window.StarfieldHitStop) window.StarfieldHitStop.trigger(48, 0.15);
        if (window.StarfieldTrauma) window.StarfieldTrauma.bump('medium');
        if (window.StarfieldCinematicFX) window.StarfieldCinematicFX.triggerBurst(0.95, '244,208,111');
        if (window.StarfieldFlightAudio && window.StarfieldFlightAudio.playWarpShift) window.StarfieldFlightAudio.playWarpShift(2);
      } else {
        triggerHaptic('tick');
        if (window.StarfieldFlightAudio && window.StarfieldFlightAudio.playWarpShift) window.StarfieldFlightAudio.playWarpShift(0);
      }
    };
    const clear = () => { if (t1) clearTimeout(t1); if (t2) clearTimeout(t2); t1 = t2 = 0; };
    const down = (e) => {
      if (!e.isPrimary) return;
      if ((typeof currentMode !== 'undefined' && currentMode !== 'cruise') || (window.currentMode && window.currentMode !== 'cruise')) return;
      if (document.body && (document.body.classList.contains('sf-modal-open') || document.body.classList.contains('modal-open') || document.body.classList.contains('sf-surface-active'))) return;
      const t = e.target;
      if (t && t.closest && t.closest('button, .sf-touch-joy-zone, .sf-touch-cluster, .sf-touch-more-tray, #settings-drawer, #codex-modal, #sf-contract-hud, #sf-descent-btn, #sf-sonar-capsule, #sf-hatch, #sf-hatch-list, #sf-deep-choice, #sf-tactical-capsule, #sf-pilot-telemetry-bar, #sf-surface-ui, #hangar-modal, #sf-upgrades-modal, #sf-focus-modal, #photo-mode')) return;
      if (!Engine.isFlightStarted || !Engine.isFlightStarted()) return;
      holdPtrId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      stage = 0;
      showRing(startX, startY);
      t1 = setTimeout(() => {
        stage = 1; gear(1);
        t2 = setTimeout(() => { stage = 2; gear(2); }, 850);
      }, 320);
    };
    const move = (e) => {
      if (!e.isPrimary || (holdPtrId !== null && e.pointerId !== holdPtrId)) return;
      if (stage === 0 && (t1 || t2)) {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > 16) {
          clear();
          hideRing();
          holdPtrId = null;
        }
      } else if (stage > 0) {
        ring.style.left = Math.round(e.clientX) + 'px';
        ring.style.top = Math.round(e.clientY) + 'px';
      }
    };
    const up = (e) => {
      if (e && !e.isPrimary) return;
      clear();
      hideRing();
      holdPtrId = null;
      if (stage > 0) gear(0);
      stage = 0;
    };
    window.addEventListener('pointerdown', down, { passive: true });
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up, { passive: true });
    window.addEventListener('pointercancel', up, { passive: true });
  }

  // --- First-30s Non-Blocking Mobile Gesture Micro-Guide ---
  (function setupMobileOnboardGuide() {
    const KEY = 'sf_mob_onboard_v1';
    let pill = null;
    let showTimer = 0;
    let autoHideTimer = 0;
    let dismissed = false;
    try { dismissed = localStorage.getItem(KEY) === '1'; } catch (_) {}

    const dismiss = (reason) => {
      if (dismissed && !pill) return;
      dismissed = true;
      if (showTimer) { clearTimeout(showTimer); showTimer = 0; }
      if (autoHideTimer) { clearTimeout(autoHideTimer); autoHideTimer = 0; }
      try { localStorage.setItem(KEY, '1'); } catch (_) {}
      if (pill) {
        pill.classList.remove('show');
        pill.style.opacity = '0';
        pill.style.visibility = 'hidden';
        const p = pill;
        pill = null;
        setTimeout(() => { try { p.remove(); } catch (_) {} }, 180);
      }
    };

    const schedule = () => {
      if (dismissed) return;
      const isMob = (window.matchMedia && window.matchMedia('(max-width: 900px), (pointer: coarse)').matches);
      if (!isMob) return;
      if (showTimer) clearTimeout(showTimer);
      showTimer = setTimeout(() => {
        if (dismissed) return;
        const mt = document.getElementById('sf-touch-more-tray');
        if (mt && mt.classList.contains('open')) return;
        if (document.body && (document.body.classList.contains('sf-modal-open') || document.body.classList.contains('sf-surface-active') || document.body.classList.contains('sf-tray-open'))) return;
        pill = document.getElementById('sf-mob-onboard-pill');
        if (!pill) {
          pill = document.createElement('div');
          pill.id = 'sf-mob-onboard-pill';
          pill.className = 'sf-onboard-pill';
          pill.setAttribute('aria-live', 'polite');
          pill.textContent = '滑屏转向 · 长按加速';
          document.body.appendChild(pill);
        }
        requestAnimationFrame(() => { if (pill) pill.classList.add('show'); });
        autoHideTimer = setTimeout(() => dismiss('timeout'), 3200);
      }, 2400);
    };

    window.__sfScheduleMobileOnboard = schedule;
    window.__sfDismissMobileOnboard = dismiss;
  })();

  // --- Two-Finger Pinch-to-Zoom Handler ---
  function setupPinchZoomEvents() {
    window.addEventListener('touchstart', (e) => {
      if ((typeof currentMode !== 'undefined' && currentMode !== 'cruise') || (window.currentMode && window.currentMode !== 'cruise')) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
      }

      if (activeTouches.size === 2) {
        const pts = Array.from(activeTouches.values());
        initialPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        lastPinchDist = initialPinchDist;
      }
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
      if ((typeof currentMode !== 'undefined' && currentMode !== 'cruise') || (window.currentMode && window.currentMode !== 'cruise')) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (activeTouches.has(t.identifier)) {
          activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
        }
      }

      if (activeTouches.size >= 2) {
        const pts = Array.from(activeTouches.values());
        const curDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);

        if (lastPinchDist > 0 && Math.abs(curDist - lastPinchDist) > 3) {
          const factor = curDist / lastPinchDist;
          Engine.zoomCamera(factor);
          lastPinchDist = curDist;
        }
      }
    }, { passive: true });

    const removeTouches = (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        activeTouches.delete(e.changedTouches[i].identifier);
      }
      if (activeTouches.size < 2) {
        initialPinchDist = 0;
        lastPinchDist = 0;
      }
    };

    window.addEventListener('touchend', removeTouches, { passive: true });
    window.addEventListener('touchcancel', removeTouches, { passive: true });
  }

  // --- Gamepad Connection Notification ---
  function showGamepadToast(name) {
    if (!gamepadBadge) return;
    const txt = document.getElementById('sf-gp-name');
    if (txt) txt.textContent = `[CONTROLLER] ${name || 'GAMEPAD'} CONNECTED`;
    gamepadBadge.classList.add('show');
    setTimeout(() => {
      if (gamepadBadge) gamepadBadge.classList.remove('show');
    }, 3800);
  }

  // --- Gamepad Main Polling & Processing Loop (Zero idle spin when disconnected) ---
  let _cachedTouchOverlay = null, _lastTouchOverlayShow = null, _gpPollTick = 0;
  function pollGamepad(now) {
    if (document.hidden) return;
    const touchOverlay = _cachedTouchOverlay || (_cachedTouchOverlay = document.getElementById('starfield-touch-overlay'));
    if ((typeof currentMode !== 'undefined' && currentMode !== 'cruise') || (window.currentMode && window.currentMode !== 'cruise')) {
      if (touchOverlay && _lastTouchOverlayShow !== false) {
        _lastTouchOverlayShow = false;
        touchOverlay.style.display = 'none';
      }
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;

    // --- Steering smoothing runs every frame, including touch-only devices without a gamepad ---
    const smoothFactor = Math.min(1.0, dt * 8.5);
    steerX += (targetSteerX - steerX) * smoothFactor;
    steerY += (targetSteerY - steerY) * smoothFactor;

    if (Math.abs(steerX) > 0.001 || Math.abs(steerY) > 0.001 || joyActive) {
      Engine.applySteer(steerX, steerY);
    }

    // Manage Touch HUD visibility lifecycle (dirty-checked; reuses per-frame modal state)
    if (touchOverlay) {
      const flightActive = Engine.isFlightStarted();
      const modalOpen = (window._frameModalOpen !== undefined) ? window._frameModalOpen : Engine.isModalOpen();
      const focusRunning = !!(window.StarfieldFocusEngine && window.StarfieldFocusEngine.state === 'RUNNING');
      const shouldShow = !!(isTouchCapable && flightActive && !modalOpen && !focusRunning);
      if (_lastTouchOverlayShow !== shouldShow) {
        _lastTouchOverlayShow = shouldShow;
        touchOverlay.style.display = shouldShow ? 'block' : 'none';
      }
    }

    // Only call navigator.getGamepads() every frame when connected, or once every 60 frames to probe
    _gpPollTick = (_gpPollTick + 1) % 60;
    if (!gamepadConnected && _gpPollTick !== 0) return;

    const gamepads = (navigator.getGamepads ? navigator.getGamepads() : []) || [];
    let pad = null;

    for (let i = 0; i < gamepads.length; i++) {
      if (gamepads[i] && gamepads[i].connected) {
        pad = gamepads[i];
        activeGamepadIndex = i;
        break;
      }
    }

    if (pad) {
      if (!gamepadConnected) {
        gamepadConnected = true;
        let padTitle = 'STANDARD CONTROLLER';
        if (pad.id.includes('045e') || pad.id.toLowerCase().includes('xbox')) padTitle = 'XBOX CONTROLLER';
        else if (pad.id.includes('054c') || pad.id.toLowerCase().includes('dualsense') || pad.id.toLowerCase().includes('wireless controller')) padTitle = 'PLAYSTATION CONTROLLER';
        showGamepadToast(padTitle);
        playRumble(pad, { duration: 180, weakMagnitude: 0.5, strongMagnitude: 0.5 });
      }

      // --- 1. Left Stick: Flight Steering ---
      let lx = pad.axes[0] || 0;
      let ly = pad.axes[1] || 0;
      const lmag = Math.hypot(lx, ly);

      if (lmag < DEADZONE_LEFT) {
        lx = 0;
        ly = 0;
      } else {
        const factor = (lmag - DEADZONE_LEFT) / (1 - DEADZONE_LEFT);
        lx = (lx / lmag) * factor;
        ly = (ly / lmag) * factor;
      }

      // If virtual touch joystick isn't overriding, use gamepad left stick
      if (!joyActive) {
        targetSteerX = lx;
        targetSteerY = ly;
      }

      // --- 2. Right Stick: Free Camera Rotation ---
      let rx = pad.axes[2] || 0;
      let ry = pad.axes[3] || 0;
      const rmag = Math.hypot(rx, ry);

      if (rmag > DEADZONE_RIGHT) {
        const factor = (rmag - DEADZONE_RIGHT) / (1 - DEADZONE_RIGHT);
        const dyaw = (rx / rmag) * factor * CAMERA_YAW_SPEED * dt;
        const dpitch = (ry / rmag) * factor * CAMERA_PITCH_SPEED * dt;
        Engine.rotateCamera(dyaw, dpitch);
      }

      // --- 3. Buttons & Triggers ---
      const buttons = pad.buttons || [];
      const isPressed = (idx) => buttons[idx] && (buttons[idx].pressed || buttons[idx].value > 0.5);
      const isJustPressed = (idx) => isPressed(idx) && !prevButtons[idx];

      // South Button A (buttons[0]): Slingshot Boost / Warp Burst
      if (isJustPressed(0)) {
        if (!Engine.isFlightStarted()) {
          Engine.beginFlight();
        } else {
          Engine.slingshotBoost();
          Engine.setWarpHold(true);
          playRumble(pad, { duration: 250, strongMagnitude: 0.85, weakMagnitude: 0.6 });
        }
      } else if (!isPressed(0) && prevButtons[0]) {
        Engine.setWarpHold(false);
      }

      // East Button B (buttons[1]): Close Modal / Back
      if (isJustPressed(1)) {
        Engine.closeModal();
      }

      // West Button X (buttons[2]): Toggle Deep Space Photo Mode ('P')
      if (isJustPressed(2)) {
        Engine.togglePhoto();
      }

      // North Button Y (buttons[3]): Toggle Codex ('Tab' / 'J')
      if (isJustPressed(3)) {
        Engine.toggleCodex();
      }

      // Triggers & Bumpers: Throttle Speed Up / Slow Down
      // LB (buttons[4]) or LT (buttons[6]): Slow Down
      if (isJustPressed(4) || isJustPressed(6)) {
        Engine.throttleDown();
        playRumble(pad, { duration: 120, weakMagnitude: 0.4, strongMagnitude: 0.2 });
      }

      // RB (buttons[5]) or RT (buttons[7]): Speed Up
      if (isJustPressed(5) || isJustPressed(7)) {
        Engine.throttleUp();
        playRumble(pad, { duration: 140, weakMagnitude: 0.5, strongMagnitude: 0.4 });
      }

      // Start / Menu Button (buttons[9]): System Settings ('ESC')
      if (isJustPressed(9)) {
        if (!Engine.isFlightStarted()) {
          Engine.beginFlight();
        } else {
          Engine.toggleSettings();
        }
      }

      // D-Pad Up (buttons[12]): Toggle Cockpit View ('V')
      if (isJustPressed(12)) {
        Engine.toggleCockpit();
        playRumble(pad, { duration: 80, weakMagnitude: 0.3, strongMagnitude: 0.2 });
      }

      // D-Pad Down (buttons[13]): Toggle Director Camera ('C')
      if (isJustPressed(13)) {
        Engine.toggleCamera();
        playRumble(pad, { duration: 80, weakMagnitude: 0.3, strongMagnitude: 0.2 });
      }

      // D-Pad Left (buttons[14]): Cycle Formations backward
      if (isJustPressed(14)) {
        Engine.cycleFormation(-1);
        playRumble(pad, { duration: 100, weakMagnitude: 0.3, strongMagnitude: 0.3 });
      }

      // D-Pad Right (buttons[15]): Cycle Formations forward
      if (isJustPressed(15)) {
        Engine.cycleFormation(1);
        playRumble(pad, { duration: 100, weakMagnitude: 0.3, strongMagnitude: 0.3 });
      }

      // --- 4. Haptic Vibration Event Triggers ---
      // Slingshot Surge Rumble
      const curSurge = Engine.isSlingshotSurge();
      if (curSurge && !prevSurge) {
        playRumble(pad, { duration: 650, strongMagnitude: 0.9, weakMagnitude: 0.95 });
      }
      prevSurge = curSurge;

      // Wormhole Passing Rumble
      const curGateT = Engine.getGateT();
      if (curGateT >= 3.0 && prevGateT < 3.0) {
        playRumble(pad, { duration: 850, strongMagnitude: 1.0, weakMagnitude: 0.75 });
      }
      prevGateT = curGateT;

      // Black Hole Event Horizon Skimming Rumble
      const curCapturePhase = Engine.getCapturePhase();
      if (curCapturePhase > 0 && prevCapturePhase === 0) {
        playRumble(pad, { duration: 700, strongMagnitude: 0.85, weakMagnitude: 0.45 });
      }
      prevCapturePhase = curCapturePhase;

      // Update button edge history
      prevButtons = buttons.map(b => b.pressed || b.value > 0.5);
    } else {
      if (gamepadConnected) {
        gamepadConnected = false;
        activeGamepadIndex = -1;
      }
    }


    // Driven via main engine tick
  }
  window.pollGamepad = pollGamepad;

  // --- Gamepad Connection Events ---
  function setupGamepadEvents() {
    window.addEventListener('gamepadconnected', (e) => {
      const gp = e.gamepad || (navigator.getGamepads ? navigator.getGamepads()[0] : null);
      if (gp) {
        activeGamepadIndex = gp.index || 0;
        gamepadConnected = true;
        showGamepadToast(gp.id);
      }
    });

    window.addEventListener('gamepaddisconnected', (e) => {
      const gp = e.gamepad;
      if (!gp || activeGamepadIndex === gp.index) {
        activeGamepadIndex = -1;
        gamepadConnected = false;
        targetSteerX = 0;
        targetSteerY = 0;
      }
    });
  }

  // --- Auto Detection for Touch ---
  function detectTouch() {
    isTouchCapable = (
      ('ontouchstart' in window) ||
      (navigator.maxTouchPoints > 0) ||
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches)
    );

    if (isTouchCapable) {
      createTouchHUD();
      touchHudVisible = true;
    } else {
      // First touch listener: reveal HUD dynamically if user touches screen
      const onFirstTouch = () => {
        isTouchCapable = true;
        createTouchHUD();
        touchHudVisible = true;
        window.removeEventListener('touchstart', onFirstTouch);
      };
      window.addEventListener('touchstart', onFirstTouch, { passive: true, once: true });
    }
  }

  // --- Public Interface ---
  const GamepadTouchControls = {
    version: '1.0.0',

    init(options = {}) {
      if (isInitialized) return this;

      detectTouch();
      setupGamepadEvents();

      lastFrameTime = performance.now();
      isInitialized = true;
      return this;
    },

    destroy() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      const overlay = document.getElementById('starfield-touch-overlay');
      if (overlay) overlay.remove();
      const style = document.getElementById('starfield-gamepad-touch-styles');
      if (style) style.remove();
      isInitialized = false;
    },

    isInitialized() {
      return isInitialized;
    },

    isTouchDevice() {
      return isTouchCapable;
    },

    isGamepadConnected() {
      return gamepadConnected;
    },

    getGamepadState() {
      return {
        connected: gamepadConnected,
        index: activeGamepadIndex,
        steerX,
        steerY
      };
    },

    getTouchState() {
      return {
        capable: isTouchCapable,
        hudVisible: touchHudVisible,
        joyActive,
        joyOffset: { ...joyOffset }
      };
    },

    simulateTouchSteer(sx, sy) {
      targetSteerX = Math.max(-1, Math.min(1, sx));
      targetSteerY = Math.max(-1, Math.min(1, sy));
      Engine.applySteer(targetSteerX, targetSteerY);
    },

    simulatePinchZoom(factor) {
      Engine.zoomCamera(factor);
    },

    playRumble(effectType = 'dual-rumble', params = {}) {
      const gamepads = (navigator.getGamepads ? navigator.getGamepads() : []) || [];
      const pad = gamepads[activeGamepadIndex] || gamepads[0];
      if (pad) {
        playRumble(pad, params);
      }
    },

    setTouchControlsVisible(visible) {
      const overlay = document.getElementById('starfield-touch-overlay');
      if (overlay) {
        overlay.style.display = visible ? '' : 'none';
        touchHudVisible = visible;
      }
    }
  };

  // Expose to window
  window.GamepadTouchControls = GamepadTouchControls;

  // Auto-initialize when ready
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    GamepadTouchControls.init();
  } else {
    window.addEventListener('DOMContentLoaded', () => GamepadTouchControls.init());
  }

})(typeof window !== 'undefined' ? window : this);

