/**
 * The practice weather broadcast (Mohammad, 10 Dec 2026): an RTTY station
 * that never stops, like the weather services on the short-wave bands, so a
 * member can tune it, set the decoder's speed and shift, and read the copy.
 *
 * The station is a training station, not a real one: it identifies as A0WX,
 * a series no real station can hold, and says it is a practice broadcast.
 * Its reports are made up here; nothing comes from a weather service.
 *
 * Settings follow the weather broadcasts heard on the air (50 baud,
 * 450 Hz shift), not the amateur 45.45 baud, 170 Hz.
 *
 * Pure: no audio, no DOM.
 */

import type { Random } from './random';

export const WX_CALL = 'A0WX';
export const WX_BAUD = 50;
export const WX_SHIFT_HZ = 450;
/**
 * Where A0WX sits on the On air band (Mohammad, 10 Dec 2026: "I need it also
 * on the air"). Real weather RTTY stations are outside the amateur bands (the
 * German weather service, for example, on 7 646 and 10 100.8 kHz), but the On
 * air dial stays inside the RTTY segment, 7 040 to 7 050 kHz, so the practice
 * station is placed near its top, where its 450 Hz shift fits inside.
 */
export const WX_ON_AIR_HZ = 7_048_500;
/** Its signal at every receiver, 0 to 1: a strong, steady broadcaster. */
export const WX_ON_AIR_STRENGTH = 0.6;

/** Speeds and shifts the decoder offers, as an RTTY program does. */
export const DECODER_BAUDS: readonly number[] = [45.45, 50, 75];
export const DECODER_SHIFTS: readonly number[] = [170, 425, 450, 850];

const AREAS: readonly string[] = [
  'NORTH SEA', 'BALTIC', 'BISCAY', 'WESTERN MEDITERRANEAN', 'AEGEAN',
  'PERSIAN GULF', 'GULF OF OMAN', 'ARABIAN SEA', 'RED SEA', 'CASPIAN',
];
const DIRS: readonly string[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const SEAS: readonly string[] = ['CALM', 'SMOOTH', 'SLIGHT', 'MODERATE', 'ROUGH'];
const VIS: readonly string[] = ['GOOD', 'MODERATE', 'GOOD OCCASIONALLY POOR', 'POOR IN HAZE'];
const TRENDS: readonly string[] = ['STEADY', 'RISING SLOWLY', 'FALLING SLOWLY'];

function two(n: number): string { return String(n).padStart(2, '0'); }

/** "101930" for 10th, 19:30 UTC, as weather bulletins date themselves. */
export function bulletinTime(at: Date): string {
  return `${two(at.getUTCDate())}${two(at.getUTCHours())}${two(at.getUTCMinutes())}`;
}

/** One bulletin: the station's call-up, three sea areas, its end. */
export function weatherBulletin(random: Random, at: Date): string {
  const lines: string[] = [];
  lines.push('RYRYRYRYRYRYRYRYRYRY');
  lines.push(`CQ CQ CQ DE ${WX_CALL} ${WX_CALL} ${WX_CALL}`);
  lines.push('RTTY PRACTICE WEATHER BROADCAST');
  lines.push(`SEA AREA FORECAST ${bulletinTime(at)} UTC`);
  const picked = new Set<string>();
  while (picked.size < 3) picked.add(random.pick(AREAS));
  for (const area of picked) {
    const dir = random.pick(DIRS);
    const force = 2 + random.int(5);
    const sea = SEAS[Math.min(SEAS.length - 1, Math.floor(force / 2))] as string;
    const temp = 8 + random.int(26);
    const hpa = 1002 + random.int(22);
    lines.push(`${area}: WIND ${dir} ${String(force)} TO ${String(force + 1)}. SEA ${sea}. VIS ${random.pick(VIS)}.`);
    lines.push(`  TEMP ${String(temp)} C. PRESSURE ${String(hpa)} HPA ${random.pick(TRENDS)}.`);
  }
  lines.push(`NEXT BULLETIN FOLLOWS DE ${WX_CALL}`);
  lines.push('NNNN');
  return `${lines.join('\n')}\n\n`;
}

/** What the decoder makes of a station, given its own settings. */
export function decoderMatches(baud: number, shiftHz: number): { speed: boolean; shift: boolean } {
  return { speed: Math.abs(baud - WX_BAUD) < 0.5, shift: Math.abs(shiftHz - WX_SHIFT_HZ) < 1 };
}
