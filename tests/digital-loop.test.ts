import { describe, expect, it } from 'vitest';
import { runTextOver, waterfallRows } from '../src/core/digital-loop';
import { characterErrors } from '../src/core/dsp';
import { testFsk } from '../src/core/modems/test-fsk';
import { seeded } from '../src/core/random';

const RATE = 8000;
const TEXT = 'CQ CQ DE A60X K\n';

describe('one over through modem, band noise and decoder', () => {
  it('copies a strong signal exactly, character by character as it plays', () => {
    const r = runTextOver(testFsk, TEXT, { sampleRate: RATE, centreHz: 1500, snrDb: 12, random: seeded(1) });
    expect(r.copied).toBe(TEXT);
    expect(r.reveals.length).toBeGreaterThan(3);
    for (let i = 1; i < r.reveals.length; i += 1) {
      expect(r.reveals[i]!.atSample).toBeGreaterThan(r.reveals[i - 1]!.atSample);
    }
    expect(r.reveals.at(-1)!.atSample).toBeLessThanOrEqual(r.audio.length);
    // The first characters are known well before the over ends.
    expect(r.reveals[0]!.atSample).toBeLessThan(r.audio.length / 3);
  });

  it('copies a clean signal exactly too', () => {
    expect(runTextOver(testFsk, TEXT, { sampleRate: RATE, centreHz: 1000, snrDb: null, random: seeded(2) }).copied).toBe(TEXT);
  });

  it('falls apart well below the test modem’s measured limit', () => {
    let errors = 0;
    for (let seed = 1; seed <= 5; seed += 1) {
      errors += characterErrors(TEXT, runTextOver(testFsk, TEXT, { sampleRate: RATE, centreHz: 1500, snrDb: -10, random: seeded(seed) }).copied);
    }
    expect(errors).toBeGreaterThan(TEXT.length);
  });
});

describe('the waterfall of an over', () => {
  it('shows the signal where it is and nothing far from it', () => {
    const r = runTextOver(testFsk, 'RYRY', { sampleRate: RATE, centreHz: 1500, snrDb: null, random: seeded(3) });
    const rows = waterfallRows(r.audio, RATE, 500, 2500, 40, 100);
    expect(rows.length).toBe(Math.floor(r.audio.length / 800));
    const binOf = (hz: number) => Math.floor(((hz - 500) / 2000) * 40);
    const near = rows.map((row) => Math.max(row[binOf(1400)]!, row[binOf(1600)]!));
    const far = rows.map((row) => row[binOf(700)]!);
    for (let i = 0; i < rows.length; i += 1) expect(near[i]! - far[i]!).toBeGreaterThan(30);
  });
});
