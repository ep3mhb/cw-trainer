/**
 * The analog multi-meter of the radio faceplates (0.16.0), ported from the
 * approved mockups (meter.js, r19): S scale with +dB in red, Po and ALC arcs,
 * the pivot on the window's bottom edge at its centre. The needle is a group
 * of its own, so the app turns it without redrawing the scale.
 */
import { S9_DB, S_UNIT_DB, SMETER_MAX_DB } from '../../core/smeter';

export interface MeterLook {
  W: number; H: number; cx: number; cy: number; R: number; A: number; fs: number;
  fg: string; red: string; blue: string; needle: string; bg: string; readout: string;
  /** Extra SVG defs and overlay (bezel shading, glass) drawn over the scale. */
  defs: string; overlay: string;
}

const rad = (d: number): number => (d * Math.PI) / 180;

/** Position 0..30 on the S scale (S1 is 0 dB here, as in core/smeter): S1 at 0, S9 at 18, +20 dB at 22, +40 at 26, +60 at 30. */
export function sScalePos(db: number): number {
  if (db <= S9_DB) return Math.max(-1, (db / S_UNIT_DB) * 2.25);
  return Math.min(30, 18 + (db - S9_DB) * 0.2);
}

export function meterSvg(o: MeterLook): string {
  const { W, H, cx, cy, R, A, fg, red, blue } = o;
  const pt = (d: number, rr: number): [number, number] => [cx + Math.sin(rad(d)) * rr, cy - Math.cos(rad(d)) * rr];
  const f = (n: number): string => n.toFixed(2);
  const arc = (a0: number, a1: number, rr: number, col: string, w: number): string => {
    const [x0, y0] = pt(a0, rr); const [x1, y1] = pt(a1, rr);
    return `<path d="M${f(x0)} ${f(y0)} A${String(rr)} ${String(rr)} 0 0 1 ${f(x1)} ${f(y1)}" stroke="${col}" stroke-width="${String(w)}" fill="none"/>`;
  };
  const tick = (a: number, r0: number, r1: number, col: string, w: number): string => {
    const [x1, y1] = pt(a, r0); const [x2, y2] = pt(a, r1);
    return `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${col}" stroke-width="${String(w)}"/>`;
  };
  const txt = (a: number, rr: number, t: string, col: string, fs: number, fw = 700): string => {
    const [x, y] = pt(a, rr);
    return `<text x="${f(x)}" y="${f(y + fs * 0.36)}" fill="${col}" font-family="Inter,system-ui,sans-serif" font-weight="${String(fw)}" font-size="${f(fs)}" text-anchor="middle" transform="rotate(${a.toFixed(1)} ${f(x)} ${f(y)})">${t}</text>`;
  };
  const fsz = o.fs;
  const sA = (i: number): number => -A + i * ((2 * A) / 30);
  let h = `<svg viewBox="0 0 ${String(W)} ${String(H)}" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><defs>${o.defs}<filter id="rf-nb" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.8"/></filter></defs>`;
  h += `<rect width="${String(W)}" height="${String(H)}" fill="${o.bg}"/>`;
  h += arc(sA(0), sA(18), R, fg, H * 0.018) + arc(sA(18), sA(30), R, red, H * 0.03);
  for (let i = 0; i <= 30; i += 1) h += tick(sA(i), R, R + (i % 2 ? H * 0.03 : H * 0.05), i > 18 ? red : fg, i % 2 ? 1 : 1.6);
  for (const [i, t] of [[0, '1'], [4.5, '3'], [9, '5'], [13.5, '7'], [18, '9']] as const) h += tick(sA(i), R, R + H * 0.07, fg, 2) + txt(sA(i), R + H * 0.135, t, fg, fsz * 1.15);
  for (const [i, t] of [[22, '+20'], [26, '+40'], [30, '+60']] as const) h += tick(sA(i), R, R + H * 0.07, red, 2) + txt(sA(i), R + H * 0.135, t, red, fsz * 1.05);
  { const [sx, sy] = pt(sA(0) - 7, R + H * 0.02); h += `<text x="${f(sx)}" y="${f(sy + fsz * 0.4)}" fill="${fg}" font-family="Inter,system-ui,sans-serif" font-weight="800" font-size="${f(fsz * 1.15)}" text-anchor="middle">S</text>`; }
  const g = H * 0.165; const A2 = A * 0.86; const pA = (x: number): number => -A2 + x * 2 * A2; const R2 = R - g;
  h += arc(pA(0), pA(1), R2, fg, H * 0.012);
  for (let k = 0; k <= 20; k += 1) h += tick(pA(k / 20), R2, R2 - (k % 5 ? H * 0.025 : H * 0.045), fg, k % 5 ? 0.9 : 1.4);
  for (const [x, t] of [[0.25, '25'], [0.5, '50'], [0.75, '75'], [1, '100%']] as const) h += txt(pA(x), R2 - H * 0.09, t, fg, fsz * 0.8, 600);
  { const [px, py] = pt(pA(0), R2); h += `<text x="${f(px - H * 0.04)}" y="${f(py + H * 0.03)}" fill="${fg}" font-family="Inter,system-ui,sans-serif" font-weight="700" font-size="${f(fsz * 0.8)}" text-anchor="end">Po</text>`; }
  const A4 = A * 0.7; const R4 = R - 2 * g + H * 0.01; const lA = (x: number): number => -A4 + x * 2 * A4;
  h += arc(lA(0), lA(0.62), R4, blue, H * 0.03) + arc(lA(0.62), lA(1), R4, red, H * 0.03);
  { const [lx, ly] = pt(lA(0), R4); h += `<text x="${f(lx - H * 0.04)}" y="${f(ly + H * 0.03)}" fill="${blue}" font-family="Inter,system-ui,sans-serif" font-weight="700" font-size="${f(fsz * 0.7)}" text-anchor="end">ALC</text>`; }
  // The needle points straight up in its group; the app turns the group.
  const len = R + H * 0.06;
  h += `<g data-r="needle" transform="rotate(${f(-A)} ${f(cx)} ${f(cy)})">`
    + `<line x1="${f(cx + 3)}" y1="${f(cy + 4)}" x2="${f(cx + 3)}" y2="${f(cy - len + 4)}" stroke="#000" stroke-opacity=".35" stroke-width="${f(H * 0.02)}" filter="url(#rf-nb)"/>`
    + `<line x1="${f(cx)}" y1="${f(cy)}" x2="${f(cx)}" y2="${f(cy - len)}" stroke="${o.needle}" stroke-width="${f(H * 0.013)}" stroke-linecap="round"/></g>`;
  h += `<text data-r="amv" x="${f(W - 12)}" y="${f(H - 10)}" fill="${o.readout}" font-family="JetBrains Mono,ui-monospace,monospace" font-weight="700" font-size="${f(fsz * 1.1)}" text-anchor="end">S1</text>`;
  h += o.overlay + '</svg>';
  return h;
}

