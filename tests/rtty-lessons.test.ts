import { describe, expect, it } from 'vitest';
import { exchangeExercise, judgeExchange, judgeReverse, judgeTune, randomCallsign, reverseExercise, tuneExercise, TUNE_TOLERANCE_HZ } from '../src/core/rtty-lessons';
import { rtty, rttyCanSend } from '../src/core/modems/rtty';
import { seeded } from '../src/core/random';

describe('the RTTY lessons', () => {
  it('makes callsigns RTTY can send', () => {
    const r = seeded(3);
    for (let i = 0; i < 200; i += 1) {
      const c = randomCallsign(r);
      expect(c).toMatch(/^[A-Z0-9]{1,2}\d[A-Z]{2,3}$/);
      expect([...c].every(rttyCanSend)).toBe(true);
    }
  });

  it('puts the station off frequency, and judges the tuning', () => {
    const r = seeded(5);
    for (let i = 0; i < 50; i += 1) {
      const ex = tuneExercise(r);
      expect(Math.abs(ex.offsetHz)).toBeGreaterThanOrEqual(40);
      expect(Math.abs(ex.offsetHz)).toBeLessThanOrEqual(200);
      expect(judgeTune(ex, ex.offsetHz + TUNE_TOLERANCE_HZ).ok).toBe(true);
      expect(judgeTune(ex, ex.offsetHz - TUNE_TOLERANCE_HZ - 1).ok).toBe(false);
      expect(judgeTune(ex, 0).ok).toBe(false);
    }
  });

  it('copies a station only once it is tuned', () => {
    const ex = tuneExercise(seeded(8));
    const audio = rtty.modulate(ex.text, { sampleRate: 8000, centreHz: 1500 + ex.offsetHz });
    const off = rtty.demodulator({ sampleRate: 8000, centreHz: 1500 }).push(audio);
    const on = rtty.demodulator({ sampleRate: 8000, centreHz: 1500 + ex.offsetHz }).push(audio);
    expect(on).toContain(ex.call);
    expect(off).not.toContain(ex.call);
  });

  it('asks normal or reversed, about half and half', () => {
    const r = seeded(11);
    let reversed = 0;
    for (let i = 0; i < 200; i += 1) {
      const ex = reverseExercise(r);
      if (ex.reversed) reversed += 1;
      expect(judgeReverse(ex, ex.reversed)).toBe(true);
      expect(judgeReverse(ex, !ex.reversed)).toBe(false);
    }
    expect(reversed).toBeGreaterThan(70);
    expect(reversed).toBeLessThan(130);
  });

  it('judges a copied exchange as a contest log would', () => {
    const ex = exchangeExercise(seeded(2), 'a65xy');
    expect(ex.text.startsWith('A65XY 599 ')).toBe(true);
    expect(judgeExchange(ex, { call: ex.call.toLowerCase(), serial: String(Number(ex.serial)) }).ok).toBe(true);
    expect(judgeExchange(ex, { call: ex.call, serial: '1000' }).serialOk).toBe(false);
    expect(judgeExchange(ex, { call: 'X1XX', serial: ex.serial }).callOk).toBe(false);
  });
});
