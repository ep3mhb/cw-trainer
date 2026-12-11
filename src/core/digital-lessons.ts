/**
 * The common skills of the digital modes (A60, 0.16.0), as pure exercises.
 *
 * Every digital mode asks three things of an operator before any one mode's
 * own skills: to put the signal where it fits (a clear spot of the right
 * width, inside the mode's part of the band), to find a signal on the
 * waterfall and click exactly onto it, and to keep the transmitter's audio
 * drive below the point where it starts to splatter. Each is an exercise
 * here: something generated from an injected `Random`, and a judge that says
 * what the member did and what was right. The Digital tab draws them.
 *
 * Pure: no audio graph, no DOM.
 */

import { addNoise } from './dsp';
import { MODES, NARROW_DIGITAL_PLAN, isClearFor, nearestClearFor, type ModeId, type Occupant } from './modes';
import type { Random } from './random';

// ---------------------------------------------------------------- clear spot

/** The modes whose signals the clear-spot exercise places, all in the narrow digital segment. */
export const CLEAR_SPOT_MODES: readonly ModeId[] = Object.freeze(['rtty', 'psk31', 'hell']);

export interface ClearSpotExercise {
  /** The mode the member is about to transmit. */
  mode: ModeId;
  occupants: Occupant[];
  startHz: number;
  endHz: number;
}

/** A segment with between three and six stations on it, and a mode to place. */
export function clearSpotExercise(random: Random): ClearSpotExercise {
  const plan = NARROW_DIGITAL_PLAN;
  const mode = CLEAR_SPOT_MODES[random.int(CLEAR_SPOT_MODES.length)] as ModeId;
  const occupants: Occupant[] = [];
  const want = 3 + random.int(4);
  for (let tries = 0; occupants.length < want && tries < 200; tries += 1) {
    const m = CLEAR_SPOT_MODES[random.int(CLEAR_SPOT_MODES.length)] as ModeId;
    const hz = plan.startHz + Math.round((random.next() * (plan.endHz - plan.startHz)) / plan.stepHz) * plan.stepHz;
    // Stations already on the band keep clear of each other, as real ones do.
    if (isClearFor(hz, m, occupants)) occupants.push({ frequencyHz: hz, mode: m });
  }
  return { mode, occupants, startHz: plan.startHz, endHz: plan.endHz };
}

export interface ClearSpotJudgement {
  clear: boolean;
  /** Why not, in words a member reads; empty when clear. */
  why: string;
  /** The nearest clear spot to where the member chose, or null if the segment is full. */
  nearestHz: number | null;
}

export function judgeClearSpot(exercise: ClearSpotExercise, chosenHz: number): ClearSpotJudgement {
  const { mode, occupants } = exercise;
  const half = MODES[mode].bandwidthHz / 2;
  const nearestHz = nearestClearFor(chosenHz, mode, occupants);
  if (isClearFor(chosenHz, mode, occupants)) return { clear: true, why: '', nearestHz };
  if (chosenHz - half < exercise.startHz || chosenHz + half > exercise.endHz) {
    return { clear: false, why: `part of your ${MODES[mode].label} signal would be outside the digital segment`, nearestHz };
  }
  let worst: Occupant | null = null;
  for (const o of occupants) {
    if (worst === null || Math.abs(o.frequencyHz - chosenHz) < Math.abs(worst.frequencyHz - chosenHz)) worst = o;
  }
  const gap = worst === null ? 0 : Math.abs(worst.frequencyHz - chosenHz);
  return {
    clear: false,
    why: worst === null ? 'that spot is not clear'
      : `you would be ${String(Math.round(gap))} Hz from a ${MODES[worst.mode].label} station; ${MODES[mode].label} beside ${MODES[worst.mode].label} needs about ${String(Math.round(Math.max(MODES[mode].segment.guardHz, (MODES[mode].bandwidthHz + MODES[worst.mode].bandwidthHz) / 2 + 50)))} Hz`,
    nearestHz,
  };
}

// ------------------------------------------------------------ find the trace

export interface TraceExercise {
  /** The trace's centre, audio Hz. */
  audioHz: number;
  /** Audio to show on the waterfall: the trace in noise. */
  audio: Float32Array;
}

/**
 * An idle PSK31-like trace: two tones 31.25 Hz apart, the two lines a PSK31
 * signal shows on a waterfall while it idles. Narrow on purpose: the skill
 * is clicking exactly onto something about thirty hertz wide.
 */
