/**
 * Small signal-processing tools shared by the digital modems (A60).
 *
 * Kept apart from the modems so that every mode measures its signal-to-noise
 * ratio the same way. That matters more than it looks: the figure the
 * amateur world quotes for FT8, PSK31 and the rest is the ratio in a 2 500 Hz
 * reference bandwidth, and a modem test that measured it any other way would
 * report a failure point no operator could compare with their own radio.
 *
 * Pure: arrays in, arrays out. Noise comes from an injected `Random` so that
 * a failing run can be reproduced exactly.
 */

import type { Random } from './random';

/** The bandwidth in which digital-mode SNR is conventionally stated, in Hz. */
export const SNR_REFERENCE_HZ = 2500;

/** Power at one frequency over a run of samples (Goertzel), normalised by length. */
export function goertzelPower(samples: Float32Array, start: number, length: number, frequencyHz: number, sampleRate: number): number {
  const w = (2 * Math.PI * frequencyHz) / sampleRate;
  const coeff = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  const end = Math.min(samples.length, start + length);
  for (let i = start; i < end; i += 1) {
    const s0 = (samples[i] as number) + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const n = Math.max(1, end - start);
  return (s1 * s1 + s2 * s2 - coeff * s1 * s2) / (n * n);
}

/** Mean power of a run of samples. */
export function meanPower(samples: Float32Array): number {
  let sum = 0;
  for (const v of samples) sum += v * v;
  return samples.length === 0 ? 0 : sum / samples.length;
}

/** One standard normal value (Box–Muller). */
export function gaussian(random: Random): number {
  const u = Math.max(1e-12, random.next());
  const v = random.next();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * The signal with white noise added so that the SNR in the 2 500 Hz
 * reference bandwidth is `snrDb`. White noise spreads its power over the
 * whole band up to half the sample rate, so the total is scaled up from the
 * reference bandwidth accordingly. The signal's power is measured over the
 * samples given, so pass the transmission, not one padded with silence.
 */
export function addNoise(signal: Float32Array, snrDb: number, sampleRate: number, random: Random): Float32Array {
  const signalPower = meanPower(signal);
  const noiseInReference = signalPower / 10 ** (snrDb / 10);
  const noiseTotal = noiseInReference * (sampleRate / 2 / SNR_REFERENCE_HZ);
  const sigma = Math.sqrt(noiseTotal);
  const out = new Float32Array(signal.length);
  for (let i = 0; i < signal.length; i += 1) out[i] = (signal[i] as number) + sigma * gaussian(random);
  return out;
}

/** Characters that differ between what was sent and what was copied (edit distance). */
export function characterErrors(sent: string, copied: string): number {
  const a = [...sent];
  const b = [...copied];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min((prev[j] as number) + 1, (row[j - 1] as number) + 1, (prev[j - 1] as number) + cost);
    }
    prev = row;
  }
  return prev[b.length] as number;
}
