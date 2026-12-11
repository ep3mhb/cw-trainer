import { describe, expect, it } from 'vitest';
import { ChannelReader, type PictureLine, type PictureStart, type SymbolPacket } from '../src/core/digital-link';
import type { KeyPacket } from '../src/core/link';

const b64 = (bytes: number) => Buffer.from(new Uint8Array(bytes)).toString('base64');

function reader(withDigital = true) {
  const got = { keys: [] as KeyPacket[], syms: [] as SymbolPacket[], starts: [] as PictureStart[], lines: [] as PictureLine[] };
  const r = new ChannelReader({
    key: (p) => got.keys.push(p),
    ...(withDigital ? {
      symbols: (p: SymbolPacket) => got.syms.push(p),
      pictureStart: (p: PictureStart) => got.starts.push(p),
      pictureLine: (p: PictureLine) => got.lines.push(p),
    } : {}),
  });
  return { r, got };
}

describe('a contact’s data channel, read', () => {
  it('passes CW key packets in their old shape, so older builds still work CW', () => {
    const { r, got } = reader();
    expect(r.read(JSON.stringify({ seq: 1, t: 10, down: true }))).toBe(true);
    expect(got.keys).toEqual([{ seq: 1, t: 10, down: true }]);
  });

  it('passes symbol chunks to the digital handler', () => {
    const { r, got } = reader();
    expect(r.read(JSON.stringify({ k: 'sym', seq: 0, t: 5, mode: 'rtty', text: 'CQ', end: true }))).toBe(true);
    expect(got.syms[0]?.text).toBe('CQ');
  });

  it('accepts a picture line only against the picture that was started', () => {
    const { r, got } = reader();
    const line = { k: 'pic', seq: 2, t: 2, line: 0, rgb: b64(4 * 3) };
    expect(r.read(JSON.stringify(line))).toBe(false); // no picture yet
    r.read(JSON.stringify({ k: 'pic-start', seq: 1, t: 1, sstv: 'robot36', width: 4, height: 2 }));
    expect(r.currentPicture?.width).toBe(4);
    expect(r.read(JSON.stringify(line))).toBe(true);
    expect(r.read(JSON.stringify({ ...line, rgb: b64(5 * 3) }))).toBe(false); // wrong width
    expect(r.read(JSON.stringify({ ...line, line: 2 }))).toBe(false); // beyond the height
    expect(got.lines).toHaveLength(1);
  });

  it('forgets the old picture when a new one starts', () => {
    const { r } = reader();
    r.read(JSON.stringify({ k: 'pic-start', seq: 1, t: 1, sstv: 'robot36', width: 4, height: 2 }));
    r.read(JSON.stringify({ k: 'pic-start', seq: 2, t: 2, sstv: 'martin1', width: 8, height: 2 }));
    expect(r.read(JSON.stringify({ k: 'pic', seq: 3, t: 3, line: 0, rgb: b64(4 * 3) }))).toBe(false);
    expect(r.read(JSON.stringify({ k: 'pic', seq: 4, t: 4, line: 0, rgb: b64(8 * 3) }))).toBe(true);
  });

  it('drops and counts what it cannot use, and never throws', () => {
    const { r, got } = reader(false);
    expect(r.read('not json')).toBe(false);
    expect(r.read(new ArrayBuffer(4))).toBe(false);
    expect(r.read(JSON.stringify({ k: 'olivia', seq: 1 }))).toBe(false);
    // A CW-only contact has no digital handlers: the chunk is dropped, not mistaken for keying.
    expect(r.read(JSON.stringify({ k: 'sym', seq: 0, t: 5, mode: 'rtty', text: 'CQ' }))).toBe(false);
    expect(r.dropped).toBe(4);
    expect(got.keys).toHaveLength(0);
  });
});
