/**
 * RTTY, the first real digital mode (0.16.0, A60/A61).
 *
 * Amateur RTTY as it is worked on HF: the five-bit ITA2 code (ITU-T S.1,
 * "Baudot"), 45.45 baud, 170 Hz between the two tones, one start bit, five
 * data bits least significant first, one and a half stop bits. Mark is the
 * higher audio tone, as with a transceiver on LSB, the amateur convention;
 * a station that is the other way round is copied with **Reverse**.
 *
 * Letters and figures share the 32 codes; the LTRS and FIGS codes switch
 * between the two sets. "Unshift on space" (on by default, as in most
 * software) returns the receiver to letters after every space, so the
 * sender repeats FIGS after a space before more figures. The transmitter
 * here always does that, so its signal reads correctly either way.
 *
 * The demodulator is a pair of matched filters: the energy at each tone over
 * one whole bit, measured every eighth of a bit. A start bit is found where
 * the decision turns from mark to space; each bit is then read from the one
 * measurement that lines up with it exactly. `levels()` gives the two tone
 * energies of the last bit for the tuning indicator.
 *
 * Measured, 10 December 2026, 26 characters × 20 noise seeds, SNR in the
 * 2 500 Hz reference bandwidth (`dsp.ts`): no errors down to −3 dB, about
 * 1 character in 11 wrong at −6 dB, 4 in 10 at −9 dB. The test FSK modem
 * of A60 is already 1 in 4 wrong at −3 dB.
 */

import { goertzelPower } from '../dsp';
import type { ModemOptions, TextDemodulator, TextModem } from '../modem';

export const RTTY_BAUD = 45.45;
export const RTTY_SHIFT_HZ = 170;
const SUB = 8;
const LTRS = 31;
const FIGS = 27;
const SPACE = 4;

/** ITA2, letters set. '\r' and '\n' are the two printer controls. */
const LETTERS = '\0E\nA SIU\rDRJNFCKTZLWHYPQOBG\u001bMXV\u001f';
/** ITA2, figures set (ITU-T S.1): '\u0005' is "who are you", '\u0007' the bell; both are never printed. */
const FIGURES = "\x003\n- '87\r\u00054\u0007,\0:(5+)2\x006019?\0\u001b./=\u001f";

const LETTER_CODE = new Map<string, number>();
const FIGURE_CODE = new Map<string, number>();
for (let c = 0; c < 32; c += 1) {
  const l = LETTERS[c] as string;
  const f = FIGURES[c] as string;
  if (c !== LTRS && c !== FIGS && l !== '\0') LETTER_CODE.set(l, c);
  if (c !== LTRS && c !== FIGS && f !== '\0' && f !== '\u0005' && f !== '\u0007' && !LETTER_CODE.has(f)) FIGURE_CODE.set(f, c);
}

/** The characters RTTY can send. Anything else is left out by `encodeIta2`. */
export function rttyCanSend(ch: string): boolean {
  const c = ch.toUpperCase();
  return LETTER_CODE.has(c) || FIGURE_CODE.has(c);
}

/**
 * Text to ITA2 codes: upper case, a new line as CR LF, LTRS or FIGS where the
 * set changes. After a space that followed figures the next shift is always
 * sent, so receivers with and without unshift on space both read it right.
 * Starts in letters.
 */
export function encodeIta2(text: string): number[] {
  const codes: number[] = [LTRS, LTRS];
  // true figures, false letters; null after a space that followed figures,
  // where a receiver with unshift on space is in letters and one without is
  // still in figures — so the next character sends its shift either way.
  let figs: boolean | null = false;
  for (const raw of text.replace(/\r?\n/g, '\r\n').toUpperCase()) {
    const letter = LETTER_CODE.get(raw);
    const figure = FIGURE_CODE.get(raw);
    if (letter !== undefined) {
      const shiftFree = raw === ' ' || raw === '\r' || raw === '\n';
      if (!shiftFree && figs !== false) { codes.push(LTRS); figs = false; }
      codes.push(letter);
      if (raw === ' ' && figs === true) figs = null;
    } else if (figure !== undefined) {
      if (figs !== true) { codes.push(FIGS); figs = true; }
      codes.push(figure);
    }
  }
  return codes;
}

/** ITA2 codes back to text, with or without unshift on space. */
export class Ita2Decoder {
  private figs = false;
  constructor(public unshiftOnSpace = true) {}
  reset(): void { this.figs = false; }
  decode(code: number): string {
    if (code === LTRS) { this.figs = false; return ''; }
    if (code === FIGS) { this.figs = true; return ''; }
    if (code === SPACE && this.unshiftOnSpace) this.figs = false;
    const ch = (this.figs ? FIGURES : LETTERS)[code] as string;
    if (ch === '\r' || ch === '\0' || ch === '\u0005' || ch === '\u0007') return '';
    return ch;
  }
}

export interface RttyOptions extends ModemOptions {
  /** Mark below space: copies a station sending the other way round. */
  reverse?: boolean;
  unshiftOnSpace?: boolean;
  /** Mark sent before and after the text, in seconds (default half a second). */
  idleS?: number;
  /** Speed in baud (default 45.45, the amateur standard; weather and press stations use 50, 75...). */
  baud?: number;
  /** Mark-to-space spacing in Hz (default 170; DWD weather broadcasts use 450). */
  shiftHz?: number;
}

