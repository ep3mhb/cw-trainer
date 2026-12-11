/**
 * The clock check (A60, a common skill of the digital modes), as a pure module.
 *
 * FT8 transmits in fifteen-second periods that start on the UTC clock, and a
 * station whose computer clock is wrong by more than a second or two is
 * simply not decoded by anyone: the commonest fault of a new FT8 operator,
 * and one that no amount of listening reveals. 0.16.0 teaches the check
 * before FT8 arrives, against the server's clock (`GET /api/time`, server
 * 0.12.0).
 *
 * The method is the one NTP uses, reduced to what a browser can do. Ask the
 * server for its time, noting the local clock when the question left (t0)
 * and when the answer came back (t1). If the network delay is the same both
 * ways, the server read its clock at the local midpoint (t0 + t1) / 2, so
 * the local clock's error is that midpoint minus the server's reading. The
 * uncertainty is half the round trip. Of several tries, the one with the
 * shortest round trip is the most trustworthy, so that is the one kept.
 *
 * Pure: the caller does the asking and passes in the readings.
 */

export interface ClockSample {
  /** Local clock when the request left, epoch ms. */
  sentMs: number;
  /** Local clock when the answer arrived, epoch ms. */
  receivedMs: number;
  /** The server's clock in its answer, epoch ms. */
  serverMs: number;
}

export interface ClockEstimate {
  /** How far the local clock is ahead of the server's (negative: behind), ms. */
  errorMs: number;
  /** Half the round trip of the sample used: the most the estimate can be out by. */
  uncertaintyMs: number;
  samples: number;
}

/** The estimate from the sample with the shortest round trip, or null with none usable. */
export function estimateClock(samples: readonly ClockSample[]): ClockEstimate | null {
  const usable = samples.filter((s) =>
    Number.isFinite(s.sentMs) && Number.isFinite(s.receivedMs) && Number.isFinite(s.serverMs) && s.receivedMs >= s.sentMs);
  if (usable.length === 0) return null;
  let best = usable[0] as ClockSample;
  for (const s of usable) if (s.receivedMs - s.sentMs < best.receivedMs - best.sentMs) best = s;
  const midpoint = (best.sentMs + best.receivedMs) / 2;
  return {
    errorMs: Math.round(midpoint - best.serverMs),
    uncertaintyMs: Math.round((best.receivedMs - best.sentMs) / 2),
    samples: usable.length,
  };
}

export type ClockVerdict = 'good' | 'usable' | 'fix';

/**
 * What the error means for FT8. Decoders accept a timing error of roughly
 * ±2 s at worst, and a station near that edge loses decodes, so the advice
 * is stricter than the limit: within half a second is good, within a second
 * works, beyond it the member should set their clock.
 */
export function clockVerdict(estimate: ClockEstimate): ClockVerdict {
  const worst = Math.abs(estimate.errorMs) + estimate.uncertaintyMs;
  if (worst <= 500) return 'good';
  if (worst <= 1000) return 'usable';
  return 'fix';
}

/** The error as a member reads it: "0.3 s fast", "1.2 s slow", "right". */
export function describeClockError(errorMs: number): string {
  const s = Math.abs(errorMs) / 1000;
  if (s < 0.05) return 'right';
  return `${s.toFixed(1)} s ${errorMs > 0 ? 'fast' : 'slow'}`;
}
