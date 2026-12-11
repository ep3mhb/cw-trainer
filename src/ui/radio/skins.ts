/**
 * Which radio the On air tab draws (0.16.0, Mohammad 11 Dec 2026: "the new
 * face skin of the radios and user selection"). Each member picks one in
 * Settings (Classic, the plain 0.15 layout, was removed in r20 and the
 * walkie-talkie in r34, both at Mohammad's request; a saved choice of either
 * falls back to the desk radio). A phone gets the
 * handheld in place of the desk or field radio, which do not fit its width.
 */
import { BAND_PRESETS, type BandPreset } from '../../core/band';

export type RadioSkin = 'desk' | 'field' | 'handheld';

export const RADIO_SKINS: readonly { id: RadioSkin; label: string; about: string }[] = Object.freeze([
  { id: 'desk', label: 'Desk transceiver', about: 'Colour display with spectrum and waterfall, analog or digital S-meter, big main dial.' },
  { id: 'field', label: 'Field portable', about: 'Olive field radio with a cream display, analog meter and sockets along the bottom.' },
  { id: 'handheld', label: 'Handheld', about: 'The desk radio stacked for a narrow screen. Phones always get this one.' },
]);

export const DEFAULT_RADIO_SKIN: RadioSkin = 'desk';
/** Narrower than this (CSS pixels), the desk and field radios become the handheld. */
export const PHONE_WIDTH_PX = 760;
const KEY = 'cw.radioSkin';

export function isRadioSkin(v: unknown): v is RadioSkin {
  return typeof v === 'string' && RADIO_SKINS.some((s) => s.id === v);
}

export function readRadioSkin(): RadioSkin {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    return isRadioSkin(v) ? v : DEFAULT_RADIO_SKIN;
  } catch { return DEFAULT_RADIO_SKIN; }
}

export function writeRadioSkin(skin: RadioSkin): void {
  try { globalThis.localStorage?.setItem(KEY, skin); } catch { /* private mode: the choice lasts this visit */ }
}

/** The skin actually drawn on a screen this wide. */
export function effectiveSkin(chosen: RadioSkin, widthPx: number): RadioSkin {
  if ((chosen === 'desk' || chosen === 'field') && widthPx < PHONE_WIDTH_PX) return 'handheld';
  return chosen;
}

/** The radio's own switches (LAMP, METER, 2D/3D), kept between visits. */
export interface RadioSwitches { night: boolean; analog: boolean; w3: boolean }
const SW_KEY = 'cw.radioSwitches';
export function readSwitches(): RadioSwitches {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(SW_KEY) ?? '{}') as Partial<RadioSwitches>;
    return { night: v.night === true, analog: v.analog === true, w3: v.w3 === true };
  } catch { return { night: false, analog: false, w3: false }; }
}
export function writeSwitches(s: RadioSwitches): void {
  try { globalThis.localStorage?.setItem(SW_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

/** Frequency as the radios show it: 7.045.04 (MHz, kHz, tens of hertz). */
export function faceFrequency(hz: number): { main: string; small: string } {
  const tens = Math.round(hz / 10);
  const mhz = Math.floor(tens / 100_000);
  const khz = Math.floor((tens % 100_000) / 100);
  const rest = tens % 100;
  return { main: `${String(mhz)}.${String(khz).padStart(3, '0')}`, small: String(rest).padStart(2, '0') };
}

/**
 * The decode lines an LCD shows: the copy wrapped at the display's width,
 * newest at the bottom, own text marked so it reads as your monitor.
 */
export interface DecodeChar { c: string; mine: boolean }
export function decodeLines(chars: readonly DecodeChar[], width: number, count: number): DecodeChar[][] {
  const lines: DecodeChar[][] = [[]];
  for (const ch of chars) {
    if (ch.c === '\r') continue;
    let cur = lines[lines.length - 1] as DecodeChar[];
    if (ch.c === '\n') { lines.push([]); continue; }
    if (cur.length >= width) { cur = []; lines.push(cur); }
    cur.push(ch);
  }
  return lines.slice(-count);
}

/**
 * AF GAIN's audio taper (r26): knob position 0..1 to volume 0..1 over 40 dB, so each step of the knob
 * changes the loudness by the same amount; fully left is silent.
 */
export function afVolume(position: number): number {
  const p = Math.max(0, Math.min(1, position));
  return p <= 0.001 ? 0 : Math.round(10 ** (2 * (p - 1)) * 10000) / 10000;
}
export function afPosition(volume: number): number {
  return volume <= 0 ? 0 : Math.max(0, Math.min(1, 1 + Math.log10(volume) / 2));
}

/**
 * The surface behind the radio on the On air tab (r30, Mohammad 11 Dec 2026): the black radios vanished
 * into the dark page. 'studio-grey' is his chosen default; the others are the mockup options, ready for a
 * Settings choice he will name later. Stored under its own key; an unknown value reads as the default.
 */
// r31 (Mohammad): four to choose from in Settings; light grey and bench mat dropped.
export const RADIO_BACKDROPS = ['studio-grey', 'wood', 'white', 'resonik-blue'] as const;
export type RadioBackdrop = (typeof RADIO_BACKDROPS)[number];
export const RADIO_BACKDROP_LABELS: Readonly<Record<RadioBackdrop, string>> = {
  'studio-grey': 'Mid-grey studio',
  wood: 'Wooden desk',
  white: 'White panel',
  'resonik-blue': 'RESONIK blue',
};
export const DEFAULT_RADIO_BACKDROP: RadioBackdrop = 'studio-grey';
const BACKDROP_KEY = 'cw.radioBackdrop';
export function isRadioBackdrop(v: unknown): v is RadioBackdrop {
  return typeof v === 'string' && (RADIO_BACKDROPS as readonly string[]).includes(v);
}
export function readRadioBackdrop(): RadioBackdrop {
  try {
    const v = globalThis.localStorage?.getItem(BACKDROP_KEY);
    return isRadioBackdrop(v) ? v : DEFAULT_RADIO_BACKDROP;
  } catch { return DEFAULT_RADIO_BACKDROP; }
}
export function writeRadioBackdrop(b: RadioBackdrop): void {
  try { globalThis.localStorage?.setItem(BACKDROP_KEY, b); } catch { /* private mode: lasts this visit */ }
}

/**
 * Band conditions (r35, Mohammad: "it is already inside the radio"): the NOISE switch sets them on the
 * radio and Settings sets them too, so the choice is kept here between visits; the On air tab no longer
 * shows its own Band conditions list under the radio.
 */
const BAND_KEY = 'cw.bandPreset';
export const BAND_PRESET_LABELS: Readonly<Record<BandPreset, string>> = { quiet: 'Quiet', typical: 'Normal', poor: 'Poor', contest: 'Busy (contest)' };
export function readBandPreset(): BandPreset {
  try {
    const v = globalThis.localStorage?.getItem(BAND_KEY);
    return v && v in BAND_PRESETS ? v as BandPreset : 'quiet';
  } catch { return 'quiet'; }
}
export function writeBandPreset(p: BandPreset): void {
  try { globalThis.localStorage?.setItem(BAND_KEY, p); } catch { /* ignore */ }
}
