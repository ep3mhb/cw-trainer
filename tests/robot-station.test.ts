import { describe, expect, it } from 'vitest';
import { fromKeyboardStyle, textModeRobot, toKeyboardStyle } from '../src/core/robot-station';
import { seeded } from '../src/core/random';

const options = (role: 'answering' | 'calling') => ({
  studentCallsign: 'A60X', role, difficulty: 'machine' as const, ragchew: false, random: seeded(4), wpm: 20, hour: 9,
});

describe('a robot in a keyboard mode', () => {
  it('writes CW’s BT separators as lines, and ends every over with a line break', () => {
    expect(toKeyboardStyle('A60X DE G4ABC = UR RST 599 = KN')).toBe('A60X DE G4ABC\nUR RST 599\nKN\n');
  });

  it('reads a keyboard operator’s lines as one over', () => {
    expect(fromKeyboardStyle('cq cq\r\nde a60x\n\nk')).toBe('CQ CQ DE A60X K');
  });

  it('opens with CQ when the member answers, and says nothing first when the member calls', () => {
    const answering = textModeRobot('rtty', options('answering'));
    expect(answering.opening()).toMatch(/^CQ CQ CQ DE \S+ \S+ K\n$/);
    expect(textModeRobot('rtty', options('calling')).opening()).toBeNull();
  });

  it('works a whole contact from the member’s macros to the sign-off', () => {
    const robot = textModeRobot('psk31', options('answering'));
    robot.opening();
    const call = robot.callsign;
    const answer = robot.hear(`${call} DE A60X A60X KN\n`);
    expect(answer).toContain('A60X');
    let reply = robot.hear(`${call} DE A60X\nTNX FER CALL UR 599 599\nNAME HR MO\n${call} DE A60X KN\n`);
    for (let i = 0; i < 4 && !robot.done; i += 1) {
      reply = robot.hear(`${call} DE A60X\nTNX FER QSO 73\n${call} DE A60X SK\n`);
    }
    expect(robot.done).toBe(true);
    expect(reply === null || reply.endsWith('\n')).toBe(true);
  });
});
