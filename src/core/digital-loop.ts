/**
 * One over of a text mode, through the whole pipeline (A60), as a pure module.
 *
 * The receiving browser does what this function does: run the modem on what
 * the other station typed, put the band's noise on the audio at the signal-
 * to-noise ratio the band gives, and decode the result. The Digital tab's
 * practice station calls it to hear its own transmission as a distant
 * station would, and the tests call it to prove that the modem, the noise
 * and the demodulator fit together before a real mode depends on them.
 *
 * The result carries, besides the audio, WHEN each decoded character
 * became available, as a sample index. The interface shows the copy as the
 * audio plays, not all at once at the start, because that is how a decoder
 * behaves and what a member must learn to wait for.
 */

import { addNoise } from './dsp';
import type { TextModem } from './modem';
import type { Random } from './random';

export interface LoopOptions {
  sampleRate: number;
  centreHz: number;
  /** Signal-to-noise ratio in the 2 500 Hz reference bandwidth; null for a clean signal. */
  snrDb: number | null;
  random: Random;
  /** How much audio the demodulator is fed at a time, ms. */
  chunkMs?: number;
}

export interface Reveal {
  /** Index of the first sample after which these characters are known. */
  atSample: number;
  text: string;
}

export interface LoopResult {
  audio: Float32Array;
  reveals: Reveal[];
  copied: string;
}

export function runTextOver(modem: TextModem, text: string, options: LoopOptions): LoopResult {
  const { sampleRate, centreHz } = options;
  const clean = modem.modulate(text, { sampleRate, centreHz });
  const audio = options.snrDb === null ? clean : addNoise(clean, options.snrDb, sampleRate, options.random);
  const demod = modem.demodulator({ sampleRate, centreHz });
  const chunk = Math.max(1, Math.round(((options.chunkMs ?? 50) / 1000) * sampleRate));
  const reveals: Reveal[] = [];
  let copied = '';
  for (let at = 0; at < audio.length; at += chunk) {
    const end = Math.min(audio.length, at + chunk);
    const got = demod.push(audio.subarray(at, end));
    if (got) {
      reveals.push({ atSample: end, text: got });
      copied += got;
    }
  }
  return { audio, reveals, copied };
}

/**
 * Rows of a waterfall from audio: one row per `rowMs`, `bins` columns
 * spread evenly from `fromHz` to `toHz`, each a power in decibels. The
 * Digital tab draws these with `spectrum.ts`'s colours, so the member sees
 * their own signal's shape and width — the "waterfall" common skill.
 */
export function waterfallRows(
  audio: Float32Array, sampleRate: number, fromHz: number, toHz: number, bins: number, rowMs: number,
): Float32Array[] {
  const rowLen = Math.max(8, Math.round((rowMs / 1000) * sampleRate));
  const rows: Float32Array[] = [];
  const coeffs = Array.from({ length: bins }, (_, b) => {
    const f = fromHz + ((b + 0.5) / bins) * (toHz - fromHz);
    return 2 * Math.cos((2 * Math.PI * f) / sampleRate);
  });
  for (let start = 0; start + rowLen <= audio.length; start += rowLen) {
    const row = new Float32Array(bins);
    for (let b = 0; b < bins; b += 1) {
      const c = coeffs[b] as number;
      let s1 = 0;
      let s2 = 0;
      for (let i = start; i < start + rowLen; i += 1) {
        // A Hann window keeps a strong tone from smearing across the row.
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - start)) / (rowLen - 1));
        const s0 = (audio[i] as number) * w + c * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const power = (s1 * s1 + s2 * s2 - c * s1 * s2) / (rowLen * rowLen);
      row[b] = 10 * Math.log10(Math.max(1e-12, power));
    }
    rows.push(row);
  }
  return rows;
}
