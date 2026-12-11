/**
 * The modes on the virtual band (RFP §7, amendment A60), as a pure model.
 *
 * Until A60 the band carried one mode, and `tuning.ts` could treat every
 * station as a CW signal a hundred hertz wide. The digital modes change two
 * things a member has to learn, and this module is where both are decided.
 *
 * FIRST, modes live in their own parts of the band. A member who calls CQ in
 * RTTY in the middle of the CW segment is doing on this band what would earn
 * a polite but firm note on a real one, so the band plan is a real one,
 * simplified: the 40 m CW segment the band already uses, the narrow digital
 * segment above it for RTTY, PSK31 and Hell, the FT8 window above the
 * customary 7 074 kHz dial, and an SSTV spot in the phone part of the band.
 * The numbers are the ones a member will meet on their own radio.
 *
 * SECOND, signals have width. A PSK31 trace is about sixty hertz across and
 * an SSTV picture takes a whole voice channel, so "is this spot clear?" now
 * depends on what is already there and what the member is about to send.
 * `separationHz` answers it from both widths, and for two CW stations it
 * gives exactly the 250 Hz guard `tuning.ts` has always used, so the CW band
 * behaves as before.
 *
 * `builtModes` takes the application's version and returns only what has
 * shipped. Lists and lessons show only those. The On air radio's MODE keys
 * are the exception (Mohammad, 10 Dec 2026): every mode has a key, and the
 * ones still to come are dimmed with the version that brings them.
 *
 * Pure: no audio, no network, no DOM.
 */

import { DEFAULT_BAND_PLAN, type BandPlan } from './tuning';

export type ModeId = 'cw' | 'rtty' | 'psk31' | 'hell' | 'sstv' | 'ft8';

/**
 * How a mode carries its content, which decides the modem interface it uses
 * (see `modem.ts`): CW is keyed by hand, the text modes take typed
 * characters, SSTV a picture, FT8 one short message per fifteen seconds.
 */
export type ModeKind = 'keyed' | 'text' | 'picture' | 'slotted';

export interface ModeInfo {
  id: ModeId;
  /** As written on the radio and in the manual; never translated. */
  label: string;
  kind: ModeKind;
  /** Occupied bandwidth in Hz: what the scope draws and what the guard keeps clear. */
  bandwidthHz: number;
  /** Where on the band the mode is used. */
  segment: Readonly<BandPlan>;
  /** The release that brings it (A60). */
  since: string;
}

/** 7 040–7 050 kHz: the narrow-band digital segment of the 40 m plan. */
export const NARROW_DIGITAL_PLAN: Readonly<BandPlan> = Object.freeze({
  name: '40 m narrow digital',
  startHz: 7_040_000,
  endHz: 7_050_000,
  stepHz: 10,
  guardHz: 100,
});

/**
 * The FT8 window: the customary 7 074 kHz dial plus the 200–3 000 Hz of
 * audio an FT8 program offers. Stations sit side by side here, fifty hertz
 * apart if need be, so the segment itself asks for no extra guard.
 */
export const FT8_PLAN: Readonly<BandPlan> = Object.freeze({
  name: '40 m FT8',
  startHz: 7_074_200,
  endHz: 7_077_000,
  stepHz: 10,
  guardHz: 0,
});

/** Around 7 165 kHz, where SSTV is customarily heard on 40 m. */
export const SSTV_PLAN: Readonly<BandPlan> = Object.freeze({
  name: '40 m SSTV',
  startHz: 7_160_000,
  endHz: 7_180_000,
  stepHz: 100,
  guardHz: 500,
});

export const MODES: Readonly<Record<ModeId, Readonly<ModeInfo>>> = Object.freeze({
  cw: Object.freeze({ id: 'cw', label: 'CW', kind: 'keyed', bandwidthHz: 150, segment: DEFAULT_BAND_PLAN, since: '0.1.0' }),
  rtty: Object.freeze({ id: 'rtty', label: 'RTTY', kind: 'text', bandwidthHz: 250, segment: NARROW_DIGITAL_PLAN, since: '0.16.0' }),
  psk31: Object.freeze({ id: 'psk31', label: 'PSK31', kind: 'text', bandwidthHz: 63, segment: NARROW_DIGITAL_PLAN, since: '0.17.0' }),
  hell: Object.freeze({ id: 'hell', label: 'Feld Hell', kind: 'text', bandwidthHz: 245, segment: NARROW_DIGITAL_PLAN, since: '0.18.0' }),
  sstv: Object.freeze({ id: 'sstv', label: 'SSTV', kind: 'picture', bandwidthHz: 2500, segment: SSTV_PLAN, since: '0.19.0' }),
  ft8: Object.freeze({ id: 'ft8', label: 'FT8', kind: 'slotted', bandwidthHz: 50, segment: FT8_PLAN, since: '0.21.0' }),
});

