import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeLines, effectiveSkin, faceFrequency, isRadioSkin, PHONE_WIDTH_PX, RADIO_SKINS, readRadioSkin } from '../src/ui/radio/skins';
import { needleAngle, sScalePos } from '../src/ui/radio/meter-svg';
import { DESK, FIELD } from '../src/ui/radio/templates';
import { S9_DB } from '../src/core/smeter';

describe('radio interfaces (0.16.0)', () => {
  it('offers the three radios only (Classic and the walkie-talkie removed)', () => {
    expect(RADIO_SKINS.map((s) => s.id)).toEqual(['desk', 'field', 'handheld']);
    expect(isRadioSkin('walkie')).toBe(false);
    expect(isRadioSkin('sdr')).toBe(false);
  });
  it('gives a phone the handheld in place of the desk or field radio', () => {
    expect(effectiveSkin('desk', PHONE_WIDTH_PX - 1)).toBe('handheld');
    expect(effectiveSkin('field', 390)).toBe('handheld');
    expect(effectiveSkin('desk', 1280)).toBe('desk');
    expect(effectiveSkin('handheld', 1280)).toBe('handheld');
    expect(isRadioSkin('classic')).toBe(false);
  });
  it('draws no A0WX station marker on any radio, and A0WX\'s trace at full strength (12 Dec, r41)', () => {
    const band = readFileSync(new URL('../src/ui/band.ts', import.meta.url), 'utf8');
    expect(band).toMatch(/for \(const s of sorted\) \{\n(?:\s*\/\/.*\n)*\s*if \(s\.id === WX_KEY\) continue;\n\s*const r = receptionOf/);
    expect(band).toContain('if (wxOn()) list.push(...rttyTraces(WX_KEY, WX_ON_AIR_HZ, WX_ON_AIR_STRENGTH, span, nowMs, WX_SHIFT_HZ));');
  });
  it('shows the frequency as the radios do', () => {
    expect(faceFrequency(7_045_040)).toEqual({ main: '7.045', small: '04' });
    expect(faceFrequency(7_048_500)).toEqual({ main: '7.048', small: '50' });
    expect(faceFrequency(7_000_000)).toEqual({ main: '7.000', small: '00' });
  });
  it('wraps the decoded copy to the display and keeps the newest lines', () => {
    const chars = [...'ABCDEFGH\nIJ'].map((c) => ({ c, mine: false }));
    const lines = decodeLines(chars, 4, 3).map((l) => l.map((x) => x.c).join(''));
    expect(lines).toEqual(['ABCD', 'EFGH', 'IJ']);
  });
  it('puts S9 at the S9 mark and caps the needle at the scale end', () => {
    expect(sScalePos(S9_DB)).toBe(18);
    expect(sScalePos(S9_DB + 20)).toBe(22);
    expect(sScalePos(500)).toBe(30);
    expect(needleAngle(54, S9_DB, null)).toBeCloseTo(-54 + 18 * (108 / 30));
    // Transmitting, the needle reads output power on the Po arc.
    expect(needleAngle(54, 0, 1)).toBeCloseTo(54 * 0.86);
  });
  it('keeps the mockup markup each radio is wired to', () => {
    for (const t of [DESK, FIELD]) {
      expect(t).toContain('data-r="slot"');
      expect(t).toContain('data-r="dec"');
      expect(t).toContain('data-r="am"');
    }
  });
  it('draws the desk radio for a saved walkie-talkie or Classic choice (r34)', () => {
    const store = new Map<string, string>();
    const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
    const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true });
    try {
      for (const old of ['walkie', 'classic']) { store.set('cw.radioSkin', old); expect(readRadioSkin()).toBe('desk'); }
      store.set('cw.radioSkin', 'field'); expect(readRadioSkin()).toBe('field');
    } finally {
      if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});

describe('bar meters', () => {
  it('fill to the S9 legend at S9 and to the end at +40 dB', async () => {
    const { barFraction } = await import('../src/ui/radio/meter-svg');
    expect(barFraction(0)).toBe(0);
    expect(barFraction(S9_DB)).toBeCloseTo(4 / 6);
    expect(barFraction(S9_DB + 40)).toBeCloseTo(1);
  });
});

describe('radio pictures travel in the bundle (r22)', () => {
  it('has every sprite and preview as a data URL', async () => {
    const { SPRITE_DATA, PREVIEW_DATA } = await import('../src/ui/radio/image-data');
    for (const k of ['main', 'iknob', 'jack2', 'mic']) expect(SPRITE_DATA[k]).toMatch(/^data:image\/webp;base64,/);
    for (const k of RADIO_SKINS.map((s) => s.id)) expect(PREVIEW_DATA[k]).toMatch(/^data:image\/webp;base64,/);
  });
});

describe('the analog needle moves on a spring (r23)', () => {
  it('rises with a small overshoot, settles, never snaps', async () => {
    const { needleStep } = await import('../src/ui/radio/meter-svg');
    let n = { pos: -54, vel: 0 };
    n = needleStep(n, 30, 1 / 60, -57, 57);
    expect(n.pos).toBeGreaterThan(-54);
    expect(n.pos).toBeLessThan(0); // one frame does not reach the target
    let peak = n.pos;
    for (let i = 0; i < 120; i++) { n = needleStep(n, 30, 1 / 60, -57, 57); peak = Math.max(peak, n.pos); }
    expect(peak).toBeGreaterThan(30.5); // overshoot
    expect(peak).toBeLessThan(45);
    expect(Math.abs(n.pos - 30)).toBeLessThan(0.2); // settled within 2 s
  });
  it('falls back more slowly than it rises and stays inside the pegs', async () => {
    const { needleStep } = await import('../src/ui/radio/meter-svg');
    const rise = (() => { let n = { pos: -54, vel: 0 }; let t = 0; while (n.pos < 20) { n = needleStep(n, 30, 1 / 120, -57, 57); t++; } return t; })();
    const fall = (() => { let n = { pos: 30, vel: 0 }; let t = 0; while (n.pos > -44) { n = needleStep(n, -54, 1 / 120, -57, 57); t++; } return t; })();
    expect(fall).toBeGreaterThan(rise);
    let n = { pos: 0, vel: 0 };
    for (let i = 0; i < 200; i++) { n = needleStep(n, 80, 1 / 60, -57, 57); expect(n.pos).toBeLessThanOrEqual(57); }
  });
});

describe('AF GAIN taper (r26)', () => {
  it('is silent at MIN, full at MAX, and round-trips', async () => {
    const { afVolume, afPosition } = await import('../src/ui/radio/skins');
    expect(afVolume(0)).toBe(0);
    expect(afVolume(1)).toBe(1);
    expect(afVolume(0.5)).toBeCloseTo(0.1, 3);
    for (const p of [0.1, 0.35, 0.8]) expect(afPosition(afVolume(p))).toBeCloseTo(p, 2);
  });
});

describe('radio backdrop (r30)', () => {
  it('defaults to the mid-grey studio and refuses unknown values', async () => {
    const m = await import('../src/ui/radio/skins');
    expect(m.DEFAULT_RADIO_BACKDROP).toBe('studio-grey');
    expect(m.isRadioBackdrop('wood')).toBe(true);
    expect(m.RADIO_BACKDROPS).toEqual(['studio-grey', 'wood', 'white', 'resonik-blue']);
    expect(m.isRadioBackdrop('bench-mat')).toBe(false);
    expect(m.isRadioBackdrop('neon')).toBe(false);
  });
});

describe('S-meter moves on a strong signal (r32)', () => {
  it('a strong station on the dial reads well above the noise, on the bar and the needle', async () => {
    const { receptionOf } = await import('../src/core/tuning');
    const { BAND_PRESETS } = await import('../src/core/band');
    const { signalDb, noiseDb, combineDb, sLabel } = await import('../src/core/smeter');
    const band = { ...BAND_PRESETS.quiet };
    const station = { id: 'x', callsign: 'A0WX', frequencyHz: 7_048_500, strength: 0.9, transmitting: true, calling: false };
    const r = receptionOf(station, { dialHz: 7_048_500, pitchHz: 600 }, band);
    const rest = noiseDb(band.noise, band.filterHz);
    const on = combineDb(rest, signalDb(r.level));
    expect(r.level).toBeGreaterThan(0);
    expect(on - rest).toBeGreaterThan(24);
    expect(sLabel(on)).not.toBe(sLabel(rest));
    expect(needleAngle(40, on, null)).toBeGreaterThan(needleAngle(40, rest, null) + 10);
  });
});

describe('Settings previews match the radios (r37)', () => {
  it('were taken from the current radio code (run make-previews.mjs, then inline-images.py)', async () => {
    const { createHash } = await import('node:crypto');
    const { readFileSync } = await import('node:fs');
    const { PREVIEW_SOURCES_HASH } = await import('../src/ui/radio/image-data');
    const root = new URL('../', import.meta.url);
    const sources = ['src/ui/radio/faceplate.ts', 'src/ui/radio/faceplates.css', 'src/ui/radio/faceplate-extra.css',
      'src/ui/radio/templates.ts', 'src/ui/radio/meter-svg.ts'];
    const h = createHash('sha256');
    for (const path of sources) {
      let data = readFileSync(new URL(path, root));
      if (path.endsWith('.ts') || path.endsWith('.css')) data = Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
      h.update(Buffer.concat([Buffer.from(path), Buffer.from([0]), data, Buffer.from([0])]));
    }
    expect(h.digest('hex')).toBe(PREVIEW_SOURCES_HASH);
  });
});
