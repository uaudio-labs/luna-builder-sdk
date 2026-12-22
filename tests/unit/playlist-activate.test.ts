/**
 * `Session.setActivePlaylist` (fact 290): make one of a track's existing takes active by its
 * playlist uid, without making a take or changing another track, and the mock's
 * `set_playlists` and `new_playlists` as LUNA answers them.
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

async function connected(options: Luna.MockEngineOptions = { holdBatchPushes: true }) {
  const engine = new Luna.MockEngine(options);
  engine.addSession('abc', { tracks: ['Vocal', 'Bass'], name: 'Demo' });
  // Vocal plays pl_Vocal_2 and also has pl_Vocal_1; Bass plays pl_Bass_2 and also has pl_Bass_1.
  engine.addPlaylist('abc', 'Vocal', 2);
  engine.addPlaylist('abc', 'Bass', 2);
  engine.setValue('/sessions/abc/tracks/Vocal', 'playlist_uid', 'pl_Vocal_2');
  engine.setValue('/sessions/abc/tracks/Bass', 'playlist_uid', 'pl_Bass_2');
  await engine.settled();
  const port = engine.port();
  const luna = await Luna.connect({ port_: port });
  const session = await luna.session();
  await session.ready();
  await session.playlists.load();
  await session.playlists.membersReady();
  const vocal = session.tracks.byId('Vocal')!;
  const bass = session.tracks.byId('Bass')!;
  return { engine, port, luna, session, vocal, bass };
}

/** A session with no tracks, for tracks made through `newTrack` under a uid. */
async function empty() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { tracks: [], name: 'Demo' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  return { engine, luna, session };
}

const code = (p: Promise<unknown>) => p.then(() => 'resolved', (e: { code?: string }) => e.code);
const posts = (engine: Luna.MockEngine) => engine.requests.filter((r) => r.verb === 'post' && r.path.endsWith('/set_playlists'));
const trackOf = (engine: Luna.MockEngine, pl: string) => engine.value(`/sessions/abc/playlists/${pl}`, 'track_uid');
const playing = (engine: Luna.MockEngine, track = 'Vocal') => engine.value(`/sessions/abc/tracks/${track}`, 'playlist_uid');
/** A well-formed uuid that names no take. */
const UNKNOWN_UUID = '6f1c2a9e0b7d4e1f9a3c5b7d9e1f3a5c';
/** A track uid for `newTrack`, which takes only uuids. */
const TRACK_UID = '0123456789abcdef0123456789abcdef';
/** The versions of a track's takes, in the order they were made. */
const versions = (engine: Luna.MockEngine, track = 'Vocal') => engine.playlistsOf('abc', track).map((p) => engine.value(`/sessions/abc/playlists/${p}`, 'version'));
const newPlaylists = (luna: Luna.Client, body: Record<string, unknown>) => luna.raw.post('/sessions/abc/new_playlists', { session_uid: 'abc', context_type: 'main', ...body });

