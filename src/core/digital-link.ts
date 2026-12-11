/**
 * What the digital modes put on the wire (A60), as a pure module.
 *
 * §7's rule for CW is "send keying events, not audio": the receiving browser
 * makes the tone. A60 keeps the rule for every digital mode. What travels is
 * the content — the characters a member typed, an FT8 message, the lines of
 * a picture — stamped with the sender's clock, and the receiving browser
 * runs the modem itself (`modem.ts`), passes the audio through the band
 * conditions and decodes what it hears. A packet is a few dozen bytes where
 * audio would be kilobytes a second, and no member ever hears a sound that
 * another member's browser made.
 *
 * Timing is `link.ts`'s job and is not repeated here. A text chunk is
 * scheduled exactly as a key-up would be — sender time, plus the clock
 * offset, plus the play-out buffer — by the same `KeyLink`, so the offset
 * estimate, the growing and shrinking buffer and the duplicate check are
 * the ones already measured for CW. One rule of that link matters more for
 * text than it did for keying: a late key-UP is always played, never
 * dropped, because a tone left running is worse than a click. Text chunks
 * go through as key-ups for the same reason — a chunk that arrives late is
 * a character copied late, while a chunk dropped is a hole in the QSO.
 *
 * Three packet shapes share the contact's data channel with the CW key
 * packets, told apart by `k`:
 *
 *   sym        characters for a text mode, or one FT8 message (`modes.ts`
 *              kinds "text" and "slotted"); `end: true` closes an over
 *   pic-start  an SSTV picture begins: which SSTV mode, its size
 *   pic        one line of it, as RGB bytes in base64
 *
 * Pictures travel only on the data channel, member to member, encrypted by
 * WebRTC, and never on the server path (A60: the member's own picture is not
 * kept on the server, and the server cannot read it on the way through
 * either). Text and FT8 may also go by the server path so that members
 * tuning across hear a CQ, as CW keying does.
 *
 * Everything is parsed, not trusted, as in `signalling.ts`: these packets
 * come from another member.
 */

import { KeyLink, type Disposition, type KeyPacket, type LinkOptions, type LinkStats } from './link';
import { MODES, isModeId, type ModeId } from './modes';

/** Characters in one text packet: about two seconds of RTTY. */
export const MAX_SYMBOL_TEXT = 64;
/** The largest picture any SSTV mode here sends. */
export const MAX_PICTURE_WIDTH = 320;
export const MAX_PICTURE_HEIGHT = 256;

export type SstvMode = 'robot36' | 'martin1' | 'scottie1';
export const SSTV_MODES: readonly SstvMode[] = Object.freeze(['robot36', 'martin1', 'scottie1']);

export interface SymbolPacket {
  k: 'sym';
  seq: number;
  /** Sender's clock when this chunk starts on air, in ms. */
  t: number;
  mode: ModeId;
  text: string;
  /** Present and true on the last chunk of an over. */
  end?: true;
}

export interface PictureStart {
  k: 'pic-start';
  seq: number;
  t: number;
  sstv: SstvMode;
  width: number;
  height: number;
}

export interface PictureLine {
  k: 'pic';
  seq: number;
  t: number;
  line: number;
  /** width × 3 bytes, R G B, base64. */
  rgb: string;
}

export type ChannelPacket =
  | { type: 'key'; packet: KeyPacket }
  | { type: 'sym'; packet: SymbolPacket }
  | { type: 'pic-start'; packet: PictureStart }
  | { type: 'pic'; packet: PictureLine };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const int = (v: unknown): v is number => num(v) && Number.isInteger(v);

/**
 * Characters a text mode may carry: printable ASCII, and the line breaks
 * RTTY and PSK31 operators send. Anything else is someone else's protocol
 * or someone being clever, and the packet is dropped whole.
 */
const TEXT_OK = /^[\x20-\x7E\r\n]*$/;

/** Whether a mode's content goes in `sym` packets (text and FT8, not CW or SSTV). */
export function carriesSymbols(mode: ModeId): boolean {
  const kind = MODES[mode].kind;
  return kind === 'text' || kind === 'slotted';
}