export function idleTrace(sampleRate: number, centreHz: number, seconds: number, amplitude = 0.25): Float32Array {
  const n = Math.round(sampleRate * seconds);
  const out = new Float32Array(n);
  const a = (2 * Math.PI * (centreHz - 15.625)) / sampleRate;
  const b = (2 * Math.PI * (centreHz + 15.625)) / sampleRate;
  for (let i = 0; i < n; i += 1) out[i] = amplitude * (Math.sin(a * i) + Math.sin(b * i));
  return out;
}

export function traceExercise(random: Random, sampleRate: number, fromHz = 600, toHz = 2400, snrDb = 3): TraceExercise {
  const audioHz = Math.round(fromHz + random.next() * (toHz - fromHz));
  return { audioHz, audio: addNoise(idleTrace(sampleRate, audioHz, 4), snrDb, sampleRate, random) };
}

export type TraceVerdict = 'on' | 'close' | 'off';

/** On within 10 Hz (a PSK31 decoder's AFC pulls in from there), close within 30. */
export function judgeTrace(exercise: TraceExercise, clickedHz: number): { errorHz: number; verdict: TraceVerdict } {
  const errorHz = Math.round(clickedHz - exercise.audioHz);
  const e = Math.abs(errorHz);
  return { errorHz, verdict: e <= 10 ? 'on' : e <= 30 ? 'close' : 'off' };
}

// --------------------------------------------------------------- audio drive

/**
 * What the transmitter does with the audio it is given. Up to full scale it
 * passes it unchanged; beyond, it clips, which is what an overdriven sound
 * card or a radio's ALC fighting the input amounts to. A two-tone signal
 * peaks at twice each tone's level, so it meets the clipping point first.
 */
export function driveThrough(samples: Float32Array, drive: number): Float32Array {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) out[i] = Math.max(-1, Math.min(1, (samples[i] as number) * drive));
  return out;
}

function power(samples: Float32Array, hz: number, sampleRate: number): number {
  const w = (2 * Math.PI * hz) / sampleRate;
  let re = 0;
  let im = 0;
  for (let i = 0; i < samples.length; i += 1) {
    // Hann window: the products are 30 dB and more down, and an unwindowed
    // tone's leakage would bury them.
    const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (samples.length - 1));
    re += (samples[i] as number) * h * Math.cos(w * i);
    im -= (samples[i] as number) * h * Math.sin(w * i);
  }
  return re * re + im * im;
}

/**
 * Third-order intermodulation of a two-tone signal centred on `centreHz`
 * with tones 31.25 Hz apart, in dB below the tones: the "IMD" figure PSK31
 * programs show. Cleaner is more negative; −25 dB or better is the
 * customary mark of a clean signal, worse than −20 dB is splatter.
 */
export function imdDb(samples: Float32Array, sampleRate: number, centreHz: number): number {
  const f1 = centreHz - 15.625;
  const f2 = centreHz + 15.625;
  const tones = power(samples, f1, sampleRate) + power(samples, f2, sampleRate);
  const products = power(samples, 2 * f1 - f2, sampleRate) + power(samples, 2 * f2 - f1, sampleRate);
  return 10 * Math.log10(Math.max(1e-15, products) / Math.max(1e-15, tones));
}

export type DriveVerdict = 'weak' | 'clean' | 'overdriven';

export interface DriveReading {
  /** The highest the signal reaches, as a fraction of full scale (1 = clipping). */
  peak: number;
  imdDb: number;
  verdict: DriveVerdict;
}

/**
 * The transmitter's output at a drive setting. Weak below 40 % of full
 * scale (power thrown away, and a weak signal on everyone's waterfall);
 * overdriven as soon as the peaks reach full scale, because that is where
 * clipping (or the radio's ALC) starts, even while the IMD it causes is
 * still small; clean between. Found in the browser check, 10 December 2026:
 * judged on IMD alone, 106 % drive read "clean" with the meter at 100 %,
 * against the lesson's own rule.
 */
export function readDrive(drive: number, sampleRate = 8000, centreHz = 1500): DriveReading {
  const tone = idleTrace(sampleRate, centreHz, 0.5, 0.5);
  const out = driveThrough(tone, drive);
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const imd = imdDb(out, sampleRate, centreHz);
  const verdict: DriveVerdict = imd > -25 || drive > 1 ? 'overdriven' : peak < 0.4 ? 'weak' : 'clean';
  return { peak, imdDb: Math.round(imd), verdict };
}