describe('Session.setActivePlaylist (fact 290)', () => {
  it('makes the take active and resolves once track.playlistUid shows it', async () => {
    const { engine, session, vocal } = await connected();
    const before = session.playlists.items.length;
    await session.setActivePlaylist(vocal, 'pl_Vocal_1');
    expect(vocal.playlistUid.value).toBe('pl_Vocal_1');
    expect(playing(engine)).toBe('pl_Vocal_1');
    await engine.settled();
    expect(session.playlists.items.length).toBe(before);
  });

  it('sends one track as a string and the uid, with no version and no context_type', async () => {
    const { engine, session } = await connected();
    await session.setActivePlaylist('Vocal', session.playlists.byId('pl_Vocal_1')!);
    expect(posts(engine).map((r) => r.data)).toEqual([{ session_uid: 'abc', track_uid: 'Vocal', playlist_uid: 'pl_Vocal_1' }]);
  });

  it('leaves the other track alone', async () => {
    const { engine, session, vocal, bass } = await connected();
    await session.setActivePlaylist(vocal, 'pl_Vocal_1');
    await engine.settled();
    expect(bass.playlistUid.value).toBe('pl_Bass_2');
    expect(trackOf(engine, 'pl_Bass_1')).toBe('Bass');
  });

  it('is one undo step, and an already active take posts nothing and adds no entry', async () => {
    const { engine, session, vocal } = await connected();
    await session.undoHistory.load();
    const entries = () => session.undoHistory.items.length;
    const start = entries();
    await session.setActivePlaylist(vocal, 'pl_Vocal_1');
    await engine.settled();
    await session.undoHistory.reload();
    expect(entries()).toBe(start + 1);
    expect(session.undoHistory.items.at(-1)!.name.value).toBe('Set Playlist');
    await session.setActivePlaylist(vocal, 'pl_Vocal_1');
    await engine.settled();
    await session.undoHistory.reload();
    expect(posts(engine)).toHaveLength(1);
    expect(entries()).toBe(start + 1);
    await session.undo();
    await engine.settled();
    expect(vocal.playlistUid.value).toBe('pl_Vocal_2');
  });

  it('switches back right after newPlaylists, before the new take is pushed', async () => {
    const { engine, session, vocal } = await connected({});
    await session.setActivePlaylist(vocal, 'pl_Vocal_1');
    await session.newPlaylists(['Vocal']); // LUNA makes the new take active; the push may not be in
    await session.setActivePlaylist(vocal, 'pl_Vocal_1');
    expect(posts(engine)).toHaveLength(2);
    expect(playing(engine)).toBe('pl_Vocal_1');
    expect(vocal.playlistUid.value).toBe('pl_Vocal_1');
  });

  it('refuses an unknown take with uasrv.invalid_property, posting nothing', async () => {
    const { engine, session, vocal } = await connected();
    expect(await code(session.setActivePlaylist(vocal, UNKNOWN_UUID))).toBe('uasrv.invalid_property');
    expect(await code(session.setActivePlaylist(vocal, 'pl_nothing'))).toBe('uasrv.invalid_property');
    expect(posts(engine)).toHaveLength(0);
    expect(vocal.playlistUid.value).toBe('pl_Vocal_2');
  });

  it("refuses another track's take, played or not, and does not move it", async () => {
    const { engine, session, vocal, bass } = await connected();
    expect(await code(session.setActivePlaylist(vocal, 'pl_Bass_1'))).toBe('uasrv.invalid_property');
    expect(await code(session.setActivePlaylist(vocal, 'pl_Bass_2'))).toBe('uasrv.invalid_property');
    expect(posts(engine)).toHaveLength(0);
    await engine.settled();
    expect(vocal.playlistUid.value).toBe('pl_Vocal_2');
    expect(bass.playlistUid.value).toBe('pl_Bass_2');
    expect(trackOf(engine, 'pl_Bass_1')).toBe('Bass');
  });

  it("rejects with LUNA's code when the take's stem format differs from the track's", async () => {
    const { engine, session, vocal } = await connected();
    const odd = engine.addPlaylist('abc', 'Vocal', 3, { stemFormat: 'stereo' });
    await session.playlists.reload();
    await session.playlists.membersReady();
    expect(await code(session.setActivePlaylist(vocal, odd))).toBe('uasrv.invalid_property');
    expect(posts(engine)).toHaveLength(1);
    expect(vocal.playlistUid.value).toBe('pl_Vocal_2');
  });

  it("rejects with LUNA's code on a frozen track", async () => {
    const { engine, session, vocal } = await connected();
    engine.setValue('/sessions/abc/tracks/Vocal', 'frozen', true);
    await engine.settled();
    expect(await code(session.setActivePlaylist(vocal, 'pl_Vocal_1'))).toBe('uasrv.invalid_property');
    expect(playing(engine)).toBe('pl_Vocal_2');
  });

  it('inside a batch always posts, even when the track read as playing it before the batch', async () => {
    const { engine, session, vocal } = await connected();
    await session.setActivePlaylist(vocal, 'pl_Vocal_1');
    await session.transaction('Take', async () => {
      await session.newPlaylists(['Vocal']); // LUNA makes the new take active
      expect(vocal.playlistUid.value).toBe('pl_Vocal_1'); // held back until the commit
      await session.setActivePlaylist(vocal, 'pl_Vocal_1');
    });
    await engine.settled();
    expect(posts(engine)).toHaveLength(2);
    expect(playing(engine)).toBe('pl_Vocal_1');
    expect(vocal.playlistUid.value).toBe('pl_Vocal_1');
  });

  it('refuses a take made in the same batch, which is not listed before the commit', async () => {
    const { engine, session, vocal } = await connected();
    let refused: string | undefined;
    await session.transaction('Take', async () => {
      await session.newPlaylists(['Vocal']);
      refused = await code(session.setActivePlaylist(vocal, 'pl_Vocal_3'));
    });
    expect(refused).toBe('uasrv.invalid_property');
    expect(posts(engine)).toHaveLength(0);
  });
});

