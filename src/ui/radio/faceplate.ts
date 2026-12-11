/**
 * The selectable radio faceplates of the On air tab (0.16.0). The markup and
 * styles come from the approved r23 mockups (templates.ts, faceplates.css);
 * this file fills them from the band's state and wires every control to the
 * same actions the band's own (hidden) buttons take. band.ts owns the radio's
 * logic; a faceplate only shows it and reports presses.
 */
import { SPRITE_DATA } from './image-data';
import './faceplates.css';
import './faceplate-extra.css';
import { DESK, FIELD } from './templates';
import { barFraction, DESK_METER, FIELD_METER, meterSvg, needleAngle, needleStep, type Needle } from './meter-svg';
import { decodeLines, faceFrequency, readRadioBackdrop, readSwitches, writeSwitches, type DecodeChar, type RadioSkin, type RadioSwitches } from './skins';
import { sLabel } from '../../core/smeter';
import type { ModeId } from '../../core/modes';

export interface FaceMode { id: ModeId; label: string; live: boolean; since: string }

export interface FaceState {
  freqHz: number;
  mode: ModeId;
  modes: readonly FaceMode[];
  /** "45.45 Bd · 170 Hz" in RTTY, the filter width in CW. */
  rate: string;
  /** RTTY decoder speed (Bd) and shift (Hz), set from the radio's display. */
  baud: number;
  shift: number;
  call: string;
  /** The member's callsign for the nameplate, and a word under it (training, unconfirmed). */
  plateCall: string;
  plateNote: string;
  /** How the link to the band stands, in a word or two. */
  bandText: string;
  onAir: number;
  /** Off the band after Leave: POWER and the leave key say Join. */
  left: boolean;
  /** On the band and connected: Find, Listen and CQ work. */
  canAct: boolean;
  /** POWER: off darkens the radio, silences it and ignores every control but POWER. */
  powered: boolean;
  calling: boolean;
  /** Transmitting now: tuning is locked. */
  tx: boolean;
  /** A turn of the dial was refused while transmitting: flash the lock. */
  lockFlash: boolean;
  segment: readonly [number, number];
  bandName: string;
  /** The band conditions preset, for the NOISE knob's label. */
  noise: string;
  /** AF GAIN position 0..1 and NOISE switch position, to keep the knobs in step with Settings (r26). */
  afPos?: number;
  noiseIndex?: number;
}

export interface FaceEvents {
  tune(hz: number): void;
  next(dir: 1 | -1): void;
  mode(id: ModeId): void;
  find(): void;
  listen(): void;
  cq(): void;
  power(): void;
  /** Leave the band, or join it again, with the radio left on. */
  leave(): void;
  /** Step the RTTY decoder's speed or shift to its next value. */
  rtty(what: 'baud' | 'shift'): void;
  /** NOISE selector switch: 0..3, the band-condition presets in order (r26). */
  noise(index: number): void;
  /** AF GAIN pot position 0..1 (r26: a volume control with end stops). */
  volume(position: number): void;
}

export interface Faceplate {
  node: HTMLElement;
  /** Where the band scope goes. */
  slot: HTMLElement | null;
  set(s: FaceState): void;
  meter(db: number, txPo: number | null): void;
  decode(text: string, who: 'mine' | 'them'): void;
  /** 3D waterfall chosen with the 2D / 3D key. */
  w3(): boolean;
  dispose(): void;
}

/** Sprite sheet facts from render.py: size, the cap centre, and the cap diameter it was drawn at. */
const SPRITES = {
  // fx/fy: the centre of the spun face inside the chrome ring (measured from the picture, r24; r28 the
  // picture was redrawn so the ring is an exact circle, it was 3.7 % flatter than wide); the
  // knob is seen a little from above, so the face sits 29 px below the body centre cx/cy.
  main: { w: 804, h: 964, cx: 402, cy: 530.2, d: 536, fx: 402.0, fy: 560.5 },
  // r26: the cap and its knurled chrome ring are centred at fx/fy (17 px below the body centre); the
  // pointer once drawn into this picture is gone, the turning one is drawn over it.
  iknob: { w: 174, h: 208, cx: 87, cy: 114.4, d: 116, fx: 86.4, fy: 131.45 },
  jack2: { w: 126, h: 151, cx: 63, cy: 83.05, d: 84 },
  mic: { w: 225, h: 270, cx: 112.5, cy: 148.5, d: 150 },
} as const;
/**
 * The sprites travel inside the bundle as data URLs (r22): on Mohammad's Mac the PNG files that the copy
 * step had rewritten (it adds a C2PA metadata block) showed as broken images, so no file is fetched.
 */
const asset = (name: string): string => SPRITE_DATA[name] ?? '';

function sprite(host: HTMLElement, name: keyof typeof SPRITES): void {
  const s = SPRITES[name];
  const img = document.createElement('img');
  img.className = 'rf-spr';
  img.alt = '';
  img.draggable = false;
  img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
  img.src = asset(name);
  img.style.width = `${String((s.w / s.d) * 100)}%`;
  img.style.left = `${String(50 - (s.cx / s.d) * 100)}%`;
  img.style.top = `${String(50 - (s.cy / s.d) * 100)}%`;
  host.append(img);
}

