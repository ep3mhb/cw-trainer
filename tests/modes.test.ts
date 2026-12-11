import { describe, expect, it } from 'vitest';
import {
  MODES, MODE_ORDER, builtModes, compareVersions, isClearFor, isModeId, modesAt,
  nearestClearFor, separationHz, widthFrac,
} from '../src/core/modes';
import { DEFAULT_BAND_PLAN, isClear } from '../src/core/tuning';

describe('the band plan (A60)', () => {
  it('puts each mode in its own segment, with real 40 m numbers', () => {
    expect(modesAt(7_020_000)).toEqual(['cw']);
    expect(modesAt(7_045_000)).toEqual(['rtty', 'psk31', 'hell']);
    expect(modesAt(7_075_000)).toEqual(['ft8']);
    expect(modesAt(7_165_000)).toEqual(['sstv']);
    expect(modesAt(7_100_000)).toEqual([]);
  });

  it('knows its own mode names and nothing else', () => {
    for (const id of MODE_ORDER) expect(isModeId(id)).toBe(true);
    expect(isModeId('olivia')).toBe(false);
    expect(isModeId('toString')).toBe(false);
  });
});

describe('modes not yet built are hidden (A60)', () => {
  it('compares versions as numbers, not strings', () => {
    expect(compareVersions('0.9.0', '0.16.0')).toBeLessThan(0);
    expect(compareVersions('0.16.0', '0.16.0')).toBe(0);
    expect(compareVersions('0.17.1', '0.16.0')).toBeGreaterThan(0);
  });

  it('offers CW alone before 0.16.0 and one more mode per release after', () => {
    expect(builtModes('0.15.5')).toEqual(['cw']);
    expect(builtModes('0.16.0')).toEqual(['cw', 'rtty']);
    expect(builtModes('0.18.2')).toEqual(['cw', 'rtty', 'psk31', 'hell']);
    expect(builtModes('0.22.0')).toEqual(MODE_ORDER);
  });
});

describe('signal width and clearance', () => {
  it('draws CW as wide as the scope always has', () => {
    // spectrum.ts's CW_WIDTH_FRAC is 0.0022 of the 40 kHz band, about 88 Hz;
    // a PSK31 trace is narrower than that and an RTTY pair wider.
    expect(widthFrac('psk31', DEFAULT_BAND_PLAN)).toBeLessThan(0.0022);
    expect(widthFrac('rtty', DEFAULT_BAND_PLAN)).toBeGreaterThan(0.0022);
  });

  it('keeps two CW stations exactly as far apart as tuning.ts does', () => {
    expect(separationHz('cw', 'cw')).toBe(DEFAULT_BAND_PLAN.guardHz);
    const station = { id: 'a', callsign: 'A', frequencyHz: 7_020_000, strength: 1, transmitting: false, calling: true };
    for (const offset of [0, 100, 240, 250, 260, 400]) {
      const hz = 7_020_000 + offset;
      expect(isClearFor(hz, 'cw', [{ frequencyHz: 7_020_000, mode: 'cw' }])).toBe(isClear(hz, [station]));
    }
  });

  it('asks more room of wide signals than of narrow ones', () => {
    expect(separationHz('rtty', 'rtty')).toBe(300);
    expect(separationHz('psk31', 'psk31')).toBeCloseTo(113, 0);
    expect(separationHz('ft8', 'ft8')).toBe(100);
    expect(separationHz('psk31', 'rtty')).toBeGreaterThan(separationHz('psk31', 'psk31'));
  });

  it('keeps a digital signal inside its segment', () => {
    expect(isClearFor(7_040_000, 'rtty', [])).toBe(false);
    expect(isClearFor(7_040_200, 'rtty', [])).toBe(true);
    expect(isClearFor(7_049_950, 'rtty', [])).toBe(false);
  });

  it('finds the nearest clear spot, or says the segment is full', () => {
    const busy = [{ frequencyHz: 7_045_000, mode: 'rtty' as const }];
    const spot = nearestClearFor(7_045_000, 'psk31', busy);
    expect(spot).not.toBeNull();
    expect(Math.abs((spot as number) - 7_045_000)).toBeGreaterThanOrEqual(separationHz('psk31', 'rtty'));
    expect(Math.abs((spot as number) - 7_045_000)).toBeLessThan(separationHz('psk31', 'rtty') + MODES.psk31.segment.stepHz);
    const full = Array.from({ length: 60 }, (_, i) => ({ frequencyHz: 7_074_200 + i * 50, mode: 'ft8' as const }));
    expect(nearestClearFor(7_075_000, 'ft8', full)).toBeNull();
  });
});
