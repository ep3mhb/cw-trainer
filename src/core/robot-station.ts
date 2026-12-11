/**
 * The robot framework for the digital modes (A60, 0.16.0).
 *
 * The robot operator of the QSO tab (`qso.ts`) is a template state machine
 * over text: what the student sent goes in, what the robot says comes out.
 * Nothing in it is Morse, so the same machine can work a member in any
 * keyboard mode. This module is the frame that lets it: one interface every
 * mode's robot speaks, and the adapter for the text modes.
 *
 * Two things change between CW and a keyboard mode, and only the adapter
 * knows them. Out: CW separates the parts of an over with BT ("="), which a
 * keyboard operator writes as a new line, and every over ends with a line
 * break so the next one starts clean. In: a keyboard operator's line breaks
 * are only layout, so they become spaces before the state machine reads the
 * text. Everything the robot decides is `qso.ts`'s, already tested.
 *
 * The FT8 robot (0.21.0) speaks the same interface with fixed messages per
 * period; the SSTV robot (0.19.0) sends test pictures. Both plug in here.
 */

import type { ModeId } from './modes';
import { respond, startQso, type QsoOptions, type QsoState } from './qso';

export interface RobotStation {
  readonly mode: ModeId;
  /** The robot's callsign, once it has one on the air. */
  readonly callsign: string;
  /** What the robot sends first, or null when the member is to call. */
  opening(): string | null;
  /** The member's over; the robot's answer, or null if it waits for more. */
  hear(text: string): string | null;
  /** True once the contact is over, either way. */
  readonly done: boolean;
}

/** CW's over, written as a keyboard-mode operator writes it. */
export function toKeyboardStyle(cwText: string): string {
  const lines = cwText
    .split('=')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return `${lines.join('\n')}\n`;
}

/** What a keyboard operator sent, as the state machine reads it. */
export function fromKeyboardStyle(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
}

export function textModeRobot(mode: ModeId, options: QsoOptions): RobotStation {
  const started = startQso(options);
  let state: QsoState = started.state;
  const first = started.send;
  return {
    mode,
    get callsign() { return state.robot.callsign; },
    opening: () => (first === null ? null : toKeyboardStyle(first)),
    hear: (text: string) => {
      const reply = respond(state, fromKeyboardStyle(text));
      state = reply.state;
      return reply.send === null ? null : toKeyboardStyle(reply.send);
    },
    get done() { return state.stage === 'complete' || state.stage === 'abandoned'; },
  };
}
