import { describe, expect, it } from 'vitest';
import { MAX_RESULTS, addResult, parseResults, summariseResults, type DigitalResult } from '../src/core/digital-progress';

const r = (at: number, mode: DigitalResult['mode'], skill: string, ok: boolean): DigitalResult => ({ at, mode, skill, ok });

describe('progress in the digital modes', () => {
  it('summarises per mode and exercise, common skills first', () => {
    let list: DigitalResult[] = [];
    list = addResult(list, r(1, 'rtty', 'robot-qso', true));
    list = addResult(list, r(2, 'common', 'trace', false));
    list = addResult(list, r(3, 'common', 'trace', true));
    list = addResult(list, r(4, 'common', 'clear-spot', true));
    const rows = summariseResults(list);
    expect(rows.map((x) => `${x.mode}/${x.skill}`)).toEqual(['common/clear-spot', 'common/trace', 'rtty/robot-qso']);
    expect(rows[1]).toMatchObject({ rounds: 2, right: 1, recent: 0.5, lastAt: 3 });
  });

  it('counts only the last ten in "recent"', () => {
    let list: DigitalResult[] = [];
    for (let i = 0; i < 15; i += 1) list = addResult(list, r(i, 'common', 'drive', i >= 10));
    expect(summariseResults(list)[0]).toMatchObject({ rounds: 15, right: 5, recent: 0.5 });
  });

  it('keeps at most the newest MAX_RESULTS', () => {
    let list: DigitalResult[] = [];
    for (let i = 0; i < MAX_RESULTS + 5; i += 1) list = addResult(list, r(i, 'common', 'drive', true));
    expect(list.length).toBe(MAX_RESULTS);
    expect(list[0]!.at).toBe(5);
  });

  it('drops damaged entries from storage', () => {
    expect(parseResults([r(1, 'common', 'x', true), { at: 'x' }, null, 7])).toHaveLength(1);
    expect(parseResults('nonsense')).toEqual([]);
  });
});
