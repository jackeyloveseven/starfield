/**
 * Browser harness for the M4 audio verifier.
 *
 * Compiled by build.mjs to verify/harness.js and loaded by verify/page.html.
 * It drives the real soundscape graph through offline renders plus a realtime
 * lifecycle / node-leak pass.
 */

import { FlightSoundscape, AudioMaster } from '../dist/index.js';
import {
  SR,
  compressorReport,
  renderNormal,
  renderMute,
  renderClipping,
  renderBurst,
} from './scenarios.js';

const pageErrors           = [];
let live                          = null;
let gestureFired = false;

/** Independent node census: wraps BaseAudioContext factory methods. */
                          
                  
                      
 
const globalCounters                 = { created: 0, compressors: 0 };
let instrumented = false;

function instrumentBaseAudioContext()          {
  const g = globalThis                                                                            ;
  const ctor = g.BaseAudioContext;
  if (!ctor || !ctor.prototype) return false;
  const proto = ctor.prototype;
  const names = [
    'createGain',
    'createOscillator',
    'createBiquadFilter',
    'createDelay',
    'createDynamicsCompressor',
    'createAnalyser',
    'createBufferSource',
  ];
  for (const name of names) {
    const original = proto[name]                                                                ;
    if (typeof original !== 'function') continue;
    if ((original                                           ).__instrumented) continue;
    const wrapped = function (               ...args           )          {
      globalCounters.created += 1;
      if (name === 'createDynamicsCompressor') globalCounters.compressors += 1;
      return original.apply(this, args);
    };
    (wrapped                                           ).__instrumented = true;
    proto[name] = wrapped;
  }
  instrumented = true;
  return true;
}

if (typeof window !== 'undefined') {
  window.addEventListener('error', (event            ) => {
    pageErrors.push(String(event.message || 'error'));
  });
  window.addEventListener('unhandledrejection', (event                       ) => {
    pageErrors.push('unhandledrejection: ' + String(event.reason));
  });
}

function describe(error         )         {
  if (error instanceof Error) return error.name + ': ' + error.message;
  return String(error);
}

