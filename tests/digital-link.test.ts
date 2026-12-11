import { describe, expect, it } from 'vitest';
import {
  MAX_SYMBOL_TEXT, SymbolLink, base64Length, carriesSymbols, packetiseText,
  parseChannelPacket, parsePictureLine, parsePictureStart, parseSymbolPacket,
  type PictureStart,
} from '../src/core/digital-link';

const b64 = (bytes: number) => Buffer.from(new Uint8Array(bytes)).toString('base64');

describe('which modes travel as symbols', () => {
  it('is the text modes and FT8, not CW or SSTV', () => {
    expect(carriesSymbols('rtty')).toBe(true);
    expect(carriesSymbols('psk31')).toBe(true);
    expect(carriesSymbols('hell')).toBe(true);
    expect(carriesSymbols('ft8')).toBe(true);
    expect(carriesSymbols('cw')).toBe(false);
    expect(carriesSymbols('sstv')).toBe(false);
  });
});

describe('symbol packets are parsed, not trusted', () => {
  const good = { k: 'sym', seq: 3, t: 1000, mode: 'rtty', text: 'CQ CQ DE A60X\n' };

  it('accepts a well-formed chunk, with or without an end mark', () => {
    expect(parseSymbolPacket(good)).toEqual(good);
    expect(parseSymbolPacket({ ...good, end: true })?.end).toBe(true);
    expect(parseSymbolPacket({ ...good, end: 'yes' })?.end).toBeUndefined();
  });

  it('refuses the wrong mode, too much text, or characters no mode sends', () => {
    expect(parseSymbolPacket({ ...good, mode: 'cw' })).toBeNull();
    expect(parseSymbolPacket({ ...good, mode: 'sstv' })).toBeNull();
    expect(parseSymbolPacket({ ...good, mode: 'olivia' })).toBeNull();
    expect(parseSymbolPacket({ ...good, text: 'X'.repeat(MAX_SYMBOL_TEXT + 1) })).toBeNull();
    expect(parseSymbolPacket({ ...good, text: 'سلام' })).toBeNull();
    expect(parseSymbolPacket({ ...good, text: 'A\u0000B' })).toBeNull();
    expect(parseSymbolPacket({ ...good, seq: -1 })).toBeNull();
    expect(parseSymbolPacket({ ...good, seq: 1.5 })).toBeNull();
    expect(parseSymbolPacket({ ...good, t: Number.NaN })).toBeNull();
  });
});

describe('picture packets', () => {
  const start: PictureStart = { k: 'pic-start', seq: 0, t: 0, sstv: 'martin1', width: 320, height: 256 };

  it('measures base64 exactly', () => {
    expect(base64Length(b64(960))).toBe(960);
    expect(base64Length(b64(959))).toBe(959);
    expect(base64Length('abc')).toBe(-1);
    expect(base64Length('ab$=')).toBe(-1);
  });

  it('accepts a picture no larger than the SSTV modes send', () => {
    expect(parsePictureStart(start)).toEqual(start);
    expect(parsePictureStart({ ...start, width: 640 })).toBeNull();
    expect(parsePictureStart({ ...start, height: 0 })).toBeNull();
    expect(parsePictureStart({ ...start, sstv: 'pd290' })).toBeNull();
  });

  it('accepts a line only of the right length, inside a picture already started', () => {
    const line = { k: 'pic', seq: 1, t: 10, line: 0, rgb: b64(960) };
    expect(parsePictureLine(line, start)).toEqual(line);
    expect(parsePictureLine(line, null)).toBeNull();
    expect(parsePictureLine({ ...line, rgb: b64(961) }, start)).toBeNull();
    expect(parsePictureLine({ ...line, line: 256 }, start)).toBeNull();
  });
});

describe('the data channel carries CW and digital side by side', () => {
  it('reads an old CW key packet as it always did', () => {
    expect(parseChannelPacket({ seq: 1, t: 5, down: true })).toEqual({ type: 'key', packet: { seq: 1, t: 5, down: true } });
  });

  it('tells the digital packets apart and drops what it does not know', () => {
    expect(parseChannelPacket({ k: 'sym', seq: 1, t: 5, mode: 'psk31', text: 'HI' })?.type).toBe('sym');
    expect(parseChannelPacket({ k: 'pic-start', seq: 0, t: 0, sstv: 'robot36', width: 320, height: 240 })?.type).toBe('pic-start');
    expect(parseChannelPacket({ k: 'audio', seq: 1, t: 5 })).toBeNull();
    expect(parseChannelPacket('hello')).toBeNull();
  });
});

describe('cutting text into packets', () => {
  it('stamps each chunk where the previous one ends on air', () => {
    const text = 'A'.repeat(150);
    const packets = packetiseText(text, 'rtty', 10_000, 165, 7);
    expect(packets.map((p) => p.text.length)).toEqual([64, 64, 22]);
    expect(packets.map((p) => p.seq)).toEqual([7, 8, 9]);
    expect(packets.map((p) => p.t)).toEqual([10_000, 10_000 + 64 * 165, 10_000 + 128 * 165]);
    expect(packets.map((p) => p.end)).toEqual([undefined, undefined, true]);
    expect(packets.map((p) => p.text).join('')).toBe(text);
  });

  it('can close an over with nothing more to say', () => {
    expect(packetiseText('', 'rtty', 0, 165)).toEqual([{ k: 'sym', seq: 0, t: 0, mode: 'rtty', text: '', end: true }]);
    expect(packetiseText('', 'rtty', 0, 165, 0, false)).toEqual([]);
  });
});

describe('scheduling symbols on the receiver', () => {
  it('keeps the sender’s spacing between chunks, a buffer behind', () => {
    const link = new SymbolLink({ bufferMs: 200 });
    const [a, b] = packetiseText('X'.repeat(100), 'rtty', 0, 165);
    const first = link.receive(a!, 5_030);
    const second = link.receive(b!, 5_030 + 64 * 165 + 12);
    expect(first.playAtMs).toBe(5_030 + 200);
    expect(second.playAtMs - first.playAtMs).toBe(64 * 165);
    expect(second.disposition).toBe('on-time');
  });

  it('plays a late chunk rather than dropping it, and marks a duplicate', () => {
    const link = new SymbolLink({ bufferMs: 200, dropAfterMs: 500 });
    const [a, b] = packetiseText('X'.repeat(100), 'rtty', 0, 165);
    link.receive(a!, 1000);
    const late = link.receive(b!, 1000 + 64 * 165 + 3000);
    expect(late.disposition).toBe('late-played');
    expect(link.receive(b!, 20_000).disposition).toBe('duplicate');
  });
});
