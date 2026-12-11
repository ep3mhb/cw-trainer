/**
 * The S-meter on the On air radio (0.16.0; asked for by Mohammad, 10 Dec 2026).
 *
 * It reads what the receiver already knows: each station's strength at this
 * receiver (set by the server so both ends of a contact agree), through the
 * filter at the dial (core/tuning receptionOf), while the station is actually
 * sending, on top of the band noise the filter lets through.
 *
 * The scale is the meter's own, in dB above S1: 6 dB per S unit up to S9,
 * then dB over S9 to +40, as on a transceiver. A station at half strength on
 * frequency reads S9; the strongest reads about S9+12, and tuning off it walks
 * the needle down quickly, which is what a meter is for. The noise alone reads
 * about S2 on a quiet band, S3 to S4 on a typical one and S6 on a poor one.
 */

export const S_UNIT_DB = 6;
/** S9 on the meter's scale (S1 = 0 dB). */
export const S9_DB = 8 * S_UNIT_DB;
/** Full scale: S9+40. */
export const SMETER_MAX_DB = S9_DB + 40;

const clampDb = (db: number): number => Math.min(SMETER_MAX_DB, Math.max(0, db));

/** A signal's reading for its level at the ear, 0 to 1. Half strength reads S9. */
export function signalDb(level: number): number {
  if (!(level > 0)) return 0;
  return clampDb(S9_DB + 40 * Math.log10(level / 0.5));
}

/** The band noise's reading through a filter of the given width (500 Hz is the reference). */
export function noiseDb(noise: number, filterHz: number): number {
  if (!(noise > 0)) return 0;
  const through = noise * Math.sqrt(Math.max(50, filterHz) / 500);
  return clampDb(through * 11 * S_UNIT_DB);
}

/** Readings add as powers, as noise and a signal do in a receiver. */
export function combineDb(...readings: number[]): number {
  const power = readings.reduce((sum, db) => sum + 10 ** (db / 10), 0);
  return power > 0 ? clampDb(10 * Math.log10(power)) : 0;
}

/** The reading as an operator says it: "S5", "S9", "S9+20 dB" (above S9 it is decibels, not S units). */
export function sLabel(db: number): string {
  const d = clampDb(db);
  if (d < S9_DB - S_UNIT_DB / 2) return `S${String(1 + Math.round(d / S_UNIT_DB))}`;
  const over = Math.round((d - S9_DB) / 10) * 10;
  return over <= 0 ? 'S9' : `S9+${String(over)} dB`;
}

/**
 * Needle movement: quick to rise, slow to fall, so a keyed CW signal holds
 * the meter up between elements as a real one does.
 */
export class MeterBallistics {
  private value = 0;
  constructor(private readonly riseMs = 25, private readonly fallMs = 450) {}
  /** Move toward the target over dtMs; returns the new reading. */
  step(targetDb: number, dtMs: number): number {
    const tau = targetDb > this.value ? this.riseMs : this.fallMs;
    const k = 1 - Math.exp(-Math.max(0, dtMs) / tau);
    this.value += (targetDb - this.value) * k;
    return this.value;
  }
  get reading(): number { return this.value; }
}
