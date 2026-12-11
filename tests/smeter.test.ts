import { describe, expect, it } from 'vitest';
import { MeterBallistics, S9_DB, SMETER_MAX_DB, combineDb, noiseDb, sLabel, signalDb } from '../src/core/smeter';

describe('S-meter', () => {
  it('reads S9 at half strength and stays on its scale', () => {
    expect(signalDb(0.5)).toBeCloseTo(S9_DB);
    expect(signalDb(1)).toBeGreaterThan(S9_DB + 10);
    expect(signalDb(1)).toBeLessThanOrEqual(SMETER_MAX_DB);
    expect(signalDb(0)).toBe(0);
    expect(signalDb(1e-9)).toBe(0);
  });

  it('falls quickly as the filter cuts a station', () => {
    expect(signalDb(0.25)).toBeLessThan(signalDb(0.5) - 2 * 6);
  });

  it('puts the noise of the band presets near S2, S3-4 and S6', () => {
    expect(sLabel(noiseDb(0.06, 500))).toBe('S2');
    expect(['S3', 'S4']).toContain(sLabel(noiseDb(0.22, 500)));
    expect(sLabel(noiseDb(0.45, 500))).toBe('S6');
    expect(noiseDb(0.22, 250)).toBeLessThan(noiseDb(0.22, 500));
  });

  it('adds readings as powers', () => {
    expect(combineDb(30, 30)).toBeCloseTo(33, 0);
    expect(combineDb(60, 10)).toBeCloseTo(60, 1);
    expect(combineDb()).toBe(0);
  });

  it('labels like an operator', () => {
    expect(sLabel(0)).toBe('S1');
    expect(sLabel(4 * 6)).toBe('S5');
    expect(sLabel(S9_DB)).toBe('S9');
    expect(sLabel(S9_DB + 10)).toBe('S9+10 dB');
    expect(sLabel(S9_DB + 21)).toBe('S9+20 dB');
    expect(sLabel(999)).toBe('S9+40 dB');
  });

  it('rises fast and falls slowly', () => {
    const m = new MeterBallistics();
    m.step(60, 100);
    expect(m.reading).toBeGreaterThan(58);
    m.step(0, 100);
    expect(m.reading).toBeGreaterThan(40);
    for (let i = 0; i < 40; i += 1) m.step(0, 100);
    expect(m.reading).toBeLessThan(1);
  });
});
