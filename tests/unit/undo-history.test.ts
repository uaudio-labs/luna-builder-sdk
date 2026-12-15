/**
 * The session's undo history (fact 281, GitHub issue #47): `undo_queues` lists the origin, the
 * applied entries and those left to redo; `undo`/`redo` take a `count`; a redone entry keeps
 * its uid; a new action drops what was left to redo. `session.undoHistory` types the list and
 * `session.undoTo(uid)` moves to an entry in one command.
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

async function connected() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  const track = session.tracks.byId('Vocal')!;
  await track.loadStrip();
  await track.controls.load();
  return { engine, luna, session, track };
}

const names = (s: Luna.Session) => s.undoHistory.items.map((e) => e.name.value);
const states = (s: Luna.Session) => s.undoHistory.items.map((e) => e.state.value);

describe('MockEngine undo history (fact 281)', () => {
  it('lists undo_queues with the origin first, names entries as LUNA does, and honours count', async () => {
    const { engine, luna, track } = await connected();
    await track.gain.real.set(-3);
    await track.gain.real.set(-6);
    await track.mute.real.set(true);
    await engine.settled();
    const queue = engine.children('/sessions/abc/undo_queues');
    expect(queue[0]).toBe(Luna.UNDO_ORIGIN_UID);
    expect(queue.map((c) => engine.value(`/sessions/abc/undo_queues/${c}`, 'name'))).toEqual(['origin', 'Volume Change', 'Volume Change', 'Mute Change']);
    const [, first, , third] = queue;

    // count: 2 moves two entries in one call and answers the entry it ended on.
    const undone = await luna.raw.post('/sessions/abc/undo', { session_uid: 'abc', count: 2 });
    expect(undone).toEqual({ uid: first });
    await engine.settled();
    expect(track.gain.real.value).toBe(-3);
    expect(track.mute.on).toBe(false);

    // Redone entries keep their uids, and stay listed.
    expect(await luna.raw.post('/sessions/abc/redo', { session_uid: 'abc', count: 5 })).toEqual({ uid: third });
    expect(engine.children('/sessions/abc/undo_queues')).toEqual(queue);
    expect(engine.value('/sessions/abc', 'undo_uid')).toBe(third);

    // Undoing everything ends on the origin; one more undo has nothing to do.
    expect(await luna.raw.post('/sessions/abc/undo', { session_uid: 'abc', count: 3 })).toEqual({ uid: Luna.UNDO_ORIGIN_UID });
    expect(await luna.raw.post('/sessions/abc/undo', { session_uid: 'abc', count: 1 })).toBeNull();

    // A new action drops what was left to redo.
    await luna.raw.post('/sessions/abc/redo', { session_uid: 'abc', count: 1 });
    const added = engine.addUndoEntry('abc', 'Set Marker');
    await engine.settled();
    expect(engine.children('/sessions/abc/undo_queues')).toEqual([Luna.UNDO_ORIGIN_UID, first, added]);
    expect(engine.value('/sessions/abc', 'can_redo')).toBe(false);
    await luna.close();
  });

  it('keeps the newest 64 entries after the origin, as LUNA does', async () => {
    const { engine, luna } = await connected();
    const uids = Array.from({ length: 66 }, (_, i) => engine.addUndoEntry('abc', `Edit ${i}`));
    await engine.settled();
    const queue = engine.children('/sessions/abc/undo_queues');
    expect(queue).toHaveLength(65);
    expect(queue.slice(0, 2)).toEqual([Luna.UNDO_ORIGIN_UID, uids[2]]);
    expect(engine.undoEntries('abc')).toHaveLength(64);
    await luna.close();
  });
});

describe('Session.undoHistory and undoTo (fact 281)', () => {
  it('reads nothing more under undo_queues as entries come, until loaded', async () => {
    const { engine, luna, session, track } = await connected(); // ready() read the session tree once
    const from = engine.requests.length;
    await track.gain.real.set(-3);
    engine.addUndoEntry('abc', 'Set Marker');
    await engine.settled();
    await luna.settled();
    expect(engine.requests.slice(from).filter((r) => r.verb === 'get' && r.path.includes('/undo_queues'))).toEqual([]);
    await session.undoHistory.load();
    expect(names(session)).toEqual(['origin', 'Volume Change', 'Set Marker']);
    await luna.close();
  });

  it('types the history with each entry\'s state, following undo and redo', async () => {
    const { engine, luna, session } = await connected();
    await session.undoHistory.load();
    expect(names(session)).toEqual(['origin']);
    expect(states(session)).toEqual(['current']);
    expect(session.undoHistory.items[0]!.isOrigin).toBe(true);

    for (const name of ['Set Marker', 'New Track', 'Volume Change']) engine.addUndoEntry('abc', name);
    await engine.settled();
    await luna.settled();
    expect(names(session)).toEqual(['origin', 'Set Marker', 'New Track', 'Volume Change']);
    expect(states(session)).toEqual(['done', 'done', 'done', 'current']);

    await session.undo(2);
    await luna.settled();
    expect(states(session)).toEqual(['done', 'current', 'redo', 'redo']);
    await luna.close();
  });

  it('undoTo moves back and forth in one command, and does nothing for the current entry', async () => {
    const { engine, luna, session, track } = await connected();
    await track.gain.real.set(-3);
    await track.gain.real.set(-6);
    await track.gain.real.set(-9);
    await engine.settled();
    await session.undoHistory.load();
    const [origin, first, , third] = session.undoHistory.items.map((e) => e.id);

    const sent = () => engine.requests.filter((r) => /\/(undo|redo)$/.test(r.path)).map((r) => [r.path.split('/').pop(), (r.data as { count: number }).count]);
    await session.undoTo(first!);
    expect(session.undoUid.value).toBe(first);
    expect(track.gain.real.value).toBe(-3);
    await session.undoTo(third!);
    expect(track.gain.real.value).toBe(-9);
    await session.undoTo(origin!);
    expect(track.gain.real.value).toBe(0);
    expect(states(session)).toEqual(['current', 'redo', 'redo', 'redo']);
    await session.undoTo(origin!);
    expect(sent()).toEqual([['undo', 2], ['redo', 2], ['undo', 3]]);
    await luna.close();
  });

  it('undoTo rejects an unknown entry with not_found, and undo_stopped when LUNA ends elsewhere', async () => {
    const { engine, luna, session } = await connected();
    engine.addUndoEntry('abc', 'One');
    engine.addUndoEntry('abc', 'Two');
    await engine.settled();
    await expect(session.undoTo('nope')).rejects.toMatchObject({ code: 'not_found' });

    // A LUNA that moves only one step per command.
    engine.overrideCommand('/sessions/abc/undo', (_data, eng) => eng.undoRedo('abc', 'undo', 1));
    await expect(session.undoTo(Luna.UNDO_ORIGIN_UID)).rejects.toMatchObject({ code: 'undo_stopped', message: expect.stringContaining('"One"') });
    await luna.close();
  });
});
