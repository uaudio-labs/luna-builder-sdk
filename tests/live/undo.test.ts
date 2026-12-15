/**
 * Live lane for undo timing (fact 251) and the undo history (fact 281). Needs LUNA on 4718
 * with a session open. Makes a temporary audio track, writes its gain, undoes and redoes, and
 * deletes the track; the undo entries remain.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const live = process.env['UA_LIVE'] === '1';

describe.skipIf(!live)('live: undo timing', () => {
  let luna: Luna.Client;
  let session: Luna.Session;
  let track: Luna.Track | undefined;

  beforeAll(async () => {
    luna = await Luna.connect({ requestTimeoutMs: 15_000 });
    session = await luna.session();
    await session.ready();
  }, 30_000);

  afterAll(async () => {
    if (track) await session.deleteTracks([track.id]).catch(() => undefined);
    await luna?.close();
  });

  it('undoes a one-shot write sent at once after a new track, with the value restored on return', async () => {
    const [made] = await session.newTrack({ name: 'sdk-live-undo', trackType: 'audio', stemFormat: 'mono' });
    await Luna.settle(() => session.tracks.byId(made!.id)?.name.value !== undefined, 'new track');
    track = session.tracks.byId(made!.id)!;
    await track.loadStrip();
    await track.controls.load();

    // No pause: LUNA records the write's entry ~100 ms later, and undo must wait for it.
    await track.gain.real.set(-6);
    await session.undo();
    expect(session.tracks.byId(track.id)).toBeDefined();
    expect(track.gain.real.value).toBe(0);

    await session.redo();
    expect(track.gain.real.value).toBe(-6);
    // A fresh read agrees with the model.
    const fresh = (await luna.raw.get(`${track.gain.path}?flatvalue=1&commands=0&children=0`)) as { properties?: Record<string, unknown> } & Record<string, unknown>;
    expect((fresh.properties ?? fresh)['real_value']).toBe(-6);
  }, 30_000);

  it('lists the history, keeps uids on redo and moves with undoTo in one command (fact 281)', async () => {
    if (!track) throw new Error('needs the track from the test before');
    await session.undoHistory.load();
    await session.undoHistory.membersReady();
    const start = session.undoUid.value;
    expect(session.undoHistory.byId(start ?? Luna.UNDO_ORIGIN_UID)?.state.value).toBe('current');
    // LUNA keeps the origin and the newest 64 entries, so the list need not grow: follow uids.
    const recorded = async (after: string | null | undefined, what: string) => {
      await Luna.settle(() => session.undoUid.value !== after && session.undoHistory.items.at(-1)?.id === session.undoUid.value, what);
      return session.undoUid.value;
    };
    await track.gain.real.set(-3);
    const first = await recorded(start, 'first entry');
    await track.gain.real.set(-9);
    await recorded(first, 'second entry');
    expect(session.undoHistory.items.slice(-2).map((e) => e.name.value)).toEqual(['Volume Change', 'Volume Change']);
    const before = session.undoHistory.items.slice(-2).map((e) => e.id);
    expect(session.undoHistory.items[0]!.isOrigin).toBe(true);
    expect(session.undoHistory.items.at(-1)!.state.value).toBe('current');

    await session.undoTo(start!);
    expect(track.gain.real.value).toBe(-6);
    expect(session.undoHistory.items.slice(-2).map((e) => e.state.value)).toEqual(['redo', 'redo']);
    await session.undoTo(before[1]!);
    expect(track.gain.real.value).toBe(-9);
    expect(session.undoHistory.items.slice(-2).map((e) => e.id)).toEqual(before); // redo kept the uids

    // A new action after an undo drops what was left to redo.
    await session.undo();
    await track.gain.real.set(-12);
    await Luna.settle(() => !session.undoHistory.byId(before[1]!), 'redo entry removed');
    await expect(luna.raw.set(`${session.path}/undo_uid`, before[0]!)).rejects.toMatchObject({ code: 'uasrv.invalid_property' });
  }, 30_000);
});
