/**
 * Macros for the digital modes' transmit box (A60), as a pure module.
 *
 * Every keyboard-mode program has them: one key sends the CQ, another the
 * reply with the other station's call filled in, another the sign-off. A
 * member learns the shape of a digital QSO by watching what the macros send,
 * so the default set is the customary one, written out in full.
 *
 * Fields in angle brackets are filled at the moment of sending:
 *   <MYCALL>   the member's own callsign (or training identifier)
 *   <CALL>     the station being worked, from the "Their call" box
 *   <RST>      the report to give (599 for RTTY and PSK31 by custom)
 * A field with nothing to fill it is left visible, bracket and all, so the
 * member sees what is missing instead of sending a hole.
 */

export interface Macro {
  id: string;
  /** The button's label, in English in all three languages like other controls. */
  label: string;
  text: string;
}

export const DEFAULT_MACROS: readonly Macro[] = Object.freeze([
  { id: 'cq', label: 'CQ', text: 'CQ CQ CQ DE <MYCALL> <MYCALL> <MYCALL> PSE K\n' },
  { id: 'answer', label: 'Answer', text: '<CALL> DE <MYCALL> <MYCALL> KN\n' },
  { id: 'report', label: 'Report', text: '<CALL> DE <MYCALL> TNX FER CALL UR <RST> <RST> BTU <CALL> DE <MYCALL> KN\n' },
  { id: 'tu', label: '73', text: '<CALL> DE <MYCALL> TNX FER QSO 73 <CALL> DE <MYCALL> SK\n' },
].map((m) => Object.freeze(m)));

export interface MacroFields {
  myCall: string;
  call?: string;
  rst?: string;
}

/** The macro's text with its fields filled; empty fields stay as written. */
export function expandMacro(text: string, fields: MacroFields): string {
  const values: Record<string, string | undefined> = {
    MYCALL: fields.myCall.trim().toUpperCase() || undefined,
    CALL: fields.call?.trim().toUpperCase() || undefined,
    RST: fields.rst?.trim() || undefined,
  };
  return text.replace(/<([A-Z]+)>/g, (whole, name: string) => values[name] ?? whole);
}

/** The fields a text still needs, so the interface can say which box to fill. */
export function missingFields(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/<([A-Z]+)>/g)) if (!out.includes(m[1] as string)) out.push(m[1] as string);
  return out;
}

/** What a text mode can send: printable ASCII and line breaks, upper case as on the air. */
export function sendableText(text: string): string {
  return text.toUpperCase().replace(/\r\n?/g, '\n').replace(/[^\x20-\x7E\n]/g, '');
}
