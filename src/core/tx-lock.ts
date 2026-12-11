/**
 * When the On air dial is locked (Mohammad, 10 Dec 2026): while you
 * transmit, as many radios lock the VFO in transmit. A CW over counts as
 * running while the key is down and until a pause longer than `holdMs`
 * after the last key event; an RTTY over while its tones are sounding.
 *
 * Pure: no audio, no DOM.
 */

export const TX_HOLD_MS = 1200;

export function cwOverRunning(nowMs: number, keyDown: boolean, lastKeyAtMs: number, holdMs = TX_HOLD_MS): boolean {
  return keyDown || (lastKeyAtMs > 0 && nowMs - lastKeyAtMs < holdMs);
}

export function rttyOverRunning(now: number, over: { from: number; to: number } | undefined): boolean {
  return over !== undefined && now >= over.from && now < over.to;
}
