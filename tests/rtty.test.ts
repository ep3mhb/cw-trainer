import { describe, expect, it } from 'vitest';
import { addNoise, characterErrors } from '../src/core/dsp';
import { encodeIta2, Ita2Decoder, rtty, rttyCanSend, RTTY_BAUD } from '../src/core/modems/rtty';
import { seeded } from '../src/core/random';

const OPTS = { sampleRate: 8000, centreHz: 1500 };
const TEXT = 'CQ CQ DE A65XY A65XY PSE K';

function copy(text: string, snrDb: number, seed: number, chunk = 997, rx: object = {}, tx: object = {}): string {
  const clean = rtty.modulate(text, { ...OPTS, ...tx });
  const noisy = Number.isFinite(snrDb) ? addNoise(clean, snrDb, OPTS.sampleRate, seeded(seed)) : clean;
  const demod = rtty.demodulator({ ...OPTS, ...rx });
  let out = '';
  for (let i = 0; i < noisy.length; i += chunk) out += demod.push(noisy.slice(i, i + chunk));
  return out;
}

describe('ITA2', () => {
  it('shifts to figures and back, and repeats FIGS after a space', () => {
    const d = new Ita2Decoder(true);
    const text = 'UR 599 599 NR 012 BK';
    expect(encodeIta2(text).map((c) => d.decode(c)).join('')).toBe(text);
    const plain = new Ita2Decoder(false);
    expect(encodeIta2(text).map((c) => plain.decode(c)).join('')).toBe(text);
  });
  it('sends what it can and leaves the rest out', () => {
    expect(rttyCanSend('a')).toBe(true);
    expect(rttyCanSend('=')).toBe(true);
    expect(rttyCanSend('@')).toBe(false);
    const d = new Ita2Decoder();
    expect(encodeIta2('a@b').map((c) => d.decode(c)).join('')).toBe('AB');
  });
  it('without unshift on space, figures after a space still read as figures when the sender did not repeat FIGS', () => {
    // 5 SP then the code for T, which is 5 in figures
    const d = new Ita2Decoder(false);
    expect([27, 16, 4, 16].map((c) => d.decode(c)).join('')).toBe('5 5');
    const u = new Ita2Decoder(true);
    expect([27, 16, 4, 16].map((c) => u.decode(c)).join('')).toBe('5 T');
  });
});

describe('the RTTY modem', () => {
  it('runs at 45.45 baud', () => {
    const one = rtty.modulate('E', OPTS).length;
    const two = rtty.modulate('EE', OPTS).length;
    expect((two - one) / OPTS.sampleRate).toBeCloseTo(7.5 / RTTY_BAUD, 3);
  });
  it('copies clean text exactly, however the audio is chunked', () => {
    expect(copy(TEXT, Infinity, 1)).toBe(TEXT);
    expect(copy(TEXT, Infinity, 1, 64)).toBe(TEXT);
    expect(copy(TEXT, Infinity, 1, 50_000)).toBe(TEXT);
    expect(copy('RST 599 NR 0042 TU', Infinity, 1)).toBe('RST 599 NR 0042 TU');
  });
  it('copies a reversed station only with Reverse', () => {
    expect(copy(TEXT, Infinity, 1, 997, { reverse: true }, { reverse: true })).toBe(TEXT);
    expect(copy(TEXT, Infinity, 1, 997, {}, { reverse: true })).not.toBe(TEXT);
  });
  it('copies without error at 0 dB', () => {
    for (let seed = 1; seed <= 5; seed += 1) expect(copy(TEXT, 0, seed)).toBe(TEXT);
  });

  it('fails as the noise rises, and fails gradually', () => {
    const errors = (snr: number) => {
      let total = 0;
      for (let seed = 1; seed <= 5; seed += 1) total += characterErrors(TEXT, copy(TEXT, snr, seed));
      return total;
    };
    // Measured over twenty seeds: none down to -3 dB, about 1 character in 11
    // at -6, 4 in 10 at -9 (SNR in 2 500 Hz).
    expect(errors(-9)).toBeGreaterThan(errors(-6));
    expect(errors(-6)).toBeGreaterThan(0);
    expect(errors(-12)).toBeGreaterThan(TEXT.length * 2.5);
  });

  it('gives the tuning indicator both tone levels', () => {
    const demod = rtty.demodulator(OPTS);
    demod.push(rtty.modulate('RYRYRY', OPTS));
    const { mark, space } = demod.levels();
    expect(mark + space).toBeGreaterThan(0);
  });
});

describe('RTTY speed and shift (weather broadcasts)', () => {
  const WX = { baud: 50, shiftHz: 450 };
  it('copies 50 baud, 450 Hz shift when the decoder is set the same', () => {
    expect(copy('WIND NW 4 SEA SLIGHT 1012 HPA', Infinity, 1, 997, WX, WX)).toBe('WIND NW 4 SEA SLIGHT 1012 HPA');
    expect(copy('WIND NW 4 SEA SLIGHT 1012 HPA', 12, 2, 997, WX, WX)).toBe('WIND NW 4 SEA SLIGHT 1012 HPA');
  });
  it('does not copy when the decoder speed or shift is wrong', () => {
    expect(copy('WIND NW 4 SEA SLIGHT 1012 HPA', Infinity, 3, 997, {}, WX)).not.toBe('WIND NW 4 SEA SLIGHT 1012 HPA');
    // Right speed, wrong shift: the decoder's tones miss the signal's, so noise breaks the copy.
    expect(copy('WIND NW 4 SEA SLIGHT 1012 HPA', 6, 4, 997, { baud: 50 }, WX)).not.toBe('WIND NW 4 SEA SLIGHT 1012 HPA');
  });
  it('keeps 45.45 baud, 170 Hz as the default', () => {
    expect(copy(TEXT, Infinity, 5)).toBe(TEXT);
  });
});
