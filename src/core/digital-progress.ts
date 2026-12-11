/**
 * Progress in the digital modes (A60, decision 5: progress only, no
 * certificates), as a pure module.
 *
 * One record per round of an exercise, kept on the member's device next to
 * the CW sessions but apart from them, so nothing digital can move the Koch
 * position or colour the CW charts. The format is frozen in 0.16.0 so that
 * every later mode's exercises fill the same table on the Progress tab.
 */

import type { ModeId } from './modes';

/** 'common' for the skills every mode shares; otherwise the mode. */
export type ProgressMode = ModeId | 'common';

export interface DigitalResult {
  /** Epoch ms. */
  at: number;
  mode: ProgressMode;
  /** Which exercise: 'clear-spot', 'trace', 'drive', 'clock', 'robot-qso', … */
  skill: string;
  /** Whether the round was right. */
  ok: boolean;
}

/** The most kept; older rounds drop off the front. */
export const MAX_RESULTS = 2000;

export function addResult(list: readonly DigitalResult[], result: DigitalResult): DigitalResult[] {
  const next = [...list, result];
  return next.length > MAX_RESULTS ? next.slice(next.length - MAX_RESULTS) : next;
}

export interface SkillSummary {
  mode: ProgressMode;
  skill: string;
  rounds: number;
  right: number;
  /** Right out of the last ten rounds, as a fraction. */
  recent: number;
  lastAt: number;
}

/** One row per mode and exercise, common skills first, then by mode and skill name. */
export function summariseResults(list: readonly DigitalResult[]): SkillSummary[] {
  const groups = new Map<string, DigitalResult[]>();
  for (const r of list) {
    const key = `${r.mode}\u0000${r.skill}`;
    const g = groups.get(key) ?? [];
    g.push(r);
    groups.set(key, g);
  }
  const rows: SkillSummary[] = [];
  for (const g of groups.values()) {
    const sorted = [...g].sort((a, b) => a.at - b.at);
    const last10 = sorted.slice(-10);
    rows.push({
      mode: (sorted[0] as DigitalResult).mode,
      skill: (sorted[0] as DigitalResult).skill,
      rounds: sorted.length,
      right: sorted.filter((r) => r.ok).length,
      recent: last10.filter((r) => r.ok).length / last10.length,
      lastAt: (sorted.at(-1) as DigitalResult).at,
    });
  }
  return rows.sort((a, b) =>
    (a.mode === 'common' ? 0 : 1) - (b.mode === 'common' ? 0 : 1)
    || a.mode.localeCompare(b.mode) || a.skill.localeCompare(b.skill));
}

/** Parsed from storage, not trusted: an old or damaged entry is dropped, never shown. */
export function parseResults(raw: unknown): DigitalResult[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((r): r is DigitalResult =>
    typeof r === 'object' && r !== null
    && Number.isFinite((r as DigitalResult).at)
    && typeof (r as DigitalResult).mode === 'string'
    && typeof (r as DigitalResult).skill === 'string'
    && typeof (r as DigitalResult).ok === 'boolean').slice(-MAX_RESULTS);
}