export function parseSymbolPacket(value: unknown): SymbolPacket | null {
  if (!isObject(value) || value.k !== 'sym') return null;
  if (!int(value.seq) || value.seq < 0 || !num(value.t)) return null;
  if (!isModeId(value.mode) || !carriesSymbols(value.mode)) return null;
  if (typeof value.text !== 'string' || value.text.length > MAX_SYMBOL_TEXT || !TEXT_OK.test(value.text)) return null;
  const packet: SymbolPacket = { k: 'sym', seq: value.seq, t: value.t, mode: value.mode, text: value.text };
  if (value.end === true) packet.end = true;
  return packet;
}

/** Bytes a base64 string decodes to, or -1 if it is not well-formed base64. */
export function base64Length(text: string): number {
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return -1;
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return (text.length / 4) * 3 - pad;
}

export function parsePictureStart(value: unknown): PictureStart | null {
  if (!isObject(value) || value.k !== 'pic-start') return null;
  if (!int(value.seq) || value.seq < 0 || !num(value.t)) return null;
  if (typeof value.sstv !== 'string' || !(SSTV_MODES as readonly string[]).includes(value.sstv)) return null;
  if (!int(value.width) || value.width < 1 || value.width > MAX_PICTURE_WIDTH) return null;
  if (!int(value.height) || value.height < 1 || value.height > MAX_PICTURE_HEIGHT) return null;
  return { k: 'pic-start', seq: value.seq, t: value.t, sstv: value.sstv as SstvMode, width: value.width, height: value.height };
}

/**
 * A picture line. Its length is checked against the picture it belongs to,
 * so the caller passes the width from the `pic-start` it holds; a line with
 * no picture started is not accepted.
 */
export function parsePictureLine(value: unknown, start: PictureStart | null): PictureLine | null {
  if (start === null || !isObject(value) || value.k !== 'pic') return null;
  if (!int(value.seq) || value.seq < 0 || !num(value.t)) return null;
  if (!int(value.line) || value.line < 0 || value.line >= start.height) return null;
  if (typeof value.rgb !== 'string' || base64Length(value.rgb) !== start.width * 3) return null;
  return { k: 'pic', seq: value.seq, t: value.t, line: value.line, rgb: value.rgb };
}

/**
 * Anything that arrives on a contact's data channel. CW key packets carry
 * no `k` and keep their old shape, so a member on an older build can still
 * work a member on this one in CW.
 */
export function parseChannelPacket(value: unknown, picture: PictureStart | null = null): ChannelPacket | null {
  if (!isObject(value)) return null;
  if (value.k === undefined) {
    return int(value.seq) && num(value.t) && typeof value.down === 'boolean'
      ? { type: 'key', packet: { seq: value.seq, t: value.t, down: value.down } }
      : null;
  }
  switch (value.k) {
    case 'sym': {
      const packet = parseSymbolPacket(value);
      return packet ? { type: 'sym', packet } : null;
    }
    case 'pic-start': {
      const packet = parsePictureStart(value);
      return packet ? { type: 'pic-start', packet } : null;
    }
    case 'pic': {
      const packet = parsePictureLine(value, picture);
      return packet ? { type: 'pic', packet } : null;
    }
    default:
      return null;
  }
}

/**
 * Cuts typed text into packets no longer than MAX_SYMBOL_TEXT, each stamped
 * with the sender-clock time its first character goes on air. `charMs` is
 * how long one character takes in the mode (for RTTY at 45.45 baud, 7.5
 * bits of 22 ms: about 165 ms), so chunk n starts where chunk n−1 ends and
 * the receiver hears one unbroken transmission.
 */
