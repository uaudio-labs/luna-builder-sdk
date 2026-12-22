import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

// newTrack and insertClip resolve to what they made, by the uid LUNA answers (fact 135).

async function connected(tracks: string[] = ['Vocal'], options: Luna.MockEngineOptions = {}) {
  const engine = new Luna.MockEngine(options);
  engine.addSession('abc', { tracks, name: 'Demo', packageUid: 'pkg_abc' });
  engine.addSource('pkg_abc', 'src1', { name: 'take.wav', stemFormat: 'stereo', lengthNs: 2_000_000_000 });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  return { engine, luna, session };
}

const posts = (engine: Luna.MockEngine, command: string) => engine.requests.filter((r) => r.verb === 'post' && r.path.endsWith(`/${command}`));

describe('Session.newTrack', () => {
  it('resolves to the new track, listed and loaded', async () => {
    const { session } = await connected();
    const tracks = await session.newTrack({ name: 'Bass', stemFormat: 'mono' });
    expect(tracks).toHaveLength(1);
    const [bass] = tracks;
    expect(bass).toBeInstanceOf(Luna.Track);
    expect(session.tracks.byId(bass!.id)).toBe(bass);
    expect(bass!.name.value).toBe('Bass');
    expect(bass!.stemFormat.value).toBe('mono');
  });

  it('resolves to every track `count` makes, in order', async () => {
    const { session } = await connected();
    const tracks = await session.newTrack({ name: 'Pad', count: 3 });
    expect(tracks.map((t) => t.name.value)).toEqual(['Pad', 'Pad', 'Pad']);
    expect(new Set(tracks.map((t) => t.id)).size).toBe(3);
    for (const t of tracks) expect(session.tracks.byId(t.id)).toBe(t);
  });

  it('rejects with invalid_response when LUNA answers no uid', async () => {
    const { engine, session } = await connected();
    engine.overrideCommand('/sessions/abc/new_track', () => null);
    await expect(session.newTrack({ name: 'X' })).rejects.toMatchObject({ code: 'invalid_response' });
  });
});

