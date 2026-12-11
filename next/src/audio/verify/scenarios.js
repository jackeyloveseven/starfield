/**
 * Offline-render scenarios for the M4 audio verifier.
 *
 * These build the REAL soundscape graph on an OfflineAudioContext and measure
 * the rendered samples. Nothing is simulated: the peak / RMS / exact-zero tail
 * numbers come out of Chrome's audio renderer.
 */

import { FlightSoundscape } from '../dist/index.js';

export const SR = 48000;

export function offline(seconds        )                      {
  return new OfflineAudioContext(2, Math.round(SR * seconds), SR);
}

                              
               
              
                  
                  
 

export function analyse(buffer             , fromSeconds = 0, toSeconds = -1)              {
  const data = buffer.getChannelData(0);
  const rate = buffer.sampleRate;
  const start = Math.max(0, Math.floor(fromSeconds * rate));
  const end = toSeconds < 0 ? data.length : Math.min(data.length, Math.floor(toSeconds * rate));
  let peak = 0;
  let sum = 0;
  let nonZero = 0;
  let count = 0;
  for (let i = start; i < end; i += 1) {
    const value = data[i];
    const abs = Math.abs(value);
    if (abs > peak) peak = abs;
    sum += value * value;
    if (abs > 1e-6) nonZero += 1;
    count += 1;
  }
  return {
    peak,
    rms: count > 0 ? Math.sqrt(sum / count) : 0,
    samples: count,
    nonZero,
  };
}

export function compressorReport(sf                  )                                 {
  const node = sf.master.compressor;
  if (!node) return null;
  return {
    isNode: node instanceof DynamicsCompressorNode,
    thresholdDb: node.threshold.value,
    kneeDb: node.knee.value,
    ratio: node.ratio.value,
    attackSeconds: node.attack.value,
    releaseSeconds: node.release.value,
  };
}

export async function renderNormal()                                   {
  const ctx = offline(3);
  const sf = new FlightSoundscape({ audioContext: ctx });
  sf.setForeground(true, 0);
  sf.update({ warp: 1.2, sling: 0.45, gravityTide: 0.65 });
  sf.setBusVolume('music', 0.9);
  sf.combo(1, { when: 0.1 });
  sf.combo(2, { when: 0.34 });
  sf.combo(3, { when: 0.61 });
  sf.combo(4, { when: 0.88 });
  sf.combo(5, { when: 1.15 });
  const revealAt = sf.reveal('epic', { when: 1.25 });
  const buffer = await ctx.startRendering();
  const diag = sf.diagnostics();
  const result = {
    scenario: 'normal',
    stats: analyse(buffer, 0, 2.9),
    revealAt,
    compressor: compressorReport(sf),
    compressorCounters: diag.context.compressors,
    busCount: Object.keys(diag.master.buses).length,
    ceiling: diag.master.ceiling,
    masterGain: diag.master.gain,
    drone: diag.drone,
    echo: diag.echo,
    harp: diag.harp,
    context: diag.context,
  };
  await sf.dispose();
  return result;
}

export async function renderMute()                                   {
  const ctx = offline(2.6);
  const sf = new FlightSoundscape({ audioContext: ctx });
  sf.setForeground(true, 0);
  sf.update({ warp: 0.8, gravityTide: 0.35 });
  sf.combo(1, { when: 0.15 });
  sf.combo(2, { when: 0.55 });
  sf.reveal('rare', { when: 0.9, quantizeBeat: false, velocity: 0.9 });
  sf.setForeground(false, 1.4);
  const buffer = await ctx.startRendering();
  const diag = sf.master.diagnostics();
  const result = {
    scenario: 'mute',
    preMute: analyse(buffer, 0, 1.4),
    tail: analyse(buffer, 1.7, 2.6),
    targetGain: sf.master.targetMasterGain,
    finalGain: sf.master.masterGain.gain.value,
    foreground: diag.foreground,
    ceiling: diag.ceiling,
    muteRampSeconds: 0.15,
  };
  await sf.dispose();
  return result;
}

/** Deliberately broken mix: no compressor and a 1.65 ceiling. Must be caught. */
export async function renderClipping()                                   {
  const ctx = offline(1.2);
  const sf = new FlightSoundscape({ audioContext: ctx, bypassCompressor: true, ceiling: 1.65 });
  sf.setForeground(true, 0);
  sf.update({ warp: 1.5, sling: 1, gravityTide: 1 });
  const freqs = [110, 165, 220, 330, 440, 660];
  for (const hz of freqs) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = hz;
    gain.gain.value = 0.42;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(0.05);
  }
  const buffer = await ctx.startRendering();
  const result = {
    scenario: 'clipping',
    stats: analyse(buffer, 0, 1.2),
    compressor: compressorReport(sf),
    hasCompressor: sf.master.compressor !== null,
    ceiling: sf.master.ceiling,
  };
  await sf.dispose();
  return result;
}

export async function renderBurst()                                   {
  const ctx = offline(4);
  const sf = new FlightSoundscape({ audioContext: ctx });
  sf.setForeground(true, 0);
  sf.update({ warp: 0.6, gravityTide: 0.2 });
  for (let i = 0; i < 30; i += 1) {
    sf.combo(1 + (i % 10), { when: 0.1 + i * 0.035 });
  }
  const buffer = await ctx.startRendering();
  const echo = sf.echo.diagnostics();
  const result = {
    scenario: 'burst',
    stats: analyse(buffer, 0, 4),
    echo,
    voicesAfter: sf.echo.voiceCount,
    context: sf.engine.diagnostics(),
  };
  await sf.dispose();
  return result;
}
