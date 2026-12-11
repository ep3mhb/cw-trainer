/**
 * A test modem: plain two-tone FSK carrying eight-bit characters (A60).
 *
 * Not a mode a member will ever see. A60 asks for the shared interfaces to
 * be proven with a dummy mode before any real one is built, so that the
 * pipeline — modulate, band conditions, demodulate, score — is known to
 * work before RTTY depends on it. This is that dummy: RTTY's skeleton
 * without Baudot, at 50 baud with ±100 Hz shift, one start bit, eight data
 * bits least significant first, one stop bit, mark idle.
 *
 * Its demodulator is deliberately the shape RTTY's will be: soft tone decisions
 * every eighth of a bit, a start edge found in them, and each bit taken from
 * the soft decisions summed over all but its edges.
 *
 * Measured, 9 December 2026, 26 characters × 20 noise seeds, SNR in the
 * 2 500 Hz reference bandwidth (`dsp.ts`):
 *
 *   +6 dB   no errors
 *   +3 dB   about 1 character in 75 wrong
 *    0 dB   about 1 in 20
 *   −3 dB   about 1 in 4
 *   −6 dB   unreadable
 *
 * RTTY at 45.45 baud is copied by good decoders a few decibels lower than
 * this; the test modem does not need to be good, only honest about where it
 * stops.
 */

import { goertzelPower } from '../dsp';
import type { ModemOptions, TextDemodulator, TextModem } from '../modem';

const BAUD = 50;
const SHIFT_HZ = 100;
const SUB = 8;
const BITS = 10;

function bitsFor(text: string): number[] {
  const bits: number[] = [1, 1];
  for (const ch of text) {
    const code = ch.charCodeAt(0) & 0xff;
    bits.push(0);
    for (let b = 0; b < 8; b += 1) bits.push((code >> b) & 1);
    bits.push(1);
  }
  bits.push(1, 1);
  return bits;
}

class TestFskDemodulator implements TextDemodulator {
  private pending = new Float32Array(0);
  /** Soft decisions, one per eighth of a bit: +1 mark, −1 space. */
  private decisions: number[] = [];
  private readonly window: number;

  constructor(private readonly options: ModemOptions) {
    this.window = Math.max(1, Math.round(options.sampleRate / BAUD / SUB));
  }

  reset(): void {
    this.pending = new Float32Array(0);
    this.decisions = [];
  }

  push(samples: Float32Array): string {
    const all = new Float32Array(this.pending.length + samples.length);
    all.set(this.pending);
    all.set(samples, this.pending.length);
    const { sampleRate, centreHz } = this.options;
    let at = 0;
    while (at + this.window <= all.length) {
      const mark = goertzelPower(all, at, this.window, centreHz + SHIFT_HZ, sampleRate);
      const space = goertzelPower(all, at, this.window, centreHz - SHIFT_HZ, sampleRate);
      // Soft decision: positive for mark, negative for space, scaled so a
      // clean tone reads ±1 whatever the level.
      this.decisions.push((mark - space) / Math.max(1e-12, mark + space));
      at += this.window;
    }
    this.pending = all.slice(at);
    return this.parse();
  }

  /** A bit, from the soft decisions summed over all but its edges. */
  private bit(from: number, index: number): number {
    let sum = 0;
    for (let k = 1; k <= SUB - 2; k += 1) sum += this.decisions[from + index * SUB + k] as number;
    return sum >= 0 ? 1 : 0;
  }

  private parse(): string {
    let out = '';
    let i = 1;
    while (i + BITS * SUB <= this.decisions.length) {
      if ((this.decisions[i] as number) < 0 && (this.decisions[i - 1] as number) >= 0 && this.bit(i, 0) === 0 && this.bit(i, BITS - 1) === 1) {
        let code = 0;
        for (let b = 0; b < 8; b += 1) code |= this.bit(i, b + 1) << b;
        out += String.fromCharCode(code);
        i += (BITS - 1) * SUB + SUB / 2;
      } else {
        i += 1;
      }
    }
    this.decisions = this.decisions.slice(i - 1);
    return out;
  }
}

export const testFsk: TextModem = {
  mode: 'rtty',
  modulate(text: string, options: ModemOptions): Float32Array {
    const bits = bitsFor(text);
    const perBit = Math.round(options.sampleRate / BAUD);
    const out = new Float32Array(bits.length * perBit);
    let phase = 0;
    let n = 0;
    for (const bit of bits) {
      const f = options.centreHz + (bit === 1 ? SHIFT_HZ : -SHIFT_HZ);
      const step = (2 * Math.PI * f) / options.sampleRate;
      for (let k = 0; k < perBit; k += 1) {
        out[n] = 0.5 * Math.sin(phase);
        phase += step;
        n += 1;
      }
    }
    return out;
  },
  demodulator(options: ModemOptions): TextDemodulator {
    return new TestFskDemodulator(options);
  },
};