function wait(ms        )                {
  return new Promise      ((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function prepareLive()                          {
  if (!live) {
    live = new FlightSoundscape({});
    live.engine.onUnlock(() => {
      gestureFired = true;
    });
  }
  const diag = live.engine.diagnostics();
  return {
    initialState: diag.state,
    gestureBound: diag.gestureBound,
    unlockAttempts: diag.unlockAttempts,
    busCount: Object.keys(live.master.diagnostics().buses).length,
    hasCompressor: live.master.compressor !== null,
    compressor: compressorReport(live),
  };
}

export async function afterGesture()                                   {
  if (!live) prepareLive();
  const sf = live                    ;
  const unlocked = await sf.engine.unlock();
  const diag = sf.engine.diagnostics();
  return {
    unlocked,
    gestureFired,
    state: diag.state,
    gestureBound: diag.gestureBound,
    unlockAttempts: diag.unlockAttempts,
  };
}

export async function liveChecks()                                   {
  const sf = live;
  if (!sf) throw new Error('liveChecks: prepareLive() must run first');
  const state = sf.engine.state;
  const t0 = sf.engine.now();
  await wait(260);
  const clockAdvance = sf.engine.now() - t0;

  const suspendedWorked = await sf.engine.suspend();
  const suspendedState = sf.engine.state;
  let assertThrew = false;
  try {
    sf.engine.assertRunning('suspend probe');
  } catch (error) {
    assertThrew = true;
  }
  const resumed = await sf.engine.resume();
  const resumedState = sf.engine.state;

  const baseline = sf.engine.diagnostics();
  const globalBeforeToggles = globalCounters.created;
  for (let i = 0; i < 100; i += 1) {
    sf.setForeground(i % 2 === 0);
  }
  const globalToggleCreatedDelta = globalCounters.created - globalBeforeToggles;
  const afterToggles = sf.engine.diagnostics();
  const toggleCreatedDelta = afterToggles.created - baseline.created;
  const toggleLiveDelta = afterToggles.live - baseline.live;

  await wait(210);
  const muteTarget = sf.master.targetMasterGain;
  const muteGain = sf.master.masterGain.gain.value;
  const mutedForeground = sf.master.diagnostics().foreground;

  sf.setForeground(true);
  await wait(90);
  const unmutedGain = sf.master.masterGain.gain.value;

  const sliderMath = {
    sliderHalf: AudioMaster.sliderToGain(0.5),
    dbQuarter: AudioMaster.gainToDb(0.25),
  };
  sf.setBusVolume('music', 0.5);
  sf.setBusVolume('sfx', 0);
  await wait(90);
  const busAfter = sf.master.diagnostics().buses;
  sf.setBusVolume('music', 1);
  sf.setBusVolume('sfx', 1);

  const beforeChurn = sf.engine.diagnostics();
  const globalBeforeChurn = globalCounters.created;
  for (let i = 0; i < 40; i += 1) {
    sf.combo(1 + (i % 10), { when: sf.engine.now() + i * 0.012 });
  }
  const peakVoices = sf.echo.voiceCount;
  await wait(1900);
  const afterChurn = sf.engine.diagnostics();
  const voicesAfter = sf.echo.voiceCount;
  const churnCreatedDelta = afterChurn.created - beforeChurn.created;
  const globalChurnCreatedDelta = globalCounters.created - globalBeforeChurn;

  sf.reveal('legendary');
  await wait(1000);
  const duckDipped = sf.master.diagnostics().duckGain;
  await wait(2300);
  const duckRestored = sf.master.diagnostics().duckGain;

  const echo = sf.echo.diagnostics();
  const beforeDisposeLive = sf.engine.diagnostics().live;
  await sf.dispose();
  const closedState = sf.engine.state;
  const liveAfterDispose = sf.engine.liveNodeCount;
  live = null;

  return {
    scenario: 'live',
    contextState: state,
    clockAdvance,
    suspendedWorked,
    suspendedState,
    assertThrew,
    resumed,
    resumedState,
    toggleCreatedDelta,
    toggleLiveDelta,
    globalToggleCreatedDelta,
    globalChurnCreatedDelta,
    globalCompressors: globalCounters.compressors,
    instrumented,
    muteTarget,
    muteGain,
    mutedForeground,
    unmutedGain,
    sliderMath,
    busAfter,
    peakVoices,
    voicesAfter,
    churnCreatedDelta,
    churnLiveDelta: afterChurn.live - beforeChurn.live,
    duckDipped,
    duckRestored,
    beforeDisposeLive,
    closedState,
    liveAfterDispose,
    echo,
  };
}

export async function runAll()                                   {
  const errors           = [];
  const results                          = {};
  const capture = async (name        , fn                        )                => {
    try {
      results[name] = await fn();
    } catch (error) {
      errors.push(name + ': ' + describe(error));
    }
  };
  await capture('normal', renderNormal);
  await capture('mute', renderMute);
  await capture('clipping', renderClipping);
  await capture('burst', renderBurst);
  try {
    results.prepare = prepareLive();
  } catch (error) {
    errors.push('prepare: ' + describe(error));
  }
  results.gesture = await afterGesture().catch((error) => {
    errors.push('gesture: ' + describe(error));
    return { error: describe(error) };
  });
  await capture('live', liveChecks);
  return {
    ok: errors.length === 0,
    errors,
    pageErrors,
    results,
    userAgent: navigator.userAgent,
    sampleRate: SR,
  };
}

export function install()       {
  instrumentBaseAudioContext();
  const api = {
    ready: true,
    runAll,
    prepareLive,
    afterGesture,
    liveChecks,
    renderNormal,
    renderMute,
    renderClipping,
    renderBurst,
  };
  (window                                           ).AUDIO_VERIFY = api;
}
