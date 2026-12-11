/**
 * Server 0.12.0 for the digital modes (RFD A60): the only server release of
 * the eight, so everything the later client releases rely on is proved here.
 *
 * As in hub.test.ts, every message the hub sends goes through the CLIENT's
 * parser (FakeSocket), so a shape the browser cannot read fails here.
 */

import { describe, expect, it } from 'vitest';
import { world } from './helpers';

const post = (path: string, body: unknown, token: string | null = null) => ({ method: 'POST', path, token, body });
const put = (path: string, body: unknown, token: string | null) => ({ method: 'PUT', path, token, body });
const get = (path: string, token: string | null) => ({ method: 'GET', path, token, body: null });

describe('modes on the band', () => {
  it('holds a digital spot inside its own segment and tells everyone the mode', async () => {
    const w = world();
    const a = await w.join((await w.member('Anna', 'a@example.com', 'G4ABC')).token);
    const b = await w.join((await w.member('Bo', 'b@example.com', 'DL1BO')).token);
    await a.send({ kind: 'spot', frequencyHz: 7_045_000, calling: true, mode: 'rtty' });
    expect(b.socket.last('band')?.stations[0]).toMatchObject({ callsign: 'G4ABC', frequencyHz: 7_045_000, mode: 'rtty' });
    // Asked for RTTY in the middle of the CW segment: snapped into RTTY's.
    await a.send({ kind: 'spot', frequencyHz: 7_010_000, calling: false, mode: 'rtty' });
    expect(b.socket.last('band')?.stations[0]?.frequencyHz).toBe(7_040_000);
  });

  it('leaves a CW station looking exactly as it did, with no mode field', async () => {
    const w = world();
    const a = await w.join((await w.member('Anna', 'a@example.com', 'G4ABC')).token);
    await a.send({ kind: 'spot', frequencyHz: 7_020_000, calling: true });
    expect(a.socket.last('band')?.stations[0]).not.toHaveProperty('mode');
  });

  it('refuses a CQ on top of another digital signal, measuring both widths', async () => {
    const w = world();
    const a = await w.join((await w.member('Anna', 'a@example.com', 'G4ABC')).token);
    const b = await w.join((await w.member('Bo', 'b@example.com', 'DL1BO')).token);
    await a.send({ kind: 'spot', frequencyHz: 7_045_000, calling: true, mode: 'rtty' });
    // PSK31 next to RTTY needs (63 + 250) / 2 + 50 Hz.
    await b.send({ kind: 'spot', frequencyHz: 7_045_150, calling: true, mode: 'psk31' });
    expect(b.socket.last('error')?.code).toBe('band-full');
    b.socket.drain();
    await b.send({ kind: 'spot', frequencyHz: 7_045_250, calling: true, mode: 'psk31' });
    expect(b.socket.last('error')).toBeUndefined();
    // Answering — tuning onto a station without calling — is always allowed.
    await b.send({ kind: 'spot', frequencyHz: 7_045_000, calling: false, mode: 'rtty' });
    expect(b.socket.last('error')).toBeUndefined();
  });
});

describe('symbols', () => {
  it('fans a text chunk out to everyone else, and the band shows who is sending', async () => {
    const w = world();
    const a = await w.join((await w.member('Anna', 'a@example.com', 'G4ABC')).token);
    const b = await w.join((await w.member('Bo', 'b@example.com', 'DL1BO')).token);
    await a.send({ kind: 'spot', frequencyHz: 7_045_000, calling: true, mode: 'rtty' });
    await a.send({ kind: 'sym', seq: 0, t: 100, mode: 'rtty', text: 'CQ CQ DE G4ABC' });
    expect(b.socket.last('symbols')).toEqual({
      kind: 'symbols', peer: a.id, seq: 0, t: 100, mode: 'rtty', text: 'CQ CQ DE G4ABC',
    });
    expect(a.socket.last('symbols')).toBeUndefined();
    expect(b.socket.last('band')?.stations[0]?.transmitting).toBe(true);
    await a.send({ kind: 'sym', seq: 1, t: 2400, mode: 'rtty', text: ' K', end: true });
    expect(b.socket.last('symbols')?.end).toBe(true);
    expect(b.socket.last('band')?.stations[0]?.transmitting).toBe(false);
  });

  it('drops a chunk from a member off the band or on another mode', async () => {
    const w = world();
    const a = await w.join((await w.member('Anna', 'a@example.com', 'G4ABC')).token);
    const b = await w.join((await w.member('Bo', 'b@example.com', 'DL1BO')).token);
    await a.send({ kind: 'sym', seq: 0, t: 0, mode: 'rtty', text: 'HI' });
    expect(b.socket.last('symbols')).toBeUndefined();
    await a.send({ kind: 'spot', frequencyHz: 7_045_000, calling: true, mode: 'psk31' });
    await a.send({ kind: 'sym', seq: 1, t: 0, mode: 'rtty', text: 'HI' });
    expect(b.socket.last('symbols')).toBeUndefined();
  });

  it('refuses CW, SSTV or text no mode sends as a symbol chunk', async () => {
    const w = world();
    const a = await w.join((await w.member('Anna', 'a@example.com', 'G4ABC')).token);
    for (const bad of [
      { kind: 'sym', seq: 0, t: 0, mode: 'cw', text: 'HI' },
      { kind: 'sym', seq: 0, t: 0, mode: 'sstv', text: 'HI' },
      { kind: 'sym', seq: 0, t: 0, mode: 'rtty', text: 'X'.repeat(65) },
      { kind: 'sym', seq: 0, t: 0, mode: 'rtty', text: 'ü' },
    ]) {
      a.socket.drain();
      await a.send(bad);
      expect(a.socket.last('error')?.code).toBe('bad-message');
    }
  });
});

