/**
 * Clip.trim and Clip.sourceRangeAt (fact 77, GitHub issue #10): the source offsets move with
 * the edges, a trim that needs audio outside the source file is refused whole, and
 * sourceRangeAt maps ticks to source time as LUNA does, past the clip's edges too.
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const B = Luna.TICKS_PER_BEAT; // 0.5 s at the mock's 120 BPM
const S = 1_000_000_000;

async function withClip() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo' });
  engine.addSource('pkg_abc', 'src1', { name: 'take.wav', lengthNs: 12 * S });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  const playlist = session.playlistFor(session.tracks.byId('Vocal')!)!;
  await playlist.clips.load();
  // Bar 3, four beats (2 s) of the file from 1 s.
  const base = 8 * B;
  const { id } = await session.insertClip({ trackUid: 'Vocal', sourceUid: 'src1', startTick: base, stopTick: base + 4 * B, sourceStartNs: S, sourceStopNs: 3 * S, clipType: 'audio' });
  await Luna.settle(() => playlist.clips.byId(id)?.stop.value !== undefined, 'insert');
  const clip = playlist.clips.byId(id)!;
  return { engine, luna, session, playlist, clip, base };
}

const bounds = (clip: Luna.Clip) => [clip.start.value, clip.stop.value, clip.sourceStart.value, clip.sourceStop.value];

describe('Clip.trim (fact 77)', () => {
  it('moves the source offsets with each edge, shorter and longer', async () => {
    const { luna, clip, base } = await withClip();
    await clip.trim(base + B, base + 3 * B);
    expect(bounds(clip)).toEqual([base + B, base + 3 * B, 1.5 * S, 2.5 * S]);
    await clip.trim(base - 2 * B, base + 3 * B); // back to the file's start
    expect(bounds(clip)).toEqual([base - 2 * B, base + 3 * B, 0, 2.5 * S]);
    await luna.close();
  });

  it('is refused whole, with LUNA\'s code and a cause, when the file has no audio there', async () => {
    const { luna, clip, base } = await withClip();
    const before = bounds(clip);
    // Three beats earlier needs the file from -0.5 s; the stop edge alone would be fine.
    await expect(clip.trim(base - 3 * B, base + 3 * B)).rejects.toMatchObject({ code: 'uasrv.invalid_value', message: expect.stringContaining('outside the source file') });
    // 12 s of file: from 1 s at bar 3, 23 beats is 12.5 s.
    await expect(clip.trim(base, base + 23 * B)).rejects.toMatchObject({ code: 'uasrv.invalid_value' });
    await expect(clip.trim(base + B, base + B)).rejects.toMatchObject({ code: 'uasrv.invalid_value', message: expect.stringContaining('start must be before stop') });
    expect(bounds(clip)).toEqual(before);
    await clip.trim(base, base + 22 * B); // exactly to the end of the file
    expect(clip.sourceStop.value).toBe(12 * S);
    await luna.close();
  });
});

describe('Clip.sourceRangeAt', () => {
  it('maps positions inside and past the clip, agreeing with what a trim does', async () => {
    const { luna, clip, base } = await withClip();
    await expect(clip.sourceRangeAt(base, base + 4 * B)).resolves.toEqual({ sourceStartNs: S, sourceStopNs: 3 * S });
    await expect(clip.sourceRangeAt(base + B, base + 2 * B)).resolves.toEqual({ sourceStartNs: 1.5 * S, sourceStopNs: 2 * S });
    const wider = await clip.sourceRangeAt(base - 3 * B, base + 23 * B);
    expect(wider).toEqual({ sourceStartNs: -0.5 * S, sourceStopNs: 12.5 * S });
    const grow = await clip.sourceRangeAt(base - B, base + 5 * B);
    await clip.trim(base - B, base + 5 * B);
    expect([clip.sourceStart.value, clip.sourceStop.value]).toEqual([grow.sourceStartNs, grow.sourceStopNs]);
    await luna.close();
  });

  it('follows the clip\'s warp markers', async () => {
    const { luna, clip, base } = await withClip();
    // Pin beat 2 of the clip to 2.5 s: the first two beats play 1.5 s of audio, the last two 0.5 s.
    await clip.warps.set({ start: 2 * B, sourceStart: 2.5 * S });
    await Luna.settle(() => clip.warps.markers.length === 1, 'warp');
    await expect(clip.sourceRangeAt(base + B, base + 3 * B)).resolves.toEqual({ sourceStartNs: 1.75 * S, sourceStopNs: 2.75 * S });
    await luna.close();
  });

  it('rejects a MIDI clip, which has no source time', async () => {
    const { luna, playlist } = await withClip();
    const { clip: midi } = await playlist.createNotes([{ pitch: 60, startTick: 0, stopTick: B }]);
    await expect(midi.sourceRangeAt(0, B)).rejects.toMatchObject({ code: 'unavailable' });
    await luna.close();
  });
});