export class RttyDemodulator implements TextDemodulator {
  private pending = new Float32Array(0);
  private consumed = 0;
  /** Soft decisions every eighth of a bit, +1 mark, −1 space; each over one whole bit. */
  private decisions: number[] = [];
  private mark: number[] = [];
  private space: number[] = [];
  private readonly bitLen: number;
  private readonly hop: number;
  private readonly decoder: Ita2Decoder;
  private lastMark = 0;
  private lastSpace = 0;

  constructor(private readonly options: RttyOptions) {
    this.bitLen = options.sampleRate / (options.baud ?? RTTY_BAUD);
    this.hop = this.bitLen / SUB;
    this.decoder = new Ita2Decoder(options.unshiftOnSpace ?? true);
  }

  reset(): void {
    this.pending = new Float32Array(0);
    this.consumed = 0;
    this.decisions = [];
    this.mark = [];
    this.space = [];
    this.decoder.reset();
  }

  /** Mark and space energies over the last bit read, for the tuning indicator. */
  levels(): { mark: number; space: number } {
    return { mark: this.lastMark, space: this.lastSpace };
  }

  push(samples: Float32Array): string {
    const all = new Float32Array(this.pending.length + samples.length);
    all.set(this.pending);
    all.set(samples, this.pending.length);
    const { sampleRate, centreHz, reverse } = this.options;
    const sign = reverse ? -1 : 1;
    const shift = this.options.shiftHz ?? RTTY_SHIFT_HZ;
    const markHz = centreHz + (sign * shift) / 2;
    const spaceHz = centreHz - (sign * shift) / 2;
    const len = Math.round(this.bitLen);
    // Measurement k starts at sample round(k·hop) of the whole stream.
    let k = this.consumed + this.decisions.length;
    const base = this.pendingStart();
    for (;;) {
      const start = Math.round(k * this.hop) - base;
      if (start + len > all.length) break;
      const m = goertzelPower(all, start, len, markHz, sampleRate);
      const s = goertzelPower(all, start, len, spaceHz, sampleRate);
      this.mark.push(m);
      this.space.push(s);
      this.decisions.push((m - s) / Math.max(1e-12, m + s));
      k += 1;
    }
    const keepFrom = Math.max(0, Math.round(k * this.hop) - base);
    this.pending = all.slice(keepFrom);
    this.pendingOffset = base + keepFrom;
    return this.parse();
  }

  private pendingOffset = 0;
  private pendingStart(): number { return this.pendingOffset; }

  private at(i: number): number { return this.decisions[Math.round(i)] as number; }

  private parse(): string {
    let out = '';
    let i = 1;
    // A character needs the start bit, five data bits and the first stop bit.
    const span = (6 + 0.5) * SUB + SUB / 2;
    while (i + span < this.decisions.length) {
      if (this.at(i) < 0 && this.at(i - 1) >= 0) {
        const first = i + SUB / 2; // the measurement aligned with the start bit
        if (this.at(first) < 0 && this.at(first + 6 * SUB) > 0) {
          let code = 0;
          for (let b = 0; b < 5; b += 1) if (this.at(first + (b + 1) * SUB) > 0) code |= 1 << b;
          const centre = Math.round(first + 3 * SUB);
          this.lastMark = this.mark[centre] as number;
          this.lastSpace = this.space[centre] as number;
          out += this.decoder.decode(code);
          i = Math.round(first + 6.5 * SUB) - SUB / 2; // into the stop bit; the next edge is after it
          continue;
        }
      }
      i += 1;
    }
    const drop = Math.max(0, i - 1);
    this.decisions = this.decisions.slice(drop);
    this.mark = this.mark.slice(drop);
    this.space = this.space.slice(drop);
    this.consumed += drop;
    return out;
  }
}

export interface RttyModem extends TextModem {
  modulate(text: string, options: RttyOptions): Float32Array;
  demodulator(options: RttyOptions): RttyDemodulator;
}

export const rtty: RttyModem = {
  mode: 'rtty',
  modulate(text: string, options: RttyOptions): Float32Array {
    // Mark before and after, as a transmitter keys up and down: half a
    // second unless asked otherwise (a live over sent in pieces asks for less).
    const bits: number[] = [];
    const baud = options.baud ?? RTTY_BAUD;
    const shift = options.shiftHz ?? RTTY_SHIFT_HZ;
    const lead = Math.round(baud * (options.idleS ?? 0.5));
    for (let b = 0; b < lead; b += 1) bits.push(1);
    for (const code of encodeIta2(text)) {
      bits.push(0);
      for (let b = 0; b < 5; b += 1) bits.push((code >> b) & 1);
      bits.push(1, 1.5); // 1.5 marks the half bit of the stop
    }
    for (let b = 0; b < lead; b += 1) bits.push(1);
    const bitLen = options.sampleRate / baud;
    let total = 0;
    for (const b of bits) total += b === 1.5 ? 0.5 : 1;
    const out = new Float32Array(Math.ceil(total * bitLen));
    const sign = options.reverse ? -1 : 1;
    let phase = 0;
    let t = 0;
    let n = 0;
    for (const b of bits) {
      const mark = b !== 0;
      t += b === 1.5 ? 0.5 : 1;
      const end = Math.min(out.length, Math.round(t * bitLen));
      const f = options.centreHz + ((mark ? 1 : -1) * sign * shift) / 2;
      const step = (2 * Math.PI * f) / options.sampleRate;
      for (; n < end; n += 1) {
        out[n] = 0.5 * Math.sin(phase);
        phase += step;
      }
    }
    return out;
  },
  demodulator(options: RttyOptions): RttyDemodulator {
    return new RttyDemodulator(options);
  },
};