describe('Session.setActivePlaylist against other clients and stale handles (fact 290)', () => {
  it('refuses a take another client moved away before its push arrives, posting nothing', async () => {
    const { engine, luna, session, vocal } = await connected();
    engine.setValue('/sessions/abc/tracks/Vocal', 'playlist_uid', 'pl_Vocal_1');
    await engine.settled();
    await luna.settled();
    // Another client moves Vocal's V2 to Bass and switches Bass back; neither push is in yet.
    const other = await Luna.connect({ port_: engine.port() });
    const moves = [
      other.raw.post('/sessions/abc/set_playlists', { session_uid: 'abc', track_uid: 'Bass', playlist_uid: 'pl_Vocal_2' }),
      other.raw.post('/sessions/abc/set_playlists', { session_uid: 'abc', track_uid: 'Bass', playlist_uid: 'pl_Bass_2' }),
    ];
    expect(await code(session.setActivePlaylist(vocal, 'pl_Vocal_2'))).toBe('uasrv.invalid_property');
    await Promise.all(moves);
    await engine.settled();
    expect(trackOf(engine, 'pl_Vocal_2')).toBe('Bass');
    expect(playing(engine)).toBe('pl_Vocal_1');
    expect(posts(engine).map((r) => (r.data as { track_uid: string }).track_uid)).toEqual(['Bass', 'Bass']);
  });

  it("keeps the track's controls current across a reconnect after it", async () => {
    const { engine, port, luna, session, vocal } = await connected();
    await session.setActivePlaylist(vocal, 'pl_Vocal_1');
    await port.reconnect(() => engine.setValue('/sessions/abc/tracks/Vocal/controls/solo', 'value', 1));
    await engine.settled();
    await luna.settled();
    expect(vocal.solo.value.value).toBe(1);
  });

  it('rejects a Track handle disposed when its track was made again, posting nothing (its stale take is the one asked)', async () => {
    const { engine, luna, session } = await empty();
    const [old] = await session.newTrack({ name: 'T', stemFormat: 'mono', uid: TRACK_UID });
    const first = old!.playlistUid.value!;
    await old!.delete();
    await engine.settled();
    await luna.settled();
    await session.newTrack({ name: 'T', stemFormat: 'mono', uid: TRACK_UID });
    await session.newPlaylists([TRACK_UID]);
    await engine.settled();
    await luna.settled();
    const now = playing(engine, TRACK_UID);
    expect(now).not.toBe(first);
    expect(await code(session.setActivePlaylist(old!, first))).toBe('disposed');
    expect(posts(engine)).toHaveLength(0);
    expect(playing(engine, TRACK_UID)).toBe(now);
  });

  it('rejects a Track handle disposed when its track was made again, posting nothing (another take asked)', async () => {
    const { engine, luna, session } = await empty();
    const [old] = await session.newTrack({ name: 'T', stemFormat: 'mono', uid: TRACK_UID });
    const first = old!.playlistUid.value!;
    await session.newPlaylists([TRACK_UID]);
    await engine.settled();
    await luna.settled();
    await old!.delete();
    await engine.settled();
    await luna.settled();
    await session.newTrack({ name: 'T', stemFormat: 'mono', uid: TRACK_UID });
    await session.newPlaylists([TRACK_UID]);
    await engine.settled();
    await luna.settled();
    const now = playing(engine, TRACK_UID);
    expect(now).not.toBe(first);
    expect(await code(session.setActivePlaylist(old!, first))).toBe('disposed');
    expect(posts(engine)).toHaveLength(0);
    expect(playing(engine, TRACK_UID)).toBe(now);
  });

  it('refuses a track uid the session does not list with uasrv.invalid_property, posting nothing', async () => {
    const { engine, session } = await connected();
    // A take whose track_uid names no listed track.
    const stray = engine.addPlaylist('abc', 'Ghost', 1);
    await session.playlists.reload();
    await session.playlists.membersReady();
    expect(await code(session.setActivePlaylist('Ghost', stray))).toBe('uasrv.invalid_property');
    expect(posts(engine)).toHaveLength(0);
  });
});

describe('Session.setPlaylist by version (fact 290)', () => {
  it('posts what it always did', async () => {
    const { engine, session } = await connected();
    await session.setPlaylist('Vocal', 1);
    expect(posts(engine).map((r) => r.data)).toEqual([{ session_uid: 'abc', track_uid: ['Vocal'], version: 1, context_type: 'main' }]);
    expect(playing(engine)).toBe('pl_Vocal_1');
  });

  it('makes a version the track does not have, as LUNA does', async () => {
    const { engine, session } = await connected();
    await session.setPlaylist('Vocal', 7);
    const made = playing(engine) as string;
    expect(engine.value(`/sessions/abc/playlists/${made}`, 'name')).toBe('V7');
    expect(engine.value(`/sessions/abc/playlists/${made}`, 'version')).toBe(7);
  });
});