/** In the order the Digital tab lists them. */
export const MODE_ORDER: readonly ModeId[] = Object.freeze(['cw', 'rtty', 'psk31', 'hell', 'sstv', 'ft8']);

export function isModeId(value: unknown): value is ModeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MODES, value);
}

/** Compares two dotted versions numerically: negative, zero or positive. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** The modes this build offers, in display order. Later ones are hidden. */
export function builtModes(appVersion: string): ModeId[] {
  return MODE_ORDER.filter((id) => compareVersions(MODES[id].since, appVersion) <= 0);
}

/** The modes whose segment holds a frequency; empty between segments. */
export function modesAt(frequencyHz: number): ModeId[] {
  return MODE_ORDER.filter((id) => {
    const s = MODES[id].segment;
    return frequencyHz >= s.startHz && frequencyHz <= s.endHz;
  });
}

/** How wide a mode's signal is drawn, as a fraction of a plan's span (`spectrum.ts`). */
export function widthFrac(mode: ModeId, plan: BandPlan): number {
  return MODES[mode].bandwidthHz / (plan.endHz - plan.startHz);
}

/** The gap kept between the edges of two signals, beyond their own widths. */
export const EDGE_GAP_HZ = 50;

/**
 * How far apart two signals' centres must be. The larger of the segment's
 * own guard and the two half-widths plus a small gap: two CW stations get
 * the 250 Hz they have always had, two RTTY stations 300 Hz, two PSK31
 * stations a little over a hundred, two FT8 stations a hundred.
 */
export function separationHz(a: ModeId, b: ModeId): number {
  const guard = Math.max(MODES[a].segment.guardHz, MODES[b].segment.guardHz);
  return Math.max(guard, (MODES[a].bandwidthHz + MODES[b].bandwidthHz) / 2 + EDGE_GAP_HZ);
}

/** A signal already on the band, as far as clearance is concerned. */
export interface Occupant {
  frequencyHz: number;
  mode: ModeId;
}

/** Whether a member may start sending `mode` at a frequency without sitting on anyone. */
export function isClearFor(frequencyHz: number, mode: ModeId, occupied: readonly Occupant[]): boolean {
  const s = MODES[mode].segment;
  const half = MODES[mode].bandwidthHz / 2;
  // A digital signal must fit inside its segment. CW keeps the old rule of
  // `tuning.ts`, where a station may sit on the segment's very edge.
  if (frequencyHz - half < s.startHz - 1e-6 && mode !== 'cw') return false;
  if (frequencyHz + half > s.endHz + 1e-6 && mode !== 'cw') return false;
  return occupied.every((o) => Math.abs(o.frequencyHz - frequencyHz) >= separationHz(mode, o.mode));
}

/**
 * The nearest clear spot for `mode` to a starting frequency, searching
 * outward in the segment's steps, or null when the segment is full. Used by
 * the "choose a clear spot" lesson to show where the member should have gone.
 */
export function nearestClearFor(fromHz: number, mode: ModeId, occupied: readonly Occupant[]): number | null {
  const s = MODES[mode].segment;
  const start = Math.min(s.endHz, Math.max(s.startHz, Math.round(fromHz / s.stepHz) * s.stepHz));
  const span = Math.ceil((s.endHz - s.startHz) / s.stepHz);
  for (let k = 0; k <= span; k += 1) {
    for (const hz of k === 0 ? [start] : [start + k * s.stepHz, start - k * s.stepHz]) {
      if (hz < s.startHz || hz > s.endHz) continue;
      if (isClearFor(hz, mode, occupied)) return hz;
    }
  }
  return null;
}
