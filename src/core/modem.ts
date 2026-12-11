/**
 * The three modem interfaces of the digital modes (A60), frozen in 0.16.0.
 *
 * A60 fixes the shared interfaces in the foundation release so that each
 * later mode plugs in without changing shared code. Every mode is one of
 * three kinds, and each kind has one interface here:
 *
 *   text     RTTY, PSK31, Feld Hell — typed characters in, characters out
 *            (for Hell, "out" is a painted picture the member reads, so the
 *            demodulator also exposes columns for the display)
 *   picture  SSTV — one picture in, lines out as they arrive
 *   slotted  FT8 — one short message per fixed period, decoded per period
 *
 * The rule from §7 holds: what crosses the network is the content, never
 * audio. The receiving browser calls `modulate` itself on what the sender
 * typed, passes the audio through the band conditions, and hands the result
 * to the demodulator — so every member decodes a real signal under the same
 * conditions engine as CW, and a modem's failure point under noise is a
 * property this file's implementations can be tested for.
 *
 * Pure interfaces: no audio graph, no network. Sample rate and centre
 * frequency are passed in, so the tests run at 8 kHz and the browser at
 * whatever its AudioContext offers.
 */

import type { ModeId } from './modes';

export interface ModemOptions {
  sampleRate: number;
  /** Audio frequency the signal is centred on, in Hz. */
  centreHz: number;
}

export interface TextModem {
  readonly mode: ModeId;
  /** Audio for a run of text, idle tones included at both ends. */
  modulate(text: string, options: ModemOptions): Float32Array;
  /** A demodulator for one receiver, holding its own state between chunks. */
  demodulator(options: ModemOptions): TextDemodulator;
}

export interface TextDemodulator {
  /** Feeds audio; returns the characters completed by this chunk. */
  push(samples: Float32Array): string;
  /** Forgets everything heard so far, as after retuning. */
  reset(): void;
}

export interface PictureModem {
  readonly mode: ModeId;
  readonly width: number;
  readonly height: number;
  /** Audio for one picture, RGBA, `width` × `height`, VIS header included. */
  modulate(rgba: Uint8ClampedArray, options: ModemOptions): Float32Array;
  demodulator(options: ModemOptions): PictureDemodulator;
}

export interface PictureDemodulator {
  /** Feeds audio; returns how many lines are complete so far. */
  push(samples: Float32Array): number;
  /** The picture as received, RGBA; lines not yet received are black. */
  picture(): Uint8ClampedArray;
  reset(): void;
}

export interface SlotDecode {
  message: string;
  snrDb: number;
  /** Audio frequency the message was found on, in Hz. */
  audioHz: number;
}

export interface SlottedModem {
  readonly mode: ModeId;
  /** Length of one period in seconds (15 for FT8). */
  readonly slotS: number;
  /** Audio for one message, starting at the period's transmit offset. */
  modulate(message: string, options: ModemOptions): Float32Array;
  /** Every message found in one period's audio. */
  decodeSlot(samples: Float32Array, sampleRate: number): SlotDecode[];
}