describe("MockEngine set_playlists and new_playlists, LUNA's own answers (fact 290)", () => {
  it('new_playlists makes the new take active, in the track stem format', async () => {
    const engine = new Luna.MockEngine();
    engine.addSession('abc', { tracks: ['Vocal'] });
    engine.setValue('/sessions/abc/tracks/Vocal', 'stem_format', 'stereo');
    const luna = await Luna.connect({ port_: engine.port() });
    const session = await luna.session();
    await session.newPlaylists(['Vocal']);
    expect(playing(engine)).toBe('pl_Vocal_2');
    expect(engine.value('/sessions/abc/playlists/pl_Vocal_2', 'stem_format')).toBe('stereo');
  });

  it("moves another track's take it does not play, and a mono track takes an unknown uuid", async () => {
    const { engine, luna } = await connected();
    const post = (playlist_uid: string, track_uid = 'Vocal') => code(luna.raw.post('/sessions/abc/set_playlists', { session_uid: 'abc', track_uid, playlist_uid }));
    expect(await post('pl_Bass_2')).toBe('uasrv.invalid_property');
    expect(await post('not-a-uid')).toBe('uasrv.invalid_property');
    expect(await post(UNKNOWN_UUID)).toBe('resolved');
    expect(playing(engine)).toBe('pl_Vocal_2');
    engine.setValue('/sessions/abc/tracks/Bass', 'stem_format', 'stereo');
    expect(await post(UNKNOWN_UUID, 'Bass')).toBe('uasrv.invalid_property');
    engine.setValue('/sessions/abc/tracks/Bass', 'stem_format', 'mono');
    expect(await post('pl_Bass_1')).toBe('resolved');
    expect(trackOf(engine, 'pl_Bass_1')).toBe('Vocal');
    expect(playing(engine)).toBe('pl_Bass_1');
  });

  it("addTrack gives a track made again its own first take when another track holds that take's uid", async () => {
    const { engine, luna } = await connected();
    // Vocal takes Bass's first take (LUNA moves it), then Bass is deleted and made again.
    await luna.raw.post('/sessions/abc/set_playlists', { session_uid: 'abc', track_uid: 'Vocal', playlist_uid: 'pl_Bass_1' });
    await luna.raw.post('/sessions/abc/delete_tracks', { session_uid: 'abc', track_uid: ['Bass'] });
    expect(trackOf(engine, 'pl_Bass_1')).toBe('Vocal');
    engine.addTrack('abc', 'Bass');
    const take = playing(engine, 'Bass') as string;
    expect(take).not.toBe('pl_Bass_1');
    expect(trackOf(engine, take)).toBe('Bass');
    expect(trackOf(engine, 'pl_Bass_1')).toBe('Vocal');
  });

  it('set_playlists by uid takes a repeated track uid as one track', async () => {
    const { engine, luna } = await connected();
    await luna.raw.post('/sessions/abc/set_playlists', { session_uid: 'abc', track_uid: ['Vocal', 'Vocal'], playlist_uid: 'pl_Vocal_1' });
    expect(playing(engine)).toBe('pl_Vocal_1');
  });

  it('new_playlists makes one take for a repeated track uid and none on a frozen track; the mock also skips a uid that names no track', async () => {
    const { engine, luna } = await connected();
    engine.setValue('/sessions/abc/tracks/Bass', 'frozen', true);
    await newPlaylists(luna, { track_uid: ['Vocal', 'Vocal', 'Bass', 'Ghost'] });
    expect(versions(engine)).toEqual([1, 2, 3]);
    expect(versions(engine, 'Bass')).toEqual([1, 2]);
    expect(playing(engine, 'Bass')).toBe('pl_Bass_2');
    expect(engine.playlistsOf('abc', 'Ghost')).toEqual([]);
  });

  it('new_playlists numbers on from the last version made, past a deleted one', async () => {
    const { engine, luna } = await connected();
    await newPlaylists(luna, { track_uid: ['Vocal'] }); // V3
    await luna.raw.post('/sessions/abc/delete_playlists', { session_uid: 'abc', playlist_uid: ['pl_Vocal_2'] });
    await newPlaylists(luna, { track_uid: ['Vocal'] });
    expect(versions(engine)).toEqual([1, 3, 4]);
    await luna.raw.post('/sessions/abc/set_playlists', { session_uid: 'abc', track_uid: ['Vocal'], version: 3 });
    expect(playing(engine)).toBe('pl_Vocal_3');
  });

  it('new_playlists numbers on from a deleted last version unless the delete named a context', async () => {
    const { engine, luna } = await connected();
    await newPlaylists(luna, { track_uid: ['Vocal'] }); // V3
    await luna.raw.post('/sessions/abc/set_playlists', { session_uid: 'abc', track_uid: ['Vocal'], version: 1 });
    await luna.raw.post('/sessions/abc/delete_playlists', { session_uid: 'abc', playlist_uid: ['pl_Vocal_3'] });
    await newPlaylists(luna, { track_uid: ['Vocal'] });
    expect(versions(engine)).toEqual([1, 2, 4]);
    // With a context, LUNA counts the last version again from the takes left (V1, V2, then V4 deleted).
    await luna.raw.post('/sessions/abc/set_playlists', { session_uid: 'abc', track_uid: ['Vocal'], version: 1 });
    await luna.raw.post('/sessions/abc/delete_playlists', { session_uid: 'abc', playlist_uid: ['pl_Vocal_4'], context_type: 'main' });
    await newPlaylists(luna, { track_uid: ['Vocal'] });
    expect(versions(engine)).toEqual([1, 2, 3]);
  });

  it('new_playlists gives every track it makes a take on the same next version', async () => {
    const { engine, luna } = await connected();
    engine.addPlaylist('abc', 'Bass', 3);
    await newPlaylists(luna, { track_uid: ['Vocal', 'Bass'] });
    expect(versions(engine)).toEqual([1, 2, 4]);
    expect(versions(engine, 'Bass')).toEqual([1, 2, 3, 4]);
  });

  it('set_playlists by version does not move the version new_playlists makes next', async () => {
    const { engine, luna } = await connected();
    await luna.raw.post('/sessions/abc/set_playlists', { session_uid: 'abc', track_uid: ['Vocal'], version: 7 });
    await newPlaylists(luna, { track_uid: ['Vocal'] });
    expect(versions(engine)).toEqual([1, 2, 7, 3]);
  });

  it("set_playlists by version skips a take of another stem format and makes one in the track's", async () => {
    const { engine, luna } = await connected();
    const stereo = engine.addPlaylist('abc', 'Vocal', 3, { stemFormat: 'stereo' });
    await luna.raw.post('/sessions/abc/set_playlists', { session_uid: 'abc', track_uid: ['Vocal'], version: 3 });
    const now = playing(engine) as string;
    expect(now).not.toBe(stereo);
    expect(engine.value(`/sessions/abc/playlists/${now}`, 'version')).toBe(3);
    expect(engine.value(`/sessions/abc/playlists/${now}`, 'stem_format')).toBe('mono');
    expect(trackOf(engine, stereo)).toBe('Vocal');
  });

  it('set_playlists by version plays a take of another stem format on a track that takes MIDI', async () => {
    const { engine, luna } = await connected();
    engine.addTrack('abc', 'Keys', { trackType: 'instrument', stemFormat: 'stereo' });
    const mono = engine.addPlaylist('abc', 'Keys', 2, { stemFormat: 'mono' });
    await luna.raw.post('/sessions/abc/set_playlists', { session_uid: 'abc', track_uid: ['Keys'], version: 2 });
    expect(playing(engine, 'Keys')).toBe(mono);
  });

  it("new_playlists with duplicate copies the playing take's clips into the new take", async () => {
    const { engine, luna } = await connected();
    const clip = engine.finishTake('abc', 'Vocal', { startTick: 0, stopTick: Luna.WHOLE_NOTE, name: 'Lead' });
    await newPlaylists(luna, { track_uid: ['Vocal'], duplicate: true });
    const now = playing(engine) as string;
    expect(now).not.toBe('pl_Vocal_2');
    const clips = engine.children(`/sessions/abc/playlists/${now}/clips`);
    expect(clips).toHaveLength(1);
    const copy = `/sessions/abc/playlists/${now}/clips/${clips[0]}`;
    const original = `/sessions/abc/playlists/pl_Vocal_2/clips/${clip}`;
    expect(clips[0]).not.toBe(clip);
    for (const prop of ['name', 'start', 'stop', 'source_uid', 'source_start', 'source_stop']) expect(engine.value(copy, prop)).toEqual(engine.value(original, prop));
    expect(engine.value(copy, 'uid')).toBe(clips[0]);
    expect(engine.children('/sessions/abc/playlists/pl_Vocal_2/clips')).toEqual([clip]);
  });
});
