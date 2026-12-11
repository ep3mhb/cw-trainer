import { describe, expect, it } from 'vitest';
import { cwOverRunning, rttyOverRunning, TX_HOLD_MS } from '../src/core/tx-lock';

describe('dial lock while transmitting', () => {
  it('locks while the CW key is down', () => {
    expect(cwOverRunning(5000, true, 4000)).toBe(true);
  });
  it('keeps the lock through the gaps of a CW over, and frees it after a longer pause', () => {
    expect(cwOverRunning(5000, false, 5000 - (TX_HOLD_MS - 1))).toBe(true);
    expect(cwOverRunning(5000, false, 5000 - TX_HOLD_MS)).toBe(false);
  });
  it('never locks before the key has been used', () => {
    expect(cwOverRunning(5000, false, 0)).toBe(false);
  });
  it('locks only while an RTTY over sounds', () => {
    const over = { from: 10, to: 14 };
    expect(rttyOverRunning(9.9, over)).toBe(false);
    expect(rttyOverRunning(10, over)).toBe(true);
    expect(rttyOverRunning(14, over)).toBe(false);
    expect(rttyOverRunning(12, undefined)).toBe(false);
  });
});
