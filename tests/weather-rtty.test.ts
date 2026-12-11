import { describe, expect, it } from 'vitest';
import { rtty, rttyCanSend } from '../src/core/modems/rtty';
import { seeded } from '../src/core/random';
import { bulletinTime, decoderMatches, weatherBulletin, WX_BAUD, WX_CALL, WX_SHIFT_HZ } from '../src/core/weather-rtty';

describe('practice weather broadcast', () => {
  const at = new Date(Date.UTC(2026, 11, 10, 19, 30));
  it('dates the bulletin as weather services do', () => {
    expect(bulletinTime(at)).toBe('101930');
  });
  it('identifies as the training station and says it is practice', () => {
    const b = weatherBulletin(seeded(1), at);
    expect(b).toContain(`DE ${WX_CALL}`);
    expect(b).toContain('PRACTICE');
    expect(b).toContain('SEA AREA FORECAST 101930 UTC');
    expect(b.trim().endsWith('NNNN')).toBe(true);
    expect(WX_CALL.startsWith('A0')).toBe(true);
  });
  it('uses only characters RTTY can send', () => {
    for (let seed = 0; seed < 20; seed += 1) {
      const b = weatherBulletin(seeded(seed), at);
      expect([...b].every((c) => c === '\n' || rttyCanSend(c))).toBe(true);
    }
  });
  it('copies end to end at the broadcast speed and shift', () => {
    const text = weatherBulletin(seeded(7), at);
    const opts = { sampleRate: 8000, centreHz: 1500, baud: WX_BAUD, shiftHz: WX_SHIFT_HZ };
    const demod = rtty.demodulator(opts);
    expect(demod.push(rtty.modulate(text, opts))).toBe(text);
  });
  it('knows which decoder settings match the station', () => {
    expect(decoderMatches(50, 450)).toEqual({ speed: true, shift: true });
    expect(decoderMatches(45.45, 170)).toEqual({ speed: false, shift: false });
  });
});

describe('A0WX on the air', () => {
  it('sits inside the RTTY segment with its whole shift', async () => {
    const { WX_ON_AIR_HZ, WX_SHIFT_HZ } = await import('../src/core/weather-rtty');
    const { MODES } = await import('../src/core/modes');
    const seg = MODES.rtty.segment;
    expect(WX_ON_AIR_HZ - WX_SHIFT_HZ / 2).toBeGreaterThan(seg.startHz);
    expect(WX_ON_AIR_HZ + WX_SHIFT_HZ / 2).toBeLessThan(seg.endHz);
  });
});