/** The needle's angle: the S scale on receive, the Po arc while transmitting. */
export function needleAngle(A: number, db: number, txPo: number | null): number {
  if (txPo !== null) { const A2 = A * 0.86; return -A2 + txPo * 2 * A2; }
  return -A + sScalePos(Math.min(SMETER_MAX_DB, db)) * ((2 * A) / 30);
}

export const DESK_METER: MeterLook = {
  W: 320, H: 150, cx: 160, cy: 152, R: 116, A: 54, fs: 11, fg: '#eef1f6', red: '#ff4a3a', blue: '#3d7bff', needle: '#ffffff', bg: '#05070c', readout: '#f2f4f8',
  defs: '<linearGradient id="rf-bz" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".85"/><stop offset=".12" stop-color="#000" stop-opacity=".25"/><stop offset=".24" stop-color="#000" stop-opacity="0"/></linearGradient><linearGradient id="rf-gl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".3" stop-color="#fff" stop-opacity="0"/><stop offset=".32" stop-color="#fff" stop-opacity=".14"/><stop offset=".5" stop-color="#fff" stop-opacity=".03"/><stop offset=".52" stop-color="#fff" stop-opacity="0"/></linearGradient>',
  overlay: '<rect width="320" height="150" fill="url(#rf-bz)"/><rect width="320" height="150" fill="url(#rf-gl)"/>',
};

export const FIELD_METER: MeterLook = {
  W: 330, H: 200, cx: 165, cy: 203, R: 150, A: 54, fs: 12, fg: '#2a2618', red: '#b8321e', blue: '#2f5d9a', needle: '#141310', bg: 'url(#rf-g)', readout: '#2a2618',
  defs: '<radialGradient id="rf-g" cx="50%" cy="0%" r="90%"><stop offset="0" stop-color="#fff8e6"/><stop offset="1" stop-color="#e1d3ad"/></radialGradient><linearGradient id="rf-bz2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset=".14" stop-color="#000" stop-opacity=".12"/><stop offset=".25" stop-color="#000" stop-opacity="0"/></linearGradient><linearGradient id="rf-bzl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity=".3"/><stop offset=".07" stop-color="#000" stop-opacity="0"/><stop offset=".95" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".2"/></linearGradient><linearGradient id="rf-gl2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".28" stop-color="#fff" stop-opacity="0"/><stop offset=".3" stop-color="#fff" stop-opacity=".22"/><stop offset=".45" stop-color="#fff" stop-opacity=".06"/><stop offset=".47" stop-color="#fff" stop-opacity="0"/></linearGradient>',
  overlay: '<rect width="330" height="200" fill="url(#rf-bz2)"/><rect width="330" height="200" fill="url(#rf-bzl)"/><rect width="330" height="200" fill="url(#rf-gl2)"/>',
};

/**
 * How full the radios' bar meters are: their legends (1 3 5 7 9 +20 +40) sit
 * evenly spaced, so S1 to S9 fills the first two thirds and +40 dB the end.
 */
export function barFraction(db: number): number {
  if (db <= S9_DB) return Math.max(0, (db / S9_DB) * (4 / 6));
  return Math.min(1, 4 / 6 + ((db - S9_DB) / (SMETER_MAX_DB - S9_DB)) * (2 / 6));
}

/**
 * A meter movement (r23, Mohammad: the needle must move as if held by a spring, never snap).
 * A damped spring pulls the needle toward its target: quick and slightly underdamped on the way
 * up (a small overshoot, then it settles), softer on the way back, as a real d'Arsonval movement
 * with a ballistic S-meter. The needle stops against its end pegs.
 */
export interface Needle { pos: number; vel: number }
export const NEEDLE_UP = { w: 15, zeta: 0.62 };
export const NEEDLE_DOWN = { w: 7.5, zeta: 0.8 };
export function needleStep(n: Needle, target: number, dt: number, lo: number, hi: number): Needle {
  let { pos, vel } = n;
  const h = 1 / 240;
  for (let t = 0; t < dt; t += h) {
    const s = Math.min(h, dt - t);
    const { w, zeta } = target >= pos || vel > 0 ? NEEDLE_UP : NEEDLE_DOWN;
    const acc = -w * w * (pos - target) - 2 * zeta * w * vel;
    vel += acc * s;
    pos += vel * s;
    if (pos < lo) { pos = lo; vel = Math.abs(vel) * 0.25; }
    if (pos > hi) { pos = hi; vel = -Math.abs(vel) * 0.25; }
  }
  return { pos, vel };
}
