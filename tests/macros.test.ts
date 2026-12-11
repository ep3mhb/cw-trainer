import { describe, expect, it } from 'vitest';
import { DEFAULT_MACROS, expandMacro, missingFields, sendableText } from '../src/core/macros';

describe('transmit macros', () => {
  it('fills the callsigns and the report', () => {
    expect(expandMacro('<CALL> DE <MYCALL> UR <RST>', { myCall: 'a60x', call: ' ep2abc ', rst: '599' }))
      .toBe('EP2ABC DE A60X UR 599');
  });

  it('leaves an unfilled field visible instead of sending a hole', () => {
    const text = expandMacro(DEFAULT_MACROS[1]?.text ?? '', { myCall: 'A60X' });
    expect(text.startsWith('<CALL> DE A60X')).toBe(true);
    expect(missingFields(text)).toEqual(['CALL']);
  });

  it('has the customary four, each ending its over on a new line', () => {
    expect(DEFAULT_MACROS.map((m) => m.label)).toEqual(['CQ', 'Answer', 'Report', '73']);
    for (const m of DEFAULT_MACROS) expect(m.text.endsWith('\n')).toBe(true);
  });

  it('keeps only what a text mode can carry, in capitals', () => {
    expect(sendableText('cq de a60x\r\nسلام 73')).toBe('CQ DE A60X\n 73');
  });
});