/** Turn a knob's moving parts about the centre of its face in the picture, not its body (r24/r26). */
function centreOnFace(host: HTMLElement, m: { cx: number; cy: number; d: number; fx: number; fy: number }): void {
  const rotEl = host.querySelector<HTMLElement>('.rf-rot');
  if (!rotEl) return;
  const dy = ((m.fy - m.cy) / m.d) * 100;
  const dx = ((m.fx - m.cx) / m.d) * 100;
  rotEl.style.inset = `${dy.toFixed(2)}% ${(-dx).toFixed(2)}% ${(-dy).toFixed(2)}% ${dx.toFixed(2)}%`;
}

/** A knob that turns: drag round it, the wheel, or arrow keys. Reports whole detents. */
interface Spinner { off: () => void; nudge: (deg: number) => void }
function spinner(host: HTMLElement, opts: { detentsPerTurn: number; label: string; mark: 'dimple' | 'tick'; onDetents: (n: number) => void }): Spinner {
  const rot = document.createElement('div');
  rot.className = 'rf-rot';
  rot.append(Object.assign(document.createElement('i'), { className: opts.mark === 'dimple' ? 'rf-dim' : 'rf-tick' }));
  host.append(rot);
  host.tabIndex = 0;
  host.setAttribute('role', 'slider');
  host.setAttribute('aria-label', opts.label);
  host.classList.add('rf-turn');
  let angle = 0;
  let acc = 0;
  const per = 360 / opts.detentsPerTurn;
  const turn = (deg: number): void => {
    angle += deg;
    rot.style.transition = '';
    rot.style.transform = `rotate(${angle.toFixed(1)}deg)`;
    acc += deg / per;
    const whole = acc > 0 ? Math.floor(acc) : Math.ceil(acc);
    if (whole !== 0) { acc -= whole; opts.onDetents(whole); }
  };
  let last: number | null = null;
  const at = (e: PointerEvent): number => {
    const b = host.getBoundingClientRect();
    return (Math.atan2(e.clientY - (b.top + b.height / 2), e.clientX - (b.left + b.width / 2)) * 180) / Math.PI;
  };
  const down = (e: PointerEvent): void => { last = at(e); host.setPointerCapture(e.pointerId); host.focus(); e.preventDefault(); };
  const move = (e: PointerEvent): void => {
    if (last === null) return;
    const a = at(e);
    let d = a - last;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    last = a;
    turn(d);
  };
  const up = (): void => { last = null; };
  const wheel = (e: WheelEvent): void => { e.preventDefault(); turn((e.deltaY < 0 ? 1 : -1) * per * (e.shiftKey ? 10 : 1)); };
  const key = (e: KeyboardEvent): void => {
    const big = e.shiftKey ? 10 : 1;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { turn(per * big); e.preventDefault(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { turn(-per * big); e.preventDefault(); }
  };
  host.addEventListener('pointerdown', down);
  host.addEventListener('pointermove', move);
  host.addEventListener('pointerup', up);
  host.addEventListener('pointercancel', up);
  host.addEventListener('wheel', wheel, { passive: false });
  host.addEventListener('keydown', key);
  return {
    off: () => { host.removeEventListener('wheel', wheel); },
    // r22 (Mohammad): the knob turns with every frequency change made elsewhere (waterfall, keys, Next).
    nudge: (deg: number) => {
      angle += Math.max(-1080, Math.min(1080, deg));
      rot.style.transition = 'transform 0.35s cubic-bezier(.2,.7,.3,1)';
      rot.style.transform = `rotate(${angle.toFixed(1)}deg)`;
    },
  };
}

/**
 * A knob with end stops or click positions (r26, Mohammad): AF GAIN is a pot that turns from about
 * 7 o'clock to 5 o'clock and no further; NOISE is a 4-way selector switch that snaps to each position.
 * The pointer and the knurled ring turn together. `stops` are the switch angles; without them the
 * knob moves freely between lo and hi.
 */
interface Bounded { set: (angle: number) => void; dragging: () => boolean }
function boundedKnob(host: HTMLElement, o: { label: string; lo: number; hi: number; stops?: readonly number[]; wheelDeg: number;
  onAngle: (angle: number, final: boolean) => void }): Bounded {
  const rot = document.createElement('div');
  rot.className = 'rf-rot';
  rot.append(Object.assign(document.createElement('i'), { className: 'rf-tick' }));
  host.append(rot);
  host.tabIndex = 0;
  host.setAttribute('role', 'slider');
  host.setAttribute('aria-label', o.label);
  host.classList.add('rf-turn');
  let angle = o.stops ? (o.stops[0] ?? o.lo) : o.lo;
  let raw = angle;
  const show = (a: number, glide: boolean): void => {
    rot.style.transition = glide ? 'transform 0.12s ease-out' : '';
    rot.style.transform = `rotate(${a.toFixed(1)}deg)`;
  };
  const snap = (a: number): number => {
    if (!o.stops) return Math.max(o.lo, Math.min(o.hi, a));
    let best = o.stops[0] ?? 0;
    for (const st of o.stops) if (Math.abs(st - a) < Math.abs(best - a)) best = st;
    return best;
  };
  const moveTo = (a: number, final: boolean): void => {
    raw = Math.max(o.lo, Math.min(o.hi, a));
    const next = snap(raw);
    const changed = next !== angle;
    angle = next;
    show(o.stops ? angle : raw, !!o.stops);
    if (changed || final) o.onAngle(angle, final);
  };
  let last: number | null = null;
  const at = (e: PointerEvent): number => {
    const b = host.getBoundingClientRect();
    return (Math.atan2(e.clientY - (b.top + b.height / 2), e.clientX - (b.left + b.width / 2)) * 180) / Math.PI;
  };
  host.addEventListener('pointerdown', (e) => { last = at(e); raw = angle; host.setPointerCapture(e.pointerId); host.focus(); e.preventDefault(); });
  host.addEventListener('pointermove', (e) => {
    if (last === null) return;
    const a = at(e);
    let d = a - last;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    last = a;
    moveTo(raw + d, false);
  });
  const up = (): void => { if (last !== null) { last = null; moveTo(raw, true); raw = angle; } };
  host.addEventListener('pointerup', up);
  host.addEventListener('pointercancel', up);
  const stepBy = (dir: number): void => {
    if (o.stops) {
      const i = o.stops.indexOf(angle);
      const j = Math.max(0, Math.min(o.stops.length - 1, i + dir));
      moveTo(o.stops[j] ?? angle, true);
    } else moveTo(angle + dir * o.wheelDeg, true);
    raw = angle;
  };
  host.addEventListener('wheel', (e) => { e.preventDefault(); stepBy(e.deltaY < 0 ? 1 : -1); }, { passive: false });
  host.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { stepBy(1); e.preventDefault(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { stepBy(-1); e.preventDefault(); }
  });
  show(angle, false);
  return {
    set: (a: number) => { if (last !== null) return; angle = snap(a); raw = angle; show(angle, false); },
    dragging: () => last !== null,
  };
}

/** The printed scale round a small knob: ticks over the pot's sweep, or the switch positions with names. */
function knobScale(kw: HTMLElement, o: { lo: number; hi: number; ticks: readonly number[]; labels: readonly { at: number; text: string }[] }): void {
  kw.classList.add('rf-scaled');
  const R = 50; const c = 60;
  const pt = (a: number, r: number): [number, number] => [c + r * Math.sin((a * Math.PI) / 180), c - r * Math.cos((a * Math.PI) / 180)];
  let h = '';
  for (const a of o.ticks) {
    const big = a === o.lo || a === o.hi || o.labels.some((l) => Math.abs(l.at - a) < 1);
    const [x1, y1] = pt(a, big ? 40 : 42); const [x2, y2] = pt(a, 47);
    h += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="currentColor" stroke-width="${big ? 2 : 1.3}" stroke-linecap="round"/>`;
  }
  for (const l of o.labels) {
    const [x, y] = pt(l.at, R + 6);
    h += `<text x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}" text-anchor="middle" fill="currentColor" font-family="Inter,system-ui,sans-serif" font-weight="800" font-size="6.8" letter-spacing=".03em">${l.text}</text>`;
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 120 120');
  svg.setAttribute('class', 'rf-scale');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = h;
  kw.append(svg);
}
export const AF_LO = -150;
export const AF_HI = 150;
export const NOISE_STOPS: readonly number[] = [-45, -15, 15, 45];
export const NOISE_NAMES: readonly string[] = ['QUIET', 'NORMAL', 'POOR', 'BUSY'];

const q = <T extends Element = HTMLElement>(root: ParentNode, sel: string): T => {
  const e = root.querySelector<T & Element>(sel);
  if (!e) throw new Error(`faceplate: ${sel} missing`);
  return e as T;
};
const setText = (e: Element | null | undefined, t: string): void => { if (e && e.textContent !== t) e.textContent = t; };
const utcClock = (): string => new Date().toISOString().slice(11, 16);
const STEP_TEXT: Record<string, number> = { '−1k': -1000, '−100': -100, '−10': -10, '+10': 10, '+100': 100, '+1k': 1000 };

export function buildFaceplate(skin: RadioSkin, ev: FaceEvents): Faceplate {
  const sw: RadioSwitches = readSwitches();
  const saveSw = (): void => { writeSwitches(sw); };
  const kind = skin === 'handheld' ? 'desk' : skin;
  const designW = skin === 'handheld' ? 372 : kind === 'desk' ? 1400 : 1240;

  const wrap = document.createElement('div');
  wrap.className = `rf-wrap rf-wrap-${skin}`;
  const root = document.createElement('div');
  root.className = `rf rf-${kind} flat noknob${skin === 'handheld' ? ' phone' : ''}`;
  root.innerHTML = kind === 'desk' ? DESK : FIELD;
  wrap.append(root);
  // r30: the radio stands on a backdrop (default mid-grey studio); data-bg picks it, so a Settings
  // choice only has to change the attribute. Padding lives on this outer box: the radio scales to the
  // width of .rf-wrap inside it.
  const stage = document.createElement('div');
  stage.className = `rf-stage rf-stage-${skin}`;
  stage.dataset['bg'] = readRadioBackdrop();
  stage.append(wrap);
  root.querySelectorAll<HTMLImageElement>('img[data-r="logo"]').forEach((img) => {
    img.src = `${import.meta.env.BASE_URL}brand/resonik-logo-reversed-tight.svg`;
    img.draggable = false;
  });
  root.querySelectorAll('button').forEach((b) => { b.type = 'button'; });

  // ---- the case in 3D (r20, Mohammad: "we agreed 3d with case stand and top case") ----
  // The desk and field radios stand on the desk as in the approved mockups: the vented lid seen
  // from a little above, two feet and a floor shadow. Drawn in CSS 3D, so the live front stays as is.
  if (skin === 'desk' || skin === 'field') {
    root.classList.add('rf-3d');
    const W = designW;
    const D = 380;
    const olive = kind === 'field';
    const shade = (v: number): string => olive
      ? `rgb(${String(Math.round(v * 1.35))},${String(Math.round(v * 1.43))},${String(Math.round(v * 1.3))})`
      : `rgb(${String(Math.round(v))},${String(Math.round(v * 1.03))},${String(Math.round(v * 1.1))})`;
    const slots: string[] = [];
    const cols = Math.floor((W - 300) / 20);
    const x0 = (W - cols * 20) / 2;
    for (let row = 0; row < 5; row++) for (let k = 0; k < cols; k++) slots.push(`<rect x="${String(x0 + k * 20)}" y="${String(60 + row * 40)}" width="9" height="26" rx="3"/>`);
    const lid = document.createElement('div');
    lid.className = 'rf-lid';
    lid.setAttribute('aria-hidden', 'true');
    lid.innerHTML = `<svg viewBox="0 0 ${String(W)} ${String(D)}" width="${String(W)}" height="${String(D)}" preserveAspectRatio="none">`
      + `<defs><linearGradient id="rfLidG${skin}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(28)}"/><stop offset="1" stop-color="${shade(40)}"/></linearGradient>`
      + `<linearGradient id="rfLidH${skin}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity="0.16"/></linearGradient></defs>`
      + `<rect width="${String(W)}" height="${String(D)}" rx="16" fill="url(#rfLidG${skin})"/><rect y="${String(D / 2)}" width="${String(W)}" height="${String(D / 2)}" fill="url(#rfLidG${skin})"/>`
      + `<g fill="#060607">${slots.join('')}</g>`
      + `<rect y="${String(D - 30)}" width="${String(W)}" height="30" fill="url(#rfLidH${skin})"/></svg>`;
    const feet = [110, W - 260].map((x) => { const f = document.createElement('i'); f.className = 'rf-foot'; f.style.left = `${String(x)}px`; return f; });
    const floor = Object.assign(document.createElement('i'), { className: 'rf-floor' });
    root.prepend(floor, lid, ...feet);
  }

  const cleanups: (() => void)[] = [];
  let powered = true;
  const on = (e: Element | null, f: () => void): void => {
    if (!e) return;
    const h = (ev2: Event): void => { ev2.preventDefault(); if (powered || e === power) f(); };
    e.addEventListener('click', h);
  };

  // ---- sprites on knobs and sockets ----
  root.querySelectorAll<HTMLElement>('.knobsm').forEach((k) => { sprite(k, 'iknob'); });
  root.querySelectorAll<HTMLElement>('.jack').forEach((k) => { sprite(k, 'jack2'); });
  root.querySelectorAll<HTMLElement>('.mic').forEach((k) => { sprite(k, 'mic'); });
  /** Hz the tuning knob itself asked for since the last set(), so only other changes turn it (r22). */
  let knobHz = 0;
  let tuneSpin: { sp: Spinner; degPerHz: number } | null = null;
  const mainKnob = root.querySelector<HTMLElement>(kind === 'desk' ? '.mdial .mk' : '.dial .knob');
  if (mainKnob) {
    sprite(mainKnob, 'main');
    const sp = spinner(mainKnob, { detentsPerTurn: 100, label: 'Main dial', mark: 'dimple', onDetents: (n) => { if (!powered) return; knobHz += n * 10; ev.tune(n * 10); } });
    cleanups.push(sp.off);
    tuneSpin = { sp, degPerHz: 360 / 1000 };
    // The finger dimple turns about the centre of the spun face, not the body centre (r24, Mohammad:
    // "its location must not be changed"): otherwise it drifted between the rim and the middle.
    centreOnFace(mainKnob, SPRITES.main);
  }
  const af = root.querySelector<HTMLElement>('.knobsm[data-k="af"]');
  const noise = root.querySelector<HTMLElement>('.knobsm[data-k="noise"]');
  // r26 (Mohammad): AF GAIN is a volume pot with end stops; NOISE a 4-position switch for the band
  // conditions. Both turn as one piece (pointer and knurled ring) about the centre of the cap.
  let afKnob: Bounded | null = null;
  let noiseKnob: Bounded | null = null;
  if (af) {
    afKnob = boundedKnob(af, { label: 'AF gain (volume)', lo: AF_LO, hi: AF_HI, wheelDeg: 15,
      onAngle: (a) => { if (powered) ev.volume((a - AF_LO) / (AF_HI - AF_LO)); } });
    if (af.parentElement) knobScale(af.parentElement, { lo: AF_LO, hi: AF_HI, ticks: Array.from({ length: 11 }, (_, n) => AF_LO + n * 30),
      labels: [{ at: -128, text: 'MIN' }, { at: 128, text: 'MAX' }] });
  }
  if (noise) {
    noiseKnob = boundedKnob(noise, { label: 'Noise: band conditions switch', lo: -55, hi: 55, stops: NOISE_STOPS, wheelDeg: 40,
      onAngle: (a) => { if (powered) ev.noise(NOISE_STOPS.indexOf(a)); } });
    if (noise.parentElement) knobScale(noise.parentElement, { lo: -45, hi: 45, ticks: NOISE_STOPS,
      labels: NOISE_STOPS.map((at, n) => ({ at, text: NOISE_NAMES[n] ?? '' })) });
  }
  for (const k of [af, noise]) {
    if (!k) continue;
    centreOnFace(k, SPRITES.iknob);
    k.querySelector('.rf-rot')?.prepend(Object.assign(document.createElement('i'), { className: 'rf-knurl' }));
  }

  // ---- switches: LAMP, METER, 2D / 3D ----
  const lampKeys = root.querySelectorAll('.lampk');
  const meterKey = root.querySelector('[data-r="mk"]');
  const w3Key = root.querySelector('[data-r="w3k"]');
  function applySwitches(): void {
    root.classList.toggle('night', sw.night);
    root.classList.toggle('an', sw.analog);
    root.classList.toggle('w3', sw.w3);
    lampKeys.forEach((k) => { k.classList.toggle('ledamber', sw.night); k.setAttribute('aria-pressed', String(sw.night)); });
    if (meterKey) {
      meterKey.classList.toggle('ledamber', sw.analog);
      meterKey.classList.toggle('ledon', !sw.analog);
      setText(root.querySelector('[data-r="mks"]'), sw.analog ? 'analog' : 'digital');
    }
    if (w3Key) { w3Key.classList.toggle('ledamber', sw.w3); w3Key.classList.toggle('ledon', !sw.w3); }
    setText(root.querySelector('[data-r="sr"]'), sw.w3 ? '3D' : '2D');
  }
  lampKeys.forEach((k) => { on(k, () => { sw.night = !sw.night; saveSw(); applySwitches(); }); });
  on(meterKey, () => { sw.analog = !sw.analog; saveSw(); applySwitches(); });
  on(w3Key, () => { sw.w3 = !sw.w3; saveSw(); applySwitches(); });
  applySwitches();

  // ---- analog meters ----
  const look = kind === 'desk' ? DESK_METER : FIELD_METER;
  const svgHost = root.querySelector('svg[data-r="am"]');
  let needleG: SVGGElement | null = null;
  let needleText: SVGTextElement | null = null;
  if (look && svgHost) {
    svgHost.outerHTML = meterSvg(look);
    needleG = root.querySelector('g[data-r="needle"]');
    needleText = root.querySelector('text[data-r="amv"]');
  }

  // ---- keys ----
  const modeBox = root.querySelector<HTMLElement>(kind === 'desk' ? '.soft' : '.modes');
  let modeSig = '';
  function renderModes(s: FaceState): void {
    const sig = `${s.mode}|${s.modes.map((m) => `${m.id}${m.live ? '1' : '0'}`).join(',')}`;
    if (sig === modeSig || !modeBox) return;
    modeSig = sig;
    modeBox.querySelectorAll(kind === 'desk' ? 'b' : 'button').forEach((b) => { b.remove(); });
    for (const m of s.modes) {
      const b = document.createElement(kind === 'desk' ? 'b' : 'button');
      b.className = `${kind === 'desk' ? '' : 'k '}${m.id === s.mode ? 'on' : ''}${m.live ? '' : ' dim'}`.trim();
      b.textContent = m.label;
      b.setAttribute('role', 'button');
      b.setAttribute('aria-pressed', String(m.id === s.mode));
      if (m.live) {
        b.tabIndex = 0;
        b.addEventListener('click', () => { if (m.id !== s.mode) ev.mode(m.id); });
      } else {
        b.setAttribute('aria-disabled', 'true');
        b.title = `${m.label}: coming in version ${m.since}`;
        b.append(Object.assign(document.createElement('small'), { textContent: `in ${m.since.replace(/\.0$/, '')}` }));
      }
      modeBox.append(b);
    }
  }

  // Tuning steps and Next, found by their legends.
  root.querySelectorAll<HTMLElement>('.hk, .k').forEach((b) => {
    const t = (b.textContent ?? '').trim();
    if (t in STEP_TEXT) on(b, () => { ev.tune(STEP_TEXT[t] as number); });
    else if (t === '◂ Next') on(b, () => { ev.next(-1); });
    else if (t === 'Next ▸') on(b, () => { ev.next(1); });
  });

  // Find, Listen, CQ, Leave/Join and POWER.
  let find: Element | null = null; let listen: Element | null = null; let cq: Element | null = null; let leave: Element | null = null; let power: Element | null = null;
  if (kind === 'desk') {
    const below = root.querySelectorAll('.below .hk');
    [find, listen, cq, leave] = [below[0] ?? null, below[1] ?? null, below[2] ?? null, below[3] ?? null];
    power = root.querySelector('.left .hk');
  } else {
    const ops = root.querySelectorAll('.ops .k');
    [find, listen, cq, leave] = [ops[0] ?? null, ops[1] ?? null, ops[2] ?? null, ops[3] ?? null];
    power = root.querySelector('.sock .k.pw:not(.lampk)');
  }
  on(find, () => { if (lastState?.canAct) ev.find(); });
  on(listen, () => { if (lastState?.canAct) ev.listen(); });
  on(cq, () => { if (lastState?.canAct) ev.cq(); });
  on(leave, () => { ev.leave(); });
  on(power, () => { ev.power(); });
  // Enter or Space on the desk's mode keys and the RTTY settings in the display.
  root.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if ((e.key === 'Enter' || e.key === ' ') && t.getAttribute('role') === 'button' && t.tagName !== 'BUTTON') { e.preventDefault(); t.click(); }
  });

  // ---- the LCD ----
  const slot = root.querySelector<HTMLElement>('[data-r="slot"]');
  const dec = root.querySelector<HTMLElement>('[data-r="dec"]');
  const decHost: HTMLElement | null = dec;
  // r35: larger type (Mohammad: the copy was too small), so fewer characters a line and three lines.
  const decWidth = skin === 'handheld' ? 40 : kind === 'field' ? 50 : 58;
  const DEC_LINES = 3;
  const copy: DecodeChar[] = [];
  let decDirty = true;
  function paintDecode(): void {
    if (!decHost || !decDirty) return;
    decDirty = false;
    const lines = decodeLines(copy, decWidth, DEC_LINES);
    while (lines.length < DEC_LINES) lines.unshift([]);
    decHost.replaceChildren(...lines.map((line, i) => {
      const div = document.createElement('div');
      let run: HTMLSpanElement | null = null;
      for (const ch of line) {
        if (!run || run.classList.contains('rf-mine') !== ch.mine) {
          run = document.createElement('span');
          if (ch.mine) run.className = 'rf-mine';
          div.append(run);
        }
        run.textContent += ch.c;
      }
      if (i === lines.length - 1) div.append(Object.assign(document.createElement('span'), { className: 'cur', textContent: '▌' }));
      if (!div.childNodes.length) div.textContent = ' ';
      return div;
    }));
  }

  // The field radio's status row: kept by reference, with a rate reading added before RX/TX.
  const fieldStatus = Array.from(root.querySelectorAll('.status > span'));
  let fieldRate: HTMLElement | null = null;
  if (kind === 'field' && fieldStatus[5]) {
    fieldRate = document.createElement('span');
    fieldRate.className = 'rf-rate';
    fieldStatus[5].before(fieldRate);
  }
  /** The RTTY speed and shift in the display; each is a touch control that steps the decoder. */
  function paintRate(host: Element | null, s: FaceState, sep: string, bd: string, hz: string): void {
    if (!host) return;
    if (s.mode !== 'rtty') { if (host.querySelector('[data-set]')) host.textContent = ''; setText(host, s.rate); return; }
    const sig = `${String(s.baud)}|${String(s.shift)}`;
    if (host.getAttribute('data-sig') === sig) return;
    host.setAttribute('data-sig', sig);
    const mk = (what: 'baud' | 'shift', text: string): HTMLElement => {
      const e = document.createElement('span');
      e.className = 'rf-set';
      e.dataset.set = what;
      e.setAttribute('role', 'button');
      e.tabIndex = 0;
      e.title = what === 'baud' ? 'Decoder speed: tap for the next one' : 'Decoder shift: tap for the next one';
      e.textContent = text;
      return e;
    };
    host.replaceChildren(mk('baud', `${String(s.baud)}${bd}`), document.createTextNode(sep), mk('shift', `${String(s.shift)}${hz}`));
  }
  root.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-set]');
    if (!t || !powered) return;
    e.preventDefault();
    ev.rtty(t.dataset.set === 'shift' ? 'shift' : 'baud');
  });

  // Space must not scroll the page under the radio while you work the key (r18).
  const noScroll = (e: KeyboardEvent): void => {
    if (e.key !== ' ') return;
    const t = e.target as Element | null;
    if (t === document.body || t === document.documentElement || t?.closest?.('.paddle-pad, .rf-wrap') ) e.preventDefault();
  };
  window.addEventListener('keydown', noScroll);
  cleanups.push(() => { window.removeEventListener('keydown', noScroll); });

  // The callsign nameplate: brushed metal with two screws, fixed on the case (r19).
  const plate = document.createElement('div');
  plate.className = 'rf-plate';
  plate.setAttribute('aria-label', 'Your callsign');
  plate.innerHTML = '<i class="rf-screw"></i><span class="rf-pc"></span><small class="rf-pn"></small><i class="rf-screw"></i>';
  (root.querySelector('.box .front') ?? root.querySelector('.radio'))?.append(plate);

  let lastState: FaceState | null = null;
  const scale = (): void => {
    const avail = wrap.clientWidth || designW;
    const s = Math.min(1, avail / designW);
    root.style.transform = `scale(${s.toFixed(4)})`;
    root.style.left = `${String(Math.max(0, (avail - designW * s) / 2))}px`;
    wrap.style.height = `${String(Math.ceil(root.offsetHeight * s))}px`;
  };
  const ro = new ResizeObserver(scale);
  ro.observe(wrap);
  cleanups.push(() => { ro.disconnect(); });

  function set(s: FaceState): void {
    const prev = lastState;
    lastState = s;
    if (prev && tuneSpin && prev.freqHz !== s.freqHz) {
      const other = s.freqHz - prev.freqHz - knobHz;
      if (other !== 0) tuneSpin.sp.nudge(other * tuneSpin.degPerHz);
    }
    knobHz = 0;
    if (afKnob && s.afPos !== undefined) afKnob.set(AF_LO + s.afPos * (AF_HI - AF_LO));
    if (noiseKnob && s.noiseIndex !== undefined && s.noiseIndex >= 0) noiseKnob.set(NOISE_STOPS[s.noiseIndex] ?? 0);
    powered = s.powered;
    setText(plate.querySelector('.rf-pc'), s.plateCall);
    const pn = plate.querySelector<HTMLElement>('.rf-pn');
    if (pn) { setText(pn, s.plateNote.toUpperCase()); pn.hidden = !s.plateNote; }
    root.classList.toggle('rf-poweroff', !s.powered);
    renderModes(s);
    const f = faceFrequency(s.freqHz);
    const label = s.modes.find((m) => m.id === s.mode)?.label ?? s.mode.toUpperCase();
    const tx = s.tx && s.powered;
    root.classList.toggle('tx', tx && kind !== 'field');
    root.querySelector('.radio')?.classList.toggle('tx-state', tx);
    root.classList.toggle('rf-left', s.left);
    root.classList.toggle('rf-flash', s.lockFlash);
    root.classList.toggle('rf-cw', s.mode === 'cw');
    const cqText = s.calling ? 'Calling CQ' : 'Call CQ here';
    const leaveText = s.left && s.powered ? 'Join the band' : 'Leave the band';
    for (const b of [find, listen, cq]) b?.classList.toggle('rf-off', !s.canAct);
    leave?.classList.toggle('rf-off', !s.powered);
    if (kind === 'desk') {
      if (!prev || prev.freqHz !== s.freqHz) q(root, '[data-r="fq"]').innerHTML = `${f.main}.<small>${f.small}</small>`;
      const trx = q(root, '[data-r="trx"]');
      setText(trx, tx ? 'TX' : 'RX'); trx.className = `chip ${tx ? 'tx' : 'rx'}`;
      setText(root.querySelector('.chip.mode'), label);
      paintRate(root.querySelector('[data-r="bd"]'), s, ' · ', ' Bd', ' Hz');
      const chips = root.querySelectorAll('.sbar .chip');
      setText(chips[3], s.call);
      setText(root.querySelector('.chip.band'), `BAND · ${s.bandText}`);
      setText(chips[5], `ON AIR ${String(s.onAir)}`);
      const clock = root.querySelector('.sbar .clock');
      if (clock?.firstChild) clock.firstChild.textContent = utcClock();
      setText(root.querySelector('.vfo .hd span:last-child'), `${s.bandName} · ${label}`);
      setText(root.querySelector('[data-r="sl"]'), `${s.mode === 'cw' ? 'CW' : label} · ${(s.segment[0] / 1e6).toFixed(3)} – ${(s.segment[1] / 1e6).toFixed(3)} MHz · span ${String(Math.round((s.segment[1] - s.segment[0]) / 1000))} kHz`);
      setText(cq, cqText);
      setText(leave, leaveText);
      const pw = power as HTMLElement | null;
      if (pw) { pw.classList.toggle('ledon', s.powered); const sm = pw.querySelector('small'); setText(sm, !s.powered ? 'off' : s.left ? 'off the band' : 'on the band'); }
    } else {
      if (!prev || prev.freqHz !== s.freqHz) q(root, '.freq').innerHTML = `${f.main}<span class="sm">.${f.small}</span><span class="unit">MHz</span>`;
      const st = fieldStatus;
      if (fieldRate) { fieldRate.hidden = s.mode === 'cw'; if (s.mode !== 'cw') paintRate(fieldRate, s, ' · ', ' BD', ' HZ'); }
      setText(st[1], label); setText(st[2], s.call); setText(st[3], s.bandText.toUpperCase()); setText(st[4], `ON AIR ${String(s.onAir)}`); setText(st[5], tx ? 'TX' : 'RX');
      st[5]?.classList.toggle('on', tx);
      const lbl = root.querySelector('.scope .lbl');
      setText(lbl, `${(s.segment[0] / 1e6).toFixed(3)} — ${(s.segment[1] / 1e6).toFixed(3)} MHz · span ${String(Math.round((s.segment[1] - s.segment[0]) / 1000))} kHz`);
      const ends = root.querySelectorAll('.tbar .ends span');
      setText(ends[0], (s.segment[0] / 1e6).toFixed(3)); setText(ends[1], ((s.segment[0] + s.segment[1]) / 2e6).toFixed(3)); setText(ends[2], (s.segment[1] / 1e6).toFixed(3));
      const ptr = root.querySelector<HTMLElement>('.tbar .ptr');
      if (ptr) ptr.style.left = `${String(((s.freqHz - s.segment[0]) / (s.segment[1] - s.segment[0])) * 100)}%`;
      setText(cq, cqText);
      setText(leave, leaveText);
      const pw = power as HTMLElement | null;
      if (pw) { pw.classList.toggle('rf-ledoff', !s.powered); const sm = pw.querySelector('small'); setText(sm, !s.powered ? 'off' : s.left ? 'off the band' : 'on the band'); }
      root.querySelectorAll('.trx .lamp, .ops2 .lamp').forEach((l, i) => { l.classList.toggle('rx', !tx && i % 2 === 0); l.classList.toggle('tx', tx && i % 2 === 1); });
    }
    if (dec) dec.hidden = s.mode === 'cw';
    paintDecode();
    if (!prev) scale();
  }

  let meterKeyState = '';
  // The analog needle on a spring (r23): meter() sets the target, an animation frame loop moves it.
  let needle: Needle = { pos: look ? -look.A : 0, vel: 0 };
  let needleTarget = needle.pos;
  let needleRaf = 0;
  let needleLast = 0;
  function runNeedle(): void {
    if (needleRaf || !needleG || !look) return;
    const L = look; const G = needleG;
    needleLast = performance.now();
    const tick = (now: number): void => {
      const dt = Math.min(0.05, (now - needleLast) / 1000);
      needleLast = now;
      needle = needleStep(needle, needleTarget, dt, -L.A - 3, L.A + 3);
      G.setAttribute('transform', `rotate(${needle.pos.toFixed(2)} ${String(L.cx)} ${String(L.cy)})`);
      if (Math.abs(needle.pos - needleTarget) < 0.05 && Math.abs(needle.vel) < 0.5 || !root.isConnected) { needleRaf = 0; return; }
      needleRaf = requestAnimationFrame(tick);
    };
    needleRaf = requestAnimationFrame(tick);
  }
  cleanups.push(() => { if (needleRaf) cancelAnimationFrame(needleRaf); needleRaf = 0; });
  function meter(db: number, txPo: number | null): void {
    const label = txPo !== null ? `Po ${String(Math.round(txPo * 100))}%` : sLabel(db);
    const frac = txPo !== null ? txPo : barFraction(db);
    const state = `${label}|${frac.toFixed(3)}`;
    if (state === meterKeyState) return;
    const modeChanged = (meterKeyState.startsWith('Po')) !== (txPo !== null);
    meterKeyState = state;
    if (needleG && look) { needleTarget = needleAngle(look.A, db, txPo); runNeedle(); }
    setText(needleText, label);
    if (kind === 'desk') {
      const bar = root.querySelector<HTMLElement>('[data-r="ma"]');
      bar?.style.setProperty('--v', `${(frac * 100).toFixed(1)}%`);
      setText(root.querySelector('[data-r="mav"]'), txPo !== null ? `${String(Math.round(txPo * 100))}%` : sLabel(db));
      if (modeChanged) {
        const m = root.querySelector('.vfo.main .meter');
        setText(m?.firstElementChild, txPo !== null ? 'Po' : 'S');
        const nums = m?.querySelector('.nums');
        if (nums) nums.innerHTML = txPo !== null ? '<span>0</span><span>25</span><span>50</span><span>75</span><span>100 %</span>'
          : '<span>1</span><span>3</span><span>5</span><span>7</span><span>9</span><span class="r">+20</span><span class="r">+40dB</span>';
      }
    } else {
      const segs = root.querySelectorAll('.segs b');
      const lit = Math.round(frac * segs.length);
      segs.forEach((b, i) => { b.classList.toggle('on', i < lit); });
      const ml = root.querySelectorAll('.meterlbl span');
      setText(ml[0], txPo !== null ? 'Po' : 'S-METER');
      setText(ml[1], txPo !== null ? `${String(Math.round(txPo * 100))}%` : sLabel(db));
    }
  }
  meter(0, null);


  function decode(text: string, who: 'mine' | 'them'): void {
    for (const c of text) copy.push({ c, mine: who === 'mine' });
    if (copy.length > 1200) copy.splice(0, copy.length - 900);
    decDirty = true;
    paintDecode();
  }

  return {
    node: stage,
    slot,
    set,
    meter,
    decode,
    w3: () => sw.w3,
    dispose: () => { for (const c of cleanups) c(); },
  };
}
