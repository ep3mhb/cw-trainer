/**
 * The RTTY lessons (0.16.0, A60): the three things an RTTY operator really
 * has to learn, as the plan puts it — putting mark and space on the decoder,
 * recognising a reversed signal, and copying a contest exchange.
 *
 * Pure logic, no audio graph: each exercise is drawn from a `Random`, and
 * each judgement is a plain function the tests can hold to account. The Digital
 * tab plays the audio through the RTTY modem and the band noise.
 */

import type { Random } from './random';

const PREFIXES = ['A6', 'A7', '9K', 'A4', 'HZ', 'EP', '4X', 'SV', 'TA', 'G', 'DL', 'F', 'I', 'EA', 'OH', 'SM', 'OK', 'SP', 'HA', 'YO', 'LZ', 'UA', 'JA', 'VK', 'ZL', 'W', 'K', 'VE', 'ZS', 'PY', 'LU', 'VU'];
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** A plausible amateur callsign: prefix, one digit, two or three letters. */
export function randomCallsign(random: Random): string {
  let call = random.pick(PREFIXES) + String(random.int(10));
  const n = random.next() < 0.5 ? 2 : 3;
  for (let i = 0; i < n; i += 1) call += random.pick([...LETTERS]);
  return call;
}

// ---- Tuning: put mark and space on the decoder's two marks

export interface TuneExercise {
  /** Where the station really is, relative to where the receiver starts, in Hz. */
  offsetHz: number;
  call: string;
  text: string;
}

/** Within this the decoder copies cleanly; RTTY at 45 baud forgives about this much. */
export const TUNE_TOLERANCE_HZ = 15;

export function tuneExercise(random: Random): TuneExercise {
  const size = 40 + random.int(161);
  const offsetHz = random.next() < 0.5 ? -size : size;
  const call = randomCallsign(random);
  return { offsetHz, call, text: `RYRYRYRY CQ TEST ${call} ${call} CQ\n`.repeat(3) };
}

/** `tunedHz` is how far the member moved the receiver, same sign as the offset. */
export function judgeTune(exercise: TuneExercise, tunedHz: number): { errorHz: number; ok: boolean } {
  const errorHz = Math.round(tunedHz - exercise.offsetHz);
  return { errorHz, ok: Math.abs(errorHz) <= TUNE_TOLERANCE_HZ };
}

// ---- Normal or reversed

export interface ReverseExercise {
  reversed: boolean;
  call: string;
  text: string;
}

export function reverseExercise(random: Random): ReverseExercise {
  const call = randomCallsign(random);
  return { reversed: random.next() < 0.5, call, text: `CQ CQ DE ${call} ${call} ${call} K\n` };
}

export function judgeReverse(exercise: ReverseExercise, saidReversed: boolean): boolean {
  return exercise.reversed === saidReversed;
}

// ---- Contest exchange

export interface ExchangeExercise {
  call: string;
  serial: string;
  /** What the station sends: the member's call, the report and serial twice, its own call. */
  text: string;
}

export function exchangeExercise(random: Random, myCall: string): ExchangeExercise {
  const call = randomCallsign(random);
  const n = 1 + random.int(999);
  const serial = String(n).padStart(3, '0');
  const me = myCall.trim().toUpperCase() || 'YOU';
  return { call, serial, text: `${me} 599 ${serial} ${serial} ${call}\n` };
}

export interface ExchangeJudgement {
  callOk: boolean;
  serialOk: boolean;
  ok: boolean;
}

/** Leading zeros and spaces are not counted: "12" copies "012". */
export function judgeExchange(exercise: ExchangeExercise, copied: { call: string; serial: string }): ExchangeJudgement {
  const callOk = copied.call.trim().toUpperCase() === exercise.call;
  const digits = copied.serial.trim();
  const serialOk = /^\d+$/.test(digits) && Number(digits) === Number(exercise.serial);
  return { callOk, serialOk, ok: callOk && serialOk };
}
