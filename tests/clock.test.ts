import { describe, expect, it } from 'vitest';
import { clockVerdict, describeClockError, estimateClock } from '../src/core/clock';

describe('the clock check', () => {
  it('reads the error at the midpoint of the round trip', () => {
    // Local clock 300 ms fast; 100 ms each way.
    const est = estimateClock([{ sentMs: 1000, receivedMs: 1200, serverMs: 800 }]);
    expect(est).toEqual({ errorMs: 300, uncertaintyMs: 100, samples: 1 });
  });

  it('keeps the sample with the shortest round trip', () => {
    const est = estimateClock([
      { sentMs: 0, receivedMs: 2000, serverMs: 500 },
      { sentMs: 5000, receivedMs: 5040, serverMs: 6020 },
    ]);
    expect(est?.errorMs).toBe(-1000);
    expect(est?.uncertaintyMs).toBe(20);
    expect(est?.samples).toBe(2);
  });

  it('refuses readings that cannot be right', () => {
    expect(estimateClock([])).toBeNull();
    expect(estimateClock([{ sentMs: 10, receivedMs: 5, serverMs: 7 }])).toBeNull();
    expect(estimateClock([{ sentMs: 0, receivedMs: 5, serverMs: Number.NaN }])).toBeNull();
  });

  it('judges the error with its uncertainty added, as FT8 would suffer it', () => {
    expect(clockVerdict({ errorMs: 200, uncertaintyMs: 50, samples: 3 })).toBe('good');
    expect(clockVerdict({ errorMs: -450, uncertaintyMs: 100, samples: 3 })).toBe('usable');
    expect(clockVerdict({ errorMs: 1500, uncertaintyMs: 10, samples: 3 })).toBe('fix');
  });

  it('says fast or slow in seconds', () => {
    expect(describeClockError(20)).toBe('right');
    expect(describeClockError(300)).toBe('0.3 s fast');
    expect(describeClockError(-1260)).toBe('1.3 s slow');
  });
});