// `uid` on newTrack becomes `track_uid` on new_track, first track only (fact 283).
describe('Session.newTrack with a uid', () => {
  const UID = '6f1c2a9e0b7d4e3f8a5c1d2e3f4a5b6c';
  const BUS = '7a2b3c4d5e6f40718293a4b5c6d7e8f9';

  it('makes the track under the uid, and the returned track has it as its id', async () => {
    const { engine, session } = await connected();
    const [track] = await session.newTrack({ name: 'Backing', stemFormat: 'stereo', uid: UID });
    expect(track!.id).toBe(UID);
    expect(session.tracks.byId(UID)).toBe(track);
    expect(track!.name.value).toBe('Backing');
    expect(posts(engine, 'new_track').at(-1)?.data).toMatchObject({ track_uid: UID });
  });

  it('sends a dashed or uppercase uuid in the form LUNA keeps it, and lists the track under that', async () => {
    const { engine, session } = await connected();
    const [track] = await session.newTrack({ uid: '6F1C2A9E-0B7D-4E3F-8A5C-1D2E3F4A5B6C' });
    expect(track!.id).toBe(UID);
    expect(posts(engine, 'new_track').at(-1)?.data).toMatchObject({ track_uid: UID });
  });

  it('refuses count above 1 with a uid, sending nothing', async () => {
    const { engine, session } = await connected();
    await expect(session.newTrack({ uid: UID, count: 2 })).rejects.toMatchObject({ code: 'out_of_range' });
    expect(posts(engine, 'new_track')).toHaveLength(0);
  });

  it('refuses a uid that is not a uuid, sending nothing', async () => {
    const { engine, session } = await connected();
    for (const uid of ['backing-track', `{${UID}}`, UID.slice(1), '', '00000000-0000-0000-0000-000000000000']) {
      await expect(session.newTrack({ uid })).rejects.toMatchObject({ code: 'out_of_range' });
    }
    expect(posts(engine, 'new_track')).toHaveLength(0);
  });

  it('refuses a uid a track or bus already has, in any form, sending nothing', async () => {
    const { engine, luna, session } = await connected();
    await session.newTrack({ name: 'First', uid: UID });
    engine.addBus('abc', BUS, { name: 'Reverb', busType: 'aux', stemFormat: 'stereo' });
    await engine.settled();
    await luna.settled();
    const sent = posts(engine, 'new_track').length;
    await expect(session.newTrack({ uid: UID.toUpperCase() })).rejects.toMatchObject({ code: 'uid_in_use' });
    await expect(session.newTrack({ uid: BUS })).rejects.toMatchObject({ code: 'uid_in_use' });
    expect(posts(engine, 'new_track')).toHaveLength(sent);
    expect(session.tracks.items.filter((t) => t.id === UID)).toHaveLength(1);
    expect(session.tracks.byId(BUS)).toBeUndefined();
  });

  it('refuses a bus uid on a session nothing has loaded yet, sending nothing', async () => {
    const engine = new Luna.MockEngine();
    engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo', packageUid: 'pkg_abc' });
    engine.addBus('abc', BUS, { name: 'Reverb', busType: 'aux', stemFormat: 'stereo' });
    await engine.settled();
    const luna = await Luna.connect({ port_: engine.port() });
    await luna.sessions.ready();
    const session = luna.sessions.current()!;
    await expect(session.newTrack({ uid: BUS })).rejects.toMatchObject({ code: 'uid_in_use' });
    expect(posts(engine, 'new_track')).toHaveLength(0);
  });

  it('answers a raw new_track as LUNA does: a track uid in use is refused, a bus uid is taken', async () => {
    const { engine, luna, session } = await connected();
    await session.newTrack({ name: 'First', uid: UID });
    const before = session.tracks.items.length;
    await expect(luna.raw.post('/sessions/abc/new_track', { uid: 'abc', track_uid: UID.toUpperCase() })).rejects.toMatchObject({ code: 'device.database_error' });
    await engine.settled();
    expect(session.tracks.items).toHaveLength(before);
    expect(session.tracks.byId(UID)!.name.value).toBe('First');
    engine.addBus('abc', BUS, { name: 'Reverb', busType: 'aux', stemFormat: 'stereo' });
    await expect(luna.raw.post('/sessions/abc/new_track', { uid: 'abc', track_uid: BUS })).resolves.toEqual({ uid: BUS });
    await engine.settled();
    await luna.settled();
    await session.tracks.membersReady();
    expect(session.tracks.byId(BUS)).toBeDefined();
    expect(session.buses.byId(BUS)!.name.value).toBe('Reverb');
  });

  it('treats the nil uuid in a raw new_track as no uid, as LUNA does', async () => {
    const { luna } = await connected();
    const reply = (await luna.raw.post('/sessions/abc/new_track', { uid: 'abc', track_uid: '00000000000000000000000000000000' })) as { uid: string };
    expect(reply.uid).not.toMatch(/^0+$/);
  });

  it('gives only the first of a raw count the uid', async () => {
    const { luna } = await connected();
    const reply = (await luna.raw.post('/sessions/abc/new_track', { uid: 'abc', track_uid: UID, count: 3 })) as { uid: string }[];
    expect(reply.map((r) => r.uid === UID)).toEqual([true, false, false]);
  });

  it('rejects invalid_response, naming both uids, when LUNA makes the track under another uid', async () => {
    const { engine, session } = await connected();
    const other = '0123456789abcdef0123456789abcdef';
    engine.overrideCommand('/sessions/abc/new_track', () => ({ uid: other }));
    const err = await session.newTrack({ name: 'Elsewhere', uid: UID }).catch((e: Luna.Error) => e);
    expect(err).toMatchObject({ code: 'invalid_response' });
    expect(String((err as Error).message)).toContain(UID);
    expect(String((err as Error).message)).toContain(other);
  });

  it('inside a batch transaction, hands back a track with the uid, and refuses the uid a second time before LUNA can undo the batch', async () => {
    const { engine, luna, session } = await connected();
    let track: Luna.Track | undefined;
    await session.transaction('Add backing', async () => {
      [track] = await session.newTrack({ name: 'Backing', uid: UID });
      expect(track!.id).toBe(UID);
      await expect(session.newTrack({ name: 'Again', uid: UID })).rejects.toMatchObject({ code: 'uid_in_use' });
    });
    expect(posts(engine, 'new_track')).toHaveLength(1);
    expect(engine.transactions).toEqual(['begin', 'commit']);
    await engine.settled();
    await luna.settled();
    await session.tracks.membersReady();
    expect(session.tracks.byId(UID)).toBe(track);
    expect(track!.name.value).toBe('Backing');
  });

  it('forgets the uids of a batch that was aborted', async () => {
    const { engine, luna, session } = await connected();
    await session.transaction('Add backing', async () => {
      await session.newTrack({ uid: UID });
      throw new Error('changed my mind');
    }).catch(() => undefined);
    // The mock does not roll the aborted batch back, so drop its track the way LUNA would have.
    await engine.settled();
    await luna.settled();
    await session.tracks.byId(UID)!.delete();
    await engine.settled();
    await luna.settled();
    expect(session.tracks.byId(UID)).toBeUndefined();
    const [track] = await session.newTrack({ uid: UID });
    expect(track!.id).toBe(UID);
  });

  it('refuses the second of two calls with one uid made at once, sending one new_track', async () => {
    const { engine, session } = await connected();
    const results = await Promise.allSettled([session.newTrack({ uid: UID }), session.newTrack({ uid: UID })]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect((results[1] as PromiseRejectedResult).reason).toMatchObject({ code: 'uid_in_use' });
    expect(posts(engine, 'new_track')).toHaveLength(1);
  });

  it('inside a batch, refuses the second of two calls with one uid made at once, and the batch commits', async () => {
    const { engine, session } = await connected();
    const results = await session.transaction('Add backing', () => Promise.allSettled([session.newTrack({ uid: UID }), session.newTrack({ uid: UID })]));
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect((results[1] as PromiseRejectedResult).reason).toMatchObject({ code: 'uid_in_use' });
    expect(posts(engine, 'new_track')).toHaveLength(1);
    expect(engine.transactions).toEqual(['begin', 'commit']);
  });

  it('frees the uid of a call LUNA refused, so the next call can use it', async () => {
    const { engine, session } = await connected();
    engine.fail('/sessions/abc/new_track', 'device.database_error');
    await expect(session.newTrack({ uid: UID })).rejects.toMatchObject({ code: 'device.database_error' });
    const [track] = await session.newTrack({ uid: UID });
    expect(track!.id).toBe(UID);
  });

  it('refuses a uid a batch made, right after the commit, before LUNA has listed the track', async () => {
    const { engine, session } = await connected([], { holdBatchPushes: true });
    await session.transaction('Add backing', async () => {
      await session.newTrack({ uid: UID });
    });
    await expect(session.newTrack({ uid: UID })).rejects.toMatchObject({ code: 'uid_in_use' });
    expect(posts(engine, 'new_track')).toHaveLength(1);
  });

  it('refuses the uid of a bus made while the connection was down, right after it comes back', async () => {
    const engine = new Luna.MockEngine();
    engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo', packageUid: 'pkg_abc' });
    await engine.settled();
    const port = engine.port();
    const luna = await Luna.connect({ port_: port });
    const session = await luna.session();
    await session.ready();
    await port.reconnect(() => engine.addBus('abc', BUS, { name: 'Reverb', busType: 'aux', stemFormat: 'stereo' }));
    await expect(session.newTrack({ uid: BUS })).rejects.toMatchObject({ code: 'uid_in_use' });
    expect(posts(engine, 'new_track')).toHaveLength(0);
  });

  it('inside a batch, refuses the uid LUNA gave a track made earlier in it', async () => {
    const { engine, session } = await connected([], { holdBatchPushes: true });
    const made = '0123456789abcdef0123456789abcdef';
    engine.overrideCommand('/sessions/abc/new_track', () => ({ uid: made }));
    await session.transaction('Two tracks', async () => {
      const [first] = await session.newTrack();
      expect(first!.id).toBe(made);
      await expect(session.newTrack({ uid: made })).rejects.toMatchObject({ code: 'uid_in_use' });
    });
    expect(posts(engine, 'new_track')).toHaveLength(1);
  });

  it('disposes the tracks an aborted batch handed back, so a track made again under the uid is a new object', async () => {
    const { engine, luna, session } = await connected([], { holdBatchPushes: true });
    let aborted: Luna.Track | undefined;
    await session.transaction('Add backing', async () => {
      [aborted] = await session.newTrack({ uid: UID });
      throw new Error('changed my mind');
    }).catch(() => undefined);
    expect(aborted!.disposed).toBe(true);
    await expect(aborted!.delete()).rejects.toMatchObject({ code: 'disposed' });
    // The mock does not roll the aborted batch back, so drop its track the way LUNA would have.
    await engine.settled();
    await luna.settled();
    await session.tracks.byId(UID)?.delete();
    await engine.settled();
    await luna.settled();
    const [again] = await session.newTrack({ uid: UID });
    expect(again).not.toBe(aborted);
    expect(again!.disposed).toBe(false);
  });

  it('disposes the tracks a batch handed back when abortTransaction() ends it', async () => {
    const { session } = await connected([], { holdBatchPushes: true });
    let handle: Luna.Track | undefined;
    await session.transaction('Add backing', async () => {
      [handle] = await session.newTrack({ uid: UID });
      await session.abortTransaction();
    });
    expect(handle!.disposed).toBe(true);
  });

  it('makes a deleted uid again with a playlist of its own, not the deleted track’s', async () => {
    const { engine, luna, session } = await connected();
    const [mono] = await session.newTrack({ uid: UID, stemFormat: 'mono' });
    const playlistUid = mono!.playlistUid.value!;
    await mono!.delete();
    await engine.settled();
    await luna.settled();
    expect(engine.has(`/sessions/abc/playlists/${playlistUid}`)).toBe(false);
    const [stereo] = await session.newTrack({ uid: UID, stemFormat: 'stereo' });
    await engine.settled();
    await luna.settled();
    expect(session.playlists.byId(stereo!.playlistUid.value!)!.stemFormat.value).toBe('stereo');
  });

  it('sends the options as they were when newTrack was called', async () => {
    const { engine, session } = await connected();
    const options: Luna.NewTrackOptions = { uid: UID, count: 1 };
    const made = session.newTrack(options);
    options.count = 3;
    options.name = 'Changed';
    expect(await made).toHaveLength(1);
    expect(posts(engine, 'new_track').at(-1)?.data).toMatchObject({ count: 1, name: 'Untitled', track_uid: UID });
  });

  it('refuses on a closed session without subscribing to it again', async () => {
    const { engine, luna, session } = await connected();
    await session.close();
    await engine.settled();
    await luna.settled();
    expect(session.disposed).toBe(true);
    const sent = engine.requests.length;
    await expect(session.newTrack({ uid: UID })).rejects.toMatchObject({ code: 'disposed' });
    expect(engine.requests.slice(sent)).toEqual([]);
  });

  it('finds the track again on a session nothing has loaded, as the newTrack example does', async () => {
    const engine = new Luna.MockEngine();
    engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo', packageUid: 'pkg_abc' });
    engine.addTrack('abc', UID, { name: 'Backing', stemFormat: 'stereo' });
    await engine.settled();
    const luna = await Luna.connect({ port_: engine.port() });
    await luna.sessions.ready();
    const session = luna.sessions.current()!;
    // Nothing is loaded yet, which is why the example awaits ready() before byId().
    expect(session.tracks.byId(UID)).toBeUndefined();
    // The example, as docs/api shows it.
    await session.ready();
    const backing = session.tracks.byId(UID) ?? (await session.newTrack({ name: 'Backing', stemFormat: 'stereo', uid: UID }))[0];
    expect(backing!.name.value).toBe('Backing');
    expect(posts(engine, 'new_track')).toHaveLength(0);
  });
});

describe('Session.insertClip', () => {
  it('resolves to the new clip, listed and loaded', async () => {
    const { session } = await connected();
    const lane = session.playlistFor(session.tracks.byId('Vocal')!)!;
    const clip = await session.insertClip({ trackUid: 'Vocal', sourceUid: 'src1', startTick: 0, stopTick: Luna.WHOLE_NOTE, sourceStopNs: 2_000_000_000, name: 'Take' });
    expect(clip).toBeInstanceOf(Luna.Clip);
    expect(lane.clips.byId(clip.id)).toBe(clip);
    expect(clip.name.value).toBe('Take');
    expect(clip.stop.value).toBe(Luna.WHOLE_NOTE);
  });

  it('passes layer, lengthFollows and algType through verbatim', async () => {
    const { engine, session } = await connected();
    const clip = await session.insertClip({ trackUid: 'Vocal', sourceUid: 'src1', sourceStartNs: 0, sourceStopNs: 1e9, startTick: 0, stopTick: Luna.WHOLE_NOTE, layer: 3, lengthFollows: 'time', algType: 'varispeed' });
    expect(posts(engine, 'insert_clip').at(-1)?.data).toMatchObject({ layer: 3, length_follows: 'time', alg_type: 'varispeed' });
    expect(clip.layer.value).toBe(3);
  });

  it('puts a clip above the ones it overlaps when no layer is given', async () => {
    const { session } = await connected();
    const first = await session.insertClip({ trackUid: 'Vocal', sourceUid: 'src1', sourceStartNs: 0, sourceStopNs: 1e9, startTick: 0, stopTick: Luna.WHOLE_NOTE });
    const second = await session.insertClip({ trackUid: 'Vocal', sourceUid: 'src1', sourceStartNs: 0, sourceStopNs: 1e9, startTick: Luna.WHOLE_NOTE / 2, stopTick: 2 * Luna.WHOLE_NOTE });
    expect(second.layer.value).toBe((first.layer.value ?? 0) + 1);
  });

  it('copies a clip with copyOf, taking its source, offsets and name unless given', async () => {
    const { engine, session } = await connected();
    const slice = await session.insertClip({ trackUid: 'Vocal', sourceUid: 'src1', startTick: 0, stopTick: Luna.WHOLE_NOTE, sourceStartNs: 250_000_000, sourceStopNs: 1_250_000_000, name: 'Slice' });
    await slice.gain.set(-6);
    await engine.settled();
    const again = await session.insertClip({ trackUid: 'Vocal', copyOf: slice, startTick: 4 * Luna.WHOLE_NOTE, stopTick: 5 * Luna.WHOLE_NOTE });
    expect(posts(engine, 'insert_clip').at(-1)?.data).toMatchObject({ clip_uid: slice.id, source_uid: 'src1', source_start: 250_000_000, source_stop: 1_250_000_000, name: 'Slice' });
    expect(again.id).not.toBe(slice.id);
    expect(again.start.value).toBe(4 * Luna.WHOLE_NOTE);
    expect(again.name.value).toBe('Slice');
    expect(again.gain.value).toBe(-6);
    expect(again.sourceStart.value).toBe(250_000_000);

    const renamed = await session.insertClip({ trackUid: 'Vocal', copyOf: slice, startTick: 8 * Luna.WHOLE_NOTE, stopTick: 9 * Luna.WHOLE_NOTE, name: 'Fill' });
    expect(renamed.name.value).toBe('Fill');
  });

  it('refuses an audio or video clip without a source span, sending nothing (fact 264)', async () => {
    const { engine, session } = await connected();
    const before = posts(engine, 'insert_clip').length;
    const base = { trackUid: 'Vocal', sourceUid: 'src1', startTick: 0, stopTick: Luna.WHOLE_NOTE };
    await expect(session.insertClip(base)).rejects.toMatchObject({ code: 'out_of_range', message: expect.stringContaining('sourceStopNs: source.length.value') });
    await expect(session.insertClip({ ...base, clipType: 'video' })).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(session.insertClip({ ...base, sourceStartNs: 0 })).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(session.insertClip({ ...base, sourceStartNs: 1e9, sourceStopNs: 1e9 })).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(session.insertClip({ ...base, sourceStartNs: -1, sourceStopNs: 1e9 })).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(session.insertClip({ ...base, sourceStopNs: Number.NaN })).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(session.transaction('Add', () => session.insertClip(base))).rejects.toMatchObject({ code: 'out_of_range' });
    expect(posts(engine, 'insert_clip').length).toBe(before);
  });

  it('sends a start of 0 when only sourceStopNs is given', async () => {
    const { engine, session } = await connected();
    const clip = await session.insertClip({ trackUid: 'Vocal', sourceUid: 'src1', startTick: 0, stopTick: Luna.WHOLE_NOTE, sourceStopNs: 1e9 });
    expect(posts(engine, 'insert_clip').at(-1)?.data).toMatchObject({ source_start: 0, source_stop: 1e9 });
    expect(clip.sourceStop.value).toBe(1e9);
  });

  it('leaves the span to LUNA for a MIDI clip', async () => {
    const { engine, session } = await connected();
    await session.insertClip({ trackUid: 'Vocal', sourceUid: 'src1', startTick: 0, stopTick: Luna.WHOLE_NOTE, clipType: 'midi' });
    const sent = posts(engine, 'insert_clip').at(-1)?.data as Record<string, unknown>;
    expect(sent).not.toHaveProperty('source_start');
    expect(sent).not.toHaveProperty('source_stop');
  });

  it('refuses a copy whose span is not known, as inside the batch that made it', async () => {
    const { session } = await connected();
    await expect(
      session.transaction('Add', async () => {
        const made = await session.insertClip({ trackUid: 'Vocal', sourceUid: 'src1', startTick: 0, stopTick: Luna.WHOLE_NOTE, sourceStopNs: 1e9 });
        await session.insertClip({ trackUid: 'Vocal', copyOf: made, sourceUid: 'src1', startTick: 4 * Luna.WHOLE_NOTE, stopTick: 5 * Luna.WHOLE_NOTE });
      }),
    ).rejects.toMatchObject({ code: 'out_of_range' });
  });

  it('still refuses a clip with no source (fact 112)', async () => {
    const { session } = await connected();
    await expect(session.insertClip({ trackUid: 'Vocal', startTick: 0, stopTick: Luna.WHOLE_NOTE })).rejects.toMatchObject({ code: 'uasrv.invalid_property' });
  });
});

describe('creation inside a batch transaction', () => {
  it('hands back the track and clip without waiting, the same objects the session lists after the commit', async () => {
    const { engine, luna, session } = await connected();
    let track: Luna.Track | undefined;
    let clip: Luna.Clip | undefined;
    await session.transaction('Add loop', async () => {
      const before = engine.requests.length;
      [track] = await session.newTrack({ name: 'Loop', stemFormat: 'stereo' });
      clip = await session.insertClip({ trackUid: track!.id, sourceUid: 'src1', sourceStartNs: 0, sourceStopNs: 1e9, startTick: 0, stopTick: Luna.WHOLE_NOTE, name: 'Loop' });
      // No settle on the edits showing: LUNA holds the pushes until the commit (fact 74).
      // The new track's playlist comes from get_clip_info, which reads the session database.
      const sent = engine.requests.slice(before).filter((r) => r.verb === 'post').map((r) => `${r.verb} ${r.path.split('/').at(-1)}`);
      expect(sent).toEqual(['post new_track', 'post insert_clip', 'post get_clip_info']);
      expect(track!.id).toBeTruthy();
      expect(clip!.id).toBeTruthy();
    });
    expect(engine.transactions).toEqual(['begin', 'commit']);
    await engine.settled();
    await luna.settled();
    await session.tracks.membersReady();
    expect(session.tracks.byId(track!.id)).toBe(track);
    expect(track!.name.value).toBe('Loop');
    const lane = session.playlistFor(track!)!;
    await lane.clips.load();
    await lane.clips.membersReady();
    expect(lane.clips.byId(clip!.id)).toBe(clip);
    expect(clip!.name.value).toBe('Loop');
  });

  it('get_clip_info inside a batch answers the playlist without compiled_clips (fact 258)', async () => {
    const { luna, session } = await connected();
    let clipId = '';
    let inBatch: Record<string, unknown> | null = null;
    await session.transaction('Add loop', async () => {
      const [track] = await session.newTrack({ name: 'Loop' });
      clipId = (await session.insertClip({ trackUid: track!.id, sourceUid: 'src1', sourceStartNs: 0, sourceStopNs: 1e9, startTick: 0, stopTick: Luna.WHOLE_NOTE })).id;
      inBatch = (await luna.raw.post('/sessions/abc/get_clip_info', { session_uid: 'abc', clip_uid: clipId })) as Record<string, unknown>;
    });
    expect(inBatch!['playlist_uid']).toBeTruthy();
    expect(inBatch).not.toHaveProperty('compiled_clips');
    const after = (await luna.raw.post('/sessions/abc/get_clip_info', { session_uid: 'abc', clip_uid: clipId })) as Record<string, unknown>;
    expect(after).toHaveProperty('compiled_clips');
  });
});