export function packetiseText(
  text: string,
  mode: ModeId,
  startT: number,
  charMs: number,
  firstSeq = 0,
  end = true,
): SymbolPacket[] {
  const packets: SymbolPacket[] = [];
  const chars = [...text];
  for (let i = 0, seq = firstSeq; i < chars.length || (i === 0 && end); i += MAX_SYMBOL_TEXT, seq += 1) {
    const piece = chars.slice(i, i + MAX_SYMBOL_TEXT).join('');
    const packet: SymbolPacket = { k: 'sym', seq, t: startT + i * charMs, mode, text: piece };
    if (end && i + MAX_SYMBOL_TEXT >= chars.length) packet.end = true;
    packets.push(packet);
    if (chars.length === 0) break;
  }
  return packets;
}

export interface ScheduledSymbols {
  seq: number;
  mode: ModeId;
  text: string;
  end: boolean;
  /** Receiver-clock time to start making this chunk's audio, in ms. */
  playAtMs: number;
  lateByMs: number;
  disposition: Disposition;
}

/**
 * The receiving end of a text or FT8 contact: `KeyLink`'s timing applied to
 * symbol chunks. A duplicate (the same chunk by the data channel and the
 * server path) comes back marked so, for the caller to ignore.
 */
export class SymbolLink {
  private readonly link: KeyLink;

  constructor(options: Partial<LinkOptions> = {}) {
    this.link = new KeyLink(options);
  }

  receive(packet: SymbolPacket, atMs: number): ScheduledSymbols {
    // As a key-up: never dropped, however late (see the header).
    const scheduled = this.link.receive({ seq: packet.seq, t: packet.t, down: false }, atMs);
    if (scheduled === null) throw new Error('a key-up is never dropped'); // KeyLink's own rule
    return {
      seq: packet.seq,
      mode: packet.mode,
      text: packet.text,
      end: packet.end === true,
      playAtMs: scheduled.playAtMs,
      lateByMs: scheduled.lateByMs,
      disposition: scheduled.disposition,
    };
  }

  get stats(): LinkStats {
    return this.link.stats;
  }
}

/** What a contact does with each kind of packet off its data channel. */
export interface ChannelHandlers {
  key: (packet: KeyPacket) => void;
  symbols?: (packet: SymbolPacket) => void;
  pictureStart?: (packet: PictureStart) => void;
  pictureLine?: (packet: PictureLine, start: PictureStart) => void;
}

/**
 * The reading end of one contact's data channel (`net/peer.ts`).
 *
 * A picture line is only valid against the picture it belongs to, so
 * something has to remember the last `pic-start` between messages. That
 * memory is here, in a pure class under test, rather than in the WebRTC
 * wrapper where nothing can test it. A new `pic-start` replaces the old
 * picture: the sender has begun another, and lines of the first are no
 * longer accepted.
 *
 * Anything unparseable, and any kind the contact has no handler for, is
 * dropped and counted, never acted on.
 */
export class ChannelReader {
  private picture: PictureStart | null = null;
  private droppedCount = 0;

  constructor(private readonly handlers: ChannelHandlers) {}

  /** One message as it came off the channel. Returns whether it was used. */
  read(data: unknown): boolean {
    if (typeof data !== 'string') return this.drop();
    let raw: unknown;
    try {
      raw = JSON.parse(data) as unknown;
    } catch {
      return this.drop();
    }
    const parsed = parseChannelPacket(raw, this.picture);
    if (parsed === null) return this.drop();
    switch (parsed.type) {
      case 'key':
        this.handlers.key(parsed.packet);
        return true;
      case 'sym':
        if (!this.handlers.symbols) return this.drop();
        this.handlers.symbols(parsed.packet);
        return true;
      case 'pic-start':
        if (!this.handlers.pictureStart) return this.drop();
        this.picture = parsed.packet;
        this.handlers.pictureStart(parsed.packet);
        return true;
      case 'pic':
        if (!this.handlers.pictureLine || this.picture === null) return this.drop();
        this.handlers.pictureLine(parsed.packet, this.picture);
        return true;
      default:
        return this.drop();
    }
  }

  /** The picture whose lines are being accepted, if any. */
  get currentPicture(): PictureStart | null {
    return this.picture;
  }

  get dropped(): number {
    return this.droppedCount;
  }

  private drop(): false {
    this.droppedCount += 1;
    return false;
  }
}