describe('the picture report', () => {
  it('records file name, size, date and sender, and shows them to an administrator only', async () => {
    const w = world();
    const admin = await w.member('Mohammad', 'm@example.com', 'EP2MHB');
    const anna = await w.member('Anna', 'a@example.com', 'G4ABC');
    const a = await w.join(anna.token);
    await a.send({ kind: 'picture', fileName: 'my shack.jpg', size: 183_211 });
    expect((await w.api.handle(get('/api/admin/pictures', anna.token))).status).toBe(403);
    const res = await w.api.handle(get('/api/admin/pictures', admin.token));
    expect(res.status).toBe(200);
    const { pictures } = res.body as { pictures: { fileName: string; size: number; sender: string; sentAt: unknown }[] };
    expect(pictures).toHaveLength(1);
    expect(pictures[0]).toMatchObject({ fileName: 'my shack.jpg', size: 183_211, sender: 'G4ABC' });
    expect(pictures[0]?.sentAt).toBeTruthy();
  });

  it('cleans the file name and refuses a record without one', async () => {
    const w = world();
    const admin = await w.member('Mohammad', 'm@example.com', 'EP2MHB');
    const a = await w.join((await w.member('Anna', 'a@example.com', 'G4ABC')).token);
    await a.send({ kind: 'picture', fileName: 'a\u0007b\n.png', size: 10 });
    await a.send({ kind: 'picture', fileName: '\u0001', size: 10 });
    expect(a.socket.last('error')?.code).toBe('bad-message');
    await a.send({ kind: 'picture', fileName: 'x.png', size: -1 });
    const { pictures } = (await w.api.handle(get('/api/admin/pictures', admin.token))).body as { pictures: { fileName: string }[] };
    expect(pictures.map((p) => p.fileName)).toEqual(['ab.png']);
  });

  it('forgets a member’s pictures when the account is closed', async () => {
    const w = world();
    const anna = await w.member('Anna', 'a@example.com', 'G4ABC');
    const a = await w.join(anna.token);
    await a.send({ kind: 'picture', fileName: 'x.png', size: 1 });
    const id = (await w.store.memberByCallsign('G4ABC'))?.id as number;
    await w.store.deleteMember(id);
    expect(await w.store.listPictures()).toEqual([]);
  });
});

describe('the server clock', () => {
  it('tells anyone the time, for FT8’s periods', async () => {
    const w = world();
    const res = await w.api.handle(get('/api/time', null));
    expect(res).toMatchObject({ status: 200, body: { t: w.clock.now } });
  });
});

describe('training records by mode', () => {
  const session = (id: string, over: Record<string, unknown> = {}) => ({
    id, startedAt: 1_700_000_000_000, endedAt: 1_700_000_060_000, lessonType: 'groups',
    characterWpm: 18, effectiveWpm: 8, attempted: 10, correct: 9, unlockedCount: 5, conditions: 'off',
    characters: [{ character: 'K', attempted: 10, correct: 9, responseMsTotal: 9000 }],
    ...over,
  });

  it('keeps CW’s characters and course position apart from a digital mode’s', async () => {
    const w = world();
    const me = await w.member('Anna', 'a@example.com', 'G4ABC');
    await w.api.handle(put('/api/me/keep-records', { enabled: true }, me.token));
    await w.api.handle(post('/api/me/training', {
      sessions: [
        session('s-1'),
        session('s-2', { mode: 'hell', unlockedCount: 30, characters: [{ character: 'K', attempted: 4, correct: 1, responseMsTotal: 100 }] }),
      ],
    }, me.token));
    const body = (await w.api.handle(get('/api/me/training', me.token))).body as {
      sessions: { sessionId: string; mode: string }[];
      characters: { character: string; attempted: number }[];
      byMode: Record<string, { character: string; attempted: number }[]>;
      unlocked: number;
    };
    expect(body.sessions.map((s) => [s.sessionId, s.mode])).toEqual([['s-1', 'cw'], ['s-2', 'hell']]);
    expect(body.characters).toEqual([{ character: 'K', attempted: 10, correct: 9, responseMsTotal: 9000 }]);
    expect(body.byMode.hell).toEqual([{ character: 'K', attempted: 4, correct: 1, responseMsTotal: 100 }]);
    expect(body.unlocked).toBe(5);
  });

  it('refuses a session in a mode it does not know, rather than filing it as CW', async () => {
    const w = world();
    const me = await w.member('Anna', 'a@example.com', 'G4ABC');
    await w.api.handle(put('/api/me/keep-records', { enabled: true }, me.token));
    const res = await w.api.handle(post('/api/me/training', { sessions: [session('s-9', { mode: 'olivia' })] }, me.token));
    expect(res.status).toBe(400);
  });
});
