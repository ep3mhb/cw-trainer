import { describe, expect, it } from 'vitest';
import {
  clearSpotExercise, imdDb, idleTrace, judgeClearSpot, judgeTrace, readDrive, traceExercise, driveThrough,
} from '../src/core/digital-lessons';
import { isClearFor, MODES } from '../src/core/modes';
import { seeded } from '../src/core/random';

describe('clear spot', () => {
  it('fills the digital segment with stations that keep clear of each other', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const ex = clearSpotExercise(seeded(seed));
      expect(ex.occupants.length).toBeGreaterThanOrEqual(3);
      ex.occupants.forEach((o, i) => {
        const rest = ex.occupants.filter((_, j) => j !== i);
        expect(isClearFor(o.frequencyHz, o.mode, rest)).toBe(true);
      });
    }
  });

  it('accepts the spot it would itself suggest, and says why a crowded one is not', () => {
    const ex = clearSpotExercise(seeded(7));
    const busy = ex.occupants[0]!;
    const j = judgeClearSpot(ex, busy.frequencyHz + 20);
    expect(j.clear).toBe(false);
    expect(j.why).toContain('Hz from a');
    expect(j.nearestHz).not.toBeNull();
    expect(judgeClearSpot(ex, j.nearestHz!).clear).toBe(true);
  });

  it('refuses a signal hanging over the edge of the segment', () => {
    const ex = { ...clearSpotExercise(seeded(3)), occupants: [] };
    const j = judgeClearSpot(ex, ex.startHz + MODES[ex.mode].bandwidthHz / 4);
    expect(j.clear).toBe(false);
    expect(j.why).toContain('outside the digital segment');
  });
});

describe('finding the trace', () => {
  it('puts a trace somewhere in the passband and judges the click', () => {
    const ex = traceExercise(seeded(5), 8000);
    expect(ex.audioHz).toBeGreaterThanOrEqual(600);
    expect(ex.audioHz).toBeLessThanOrEqual(2400);
    expect(ex.audio.length).toBe(32000);
    expect(judgeTrace(ex, ex.audioHz + 8).verdict).toBe('on');
    expect(judgeTrace(ex, ex.audioHz - 25)).toEqual({ errorHz: -25, verdict: 'close' });
    expect(judgeTrace(ex, ex.audioHz + 100).verdict).toBe('off');
  });
});

describe('audio drive', () => {
  it('leaves a signal under full scale untouched and measures it clean', () => {
    const t = idleTrace(8000, 1500, 0.5, 0.4);
    expect(driveThrough(t, 1)).toEqual(t);
    expect(imdDb(t, 8000, 1500)).toBeLessThan(-40);
  });

  it('calls a low drive weak, a sensible one clean, and a high one overdriven', () => {
    expect(readDrive(0.25).verdict).toBe('weak');
    expect(readDrive(0.8).verdict).toBe('clean');
    const over = readDrive(1.6);
    expect(over.verdict).toBe('overdriven');
    expect(over.peak).toBe(1);
    expect(over.imdDb).toBeGreaterThan(-25);
  });

  it('calls it overdriven as soon as the peaks reach full scale, before the IMD shows much', () => {
    const r = readDrive(1.06);
    expect(r.peak).toBe(1);
    expect(r.verdict).toBe('overdriven');
    expect(readDrive(0.98).verdict).toBe('clean');
  });

  it('gets worse the harder it is driven', () => {
    expect(readDrive(2.5).imdDb).toBeGreaterThan(readDrive(1.3).imdDb);
  });
});
