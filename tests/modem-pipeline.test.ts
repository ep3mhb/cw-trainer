import { describe, expect, it } from 'vitest';
import { addNoise, characterErrors, goertzelPower, meanPower, SNR_REFERENCE_HZ } from '../src/core/dsp';
import { testFsk } from '../src/core/modems/test-fsk';
import { seeded } from '../src/core/random';

const OPTS = { sampleRate: 8000, centreHz: 1500 };
const TEXT = 'CQ CQ DE A60TEST A60TEST K';

function copy(snrDb: number, seed: number, chunk = 997): string {
  const clean = testFsk.modulate(TEXT, OPTS);
  const noisy = Number.isFinite(snrDb) ? addNoise(clean, snrDb, OPTS.sampleRate, seeded(seed)) : clean;
  const demod = testFsk.demodulator(OPTS);
  let out = '';
  for (let i = 0; i < noisy.length; i += chunk) out += demod.push(noisy.slice(i, i + chunk));
  return out;
}

describe('the signal tools', () => {
  it('finds a tone where it is and not elsewhere', () => {
    const tone = new Float32Array(800).map((_, i) => Math.sin((2 * Math.PI * 1000 * i) / 8000));
    expect(goertzelPower(tone, 0, 800, 1000, 8000)).toBeGreaterThan(100 * goertzelPower(tone, 0, 800, 1300, 8000));
  });

  it('adds noise at the SNR asked for, in the 2 500 Hz reference bandwidth', () => {
    const signal = new Float32Array(80_000).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 1500 * i) / 8000));
    const noisy = addNoise(signal, 0, 8000, seeded(7));
    const noise = noisy.map((v, i) => v - (signal[i] as number));
    // Total noise over 0–4 kHz is 4000/2500 of the signal power at 0 dB.
    expect(meanPower(noise) / meanPower(signal)).toBeCloseTo(4000 / SNR_REFERENCE_HZ, 1);
  });

  it('counts copying errors as an operator would', () => {
    expect(characterErrors('CQ DE A6', 'CQ DE A6')).toBe(0);
    expect(characterErrors('CQ DE A6', 'CQ E A6')).toBe(1);
    expect(characterErrors('CQ', 'CX')).toBe(1);
  });
});

describe('the modem pipeline, proven with the test modem (A60)', () => {
  it('copies clean text exactly, however the audio is chunked', () => {
    expect(copy(Number.POSITIVE_INFINITY, 1)).toBe(TEXT);
    expect(copy(Number.POSITIVE_INFINITY, 1, 64)).toBe(TEXT);
    expect(copy(Number.POSITIVE_INFINITY, 1, 20_000)).toBe(TEXT);
  });

  it('copies without error at +6 dB', () => {
    for (let seed = 1; seed <= 5; seed += 1) expect(copy(6, seed)).toBe(TEXT);
  });

  it('fails as the noise rises, and fails gradually', () => {
    const errors = (snr: number) => {
      let total = 0;
      for (let seed = 1; seed <= 5; seed += 1) total += characterErrors(TEXT, copy(snr, seed));
      return total;
    };
    // Measured over twenty seeds: none at +6 dB, about 1 character in 75 at
    // +3, 1 in 20 at 0, 1 in 4 at -3, unreadable from -6.
    expect(errors(-3)).toBeGreaterThan(errors(3));
    expect(errors(-10)).toBeGreaterThan(errors(-3));
    expect(errors(-10)).toBeGreaterThan(TEXT.length * 2.5);
  });

  it('starts afresh after a reset', () => {
    const demod = testFsk.demodulator(OPTS);
    const audio = testFsk.modulate('AB', OPTS);
    demod.push(audio.slice(0, audio.length / 2));
    demod.reset();
    expect(demod.push(testFsk.modulate('CD', OPTS))).toBe('CD');
  });
});
