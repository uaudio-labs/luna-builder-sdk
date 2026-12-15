/**
 * MockEngine clip uids are unique in a session, as LUNA's are, so verbs that address a clip
 * by uid alone (`trim_clip`, `add_midi`, `delete_clip`) reach that clip and no other, and a
 * delete never lets the next insert take a live clip's uid.
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const W = Luna.WHOLE_NOTE;
const S = W / 16;

async function twoTracks() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { name: 'Demo', tracks: ['A', 'B'], packageUid: 'pkg' });
  engine.addSource('pkg', 'src1', { lengthNs: 60e9 });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  const [a, b] = session.tracks.items as [Luna.Track, Luna.Track];
  const clipsOn = (t: Luna.Track) => engine.children(`/sessions/abc/playlists/${String(t.playlistUid.value)}/clips`);
  const audio = (t: Luna.Track, bar: number) => session.insertClip({ trackUid: t.id, sourceUid: 'src1', sourceStartNs: 0, sourceStopNs: 1e9, startTick: bar * W, stopTick: (bar + 1) * W });
  return { engine, luna, session, a, b, clipsOn, audio };
}

describe('MockEngine clip uids', () => {
  it('gives MIDI clips on two tracks different uids, so a trim moves the clip it names', async () => {
    const { session, a, b, engine } = await twoTracks();
    const { clip: onA } = await session.playlistFor(a)!.createNotes([{ pitch: 60, startTick: 0, stopTick: W / 4 }]);
    const { clip: onB } = await session.playlistFor(b)!.createNotes([{ pitch: 60, startTick: W / 4, stopTick: W / 2 }]);
    expect(onA.id).not.toBe(onB.id);
    const before = engine.value(onA.path, 'stop');
    await onB.trim(0, 2 * W);
    expect(onB.stop.value).toBe(2 * W);
    expect(engine.value(onA.path, 'stop')).toBe(before);
  });

  it('gives audio clips on two tracks different uids and deletes only the one named', async () => {
    const { a, b, clipsOn, audio } = await twoTracks();
    const onA = await audio(a, 0);
    await audio(b, 0);
    expect(clipsOn(a)).not.toEqual(clipsOn(b));
    await onA.delete();
    expect(clipsOn(a)).toEqual([]);
    expect(clipsOn(b)).toHaveLength(1);
  });

  it('never reuses a live uid after a delete', async () => {
    const { session, a, clipsOn, audio } = await twoTracks();
    const clips = [await audio(a, 0), await audio(a, 1), await audio(a, 2)];
    await clips[1]!.delete();
    const fourth = await audio(a, 3);
    expect(fourth.id).not.toBe(clips[2]!.id);
    expect(clipsOn(a)).toHaveLength(3);
    expect(session.playlistFor(a)!.clips.items.map((c) => c.start.value).sort((x, y) => x! - y!)).toEqual([0, 2 * W, 3 * W]);
  });

  it('gives recorded takes on two tracks different uids', async () => {
    const { engine, a, b } = await twoTracks();
    expect(engine.finishTake('abc', a.id)).not.toBe(engine.finishTake('abc', b.id));
  });

  it('reads notes from createNotes and addNote clip-relative on a clip away from tick 0', async () => {
    const { engine, luna, session, a } = await twoTracks();
    const { clip } = await session.playlistFor(a)!.createNotes([{ pitch: 60, startTick: 16 * W, stopTick: 16 * W + S }]);
    await clip.trim(16 * W, 17 * W);
    await clip.addNote(62, 8 * S, S);
    await clip.midi.ready();
    await engine.settled();
    await luna.settled();
    const notes = clip.midi.notes.items.map((n) => [n.pitch, n.startTick / S]).sort((x, y) => x[1]! - y[1]!);
    expect(notes).toEqual([
      [60, 0],
      [62, 8],
    ]);
  });
});
