/**
 * The busy band (r36, Mohammad: "contest noise is not realistic at all").
 *
 * A real contest weekend on 40 m is not a louder hiss: it is a band full of
 * stations. Each one calls CQ TEST at its own speed, pitch and strength,
 * answers, sends a short exchange, stops, and calls again; signals rise and
 * fall with their own fading and drift a little. This file is the pure model:
 * who is on, what they send and when the key is down. band.ts draws them on
 * the waterfall, plays them through the band chain and reads them on the
 * S-meter. Practice stations only: A0 calls, never real members.
 */

import { schedule } from './timing';

export interface CrowdStation {
  id: string;
  call: string;
  /** Centre frequency, Hz; drifts a little with `driftHz`. */
  hz: number;
  /** 0..1, as Station.strength. */
  strength: number;
  wpm: number;
  /** Seconds per fade cycle and fade depth (0..1), its own path. */
  qsbPeriodS: number;
  qsbDepth: number;
  phase: number;
  /** Slow frequency wander, Hz peak, and its period in seconds. */
  driftHz: number;
  driftPeriodS: number;
  /** Key-down intervals [startS, endS], absolute on the clock passed in. */
  keyed: [number, number][];
  /** When this station's current over (and its following pause) ends. */
  busyUntilS: number;
  serial: number;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function callsign(random: () => number, taken: Set<string>): string {
  for (;;) {
    const n = random() < 0.5 ? 2 : 3;
    let c = 'A0';
    for (let i = 0; i < n; i += 1) c += LETTERS[Math.floor(random() * 26)] ?? 'A';
    if (!taken.has(c)) { taken.add(c); return c; }
  }
}

/**
 * A crowd of `count` stations spread over [startHz, endHz], none closer than
 * `minGapHz` to each other or to the frequencies in `avoidHz` (members on the band).
 */
export function makeCrowd(random: () => number, startHz: number, endHz: number, count: number, avoidHz: readonly number[] = [], minGapHz = 600): CrowdStation[] {
  const taken = new Set<string>();
  const out: CrowdStation[] = [];
  let tries = 0;
  while (out.length < count && tries < count * 60) {
    tries += 1;
    const hz = Math.round((startHz + 800 + random() * (endHz - startHz - 1600)) / 10) * 10;
    if ([...out.map((s) => s.hz), ...avoidHz].some((f) => Math.abs(f - hz) < minGapHz)) continue;
    // Most stations are middling; a few are loud locals, a few barely above the noise.
    const r = random();
    const strength = r < 0.2 ? 0.75 + random() * 0.2 : r < 0.75 ? 0.35 + random() * 0.35 : 0.12 + random() * 0.18;
    out.push({
      id: `\u0000crowd${String(out.length)}`,
      call: callsign(random, taken),
      hz,
      strength,
      wpm: 22 + Math.floor(random() * 13),
      qsbPeriodS: 6 + random() * 18,
      qsbDepth: 0.2 + random() * 0.5,
      phase: random() * Math.PI * 2,
      driftHz: random() < 0.3 ? 15 + random() * 25 : random() * 6,
      driftPeriodS: 40 + random() * 80,
      keyed: [],
      busyUntilS: 0,
      serial: 1 + Math.floor(random() * 300),
    });
  }
  return out;
}

/** What a contest station sends next: mostly CQ, sometimes a run of exchanges. */
export function nextOver(s: CrowdStation, random: () => number): string {
  const r = random();
  const other = `A0${LETTERS[Math.floor(random() * 26)] ?? 'A'}${LETTERS[Math.floor(random() * 26)] ?? 'B'}`;
  s.serial += 1;
  const nr = String(s.serial).padStart(3, '0');
  if (r < 0.55) return random() < 0.5 ? `CQ TEST ${s.call} ${s.call} TEST` : `CQ ${s.call} TEST`;
  if (r < 0.85) return `${other} 5NN ${nr}`;
  return `TU ${s.call}`;
}

/**
 * Plan the station's next over from `nowS` if it is free: the key-down
 * intervals, then a pause of a few seconds while it listens. Old intervals
 * (ended before `nowS` - 2 s) are dropped. Returns the new intervals.
 */
export function planOver(s: CrowdStation, nowS: number, random: () => number): [number, number][] {
  s.keyed = s.keyed.filter(([, end]) => end > nowS - 2);
  if (nowS < s.busyUntilS) return [];
  const text = nextOver(s, random);
  const sch = schedule(text, { characterWpm: s.wpm, effectiveWpm: s.wpm, weighting: 3 });
  const start = nowS + 0.05;
  const added = sch.tones.map((t): [number, number] => [start + t.atMs / 1000, start + (t.atMs + t.durationMs) / 1000]);
  s.keyed.push(...added);
  s.busyUntilS = start + sch.totalMs / 1000 + 1.2 + random() * 4.5;
  return added;
}

/** Key down at this instant. */
export function keyedAt(s: CrowdStation, tS: number): boolean {
  for (const [a, b] of s.keyed) if (tS >= a && tS < b) return true;
  return false;
}

/** The station's frequency now (slow drift) and its own fading level (QSB). */
export function crowdNow(s: CrowdStation, tS: number): { hz: number; level: number } {
  const hz = s.hz + s.driftHz * Math.sin((2 * Math.PI * tS) / s.driftPeriodS + s.phase);
  const swing = (Math.sin((2 * Math.PI * tS) / s.qsbPeriodS + s.phase) + 1) / 2;
  return { hz, level: s.strength * (1 - s.qsbDepth + s.qsbDepth * swing) };
}
