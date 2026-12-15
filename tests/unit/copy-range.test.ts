/**
 * `seg.copyRange()` (SUB-532): part of a segment copied as a new clip, keeping gain and time
 * stretch, without fades, with the warp markers LUNA's copy misplaces set again (fact 275).
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const B = Luna.TICKS_PER_BEAT;

async function setUp() {
  const engine = new Luna.MockEngine({ clock: false });
  engine.addSession('abc', { tracks: ['Gtr', 'Slices'], name: 'Demo', packageUid: 'pkg1' });
  engine.addSource('pkg1', 'src1', { name: 'take.wav', lengthNs: 10e9 });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  await session.musical.ready();
  // 6 beats (3 s at 120 BPM) playing 2 s of the file: stretched, with a marker pinning beat 3 to 1.5 s.
  const clip = await session.insertClip({ trackUid: 'Gtr', sourceUid: 'src1', startTick: 0, stopTick: 6 * B, sourceStopNs: 2e9 });
  await clip.gain.set(-6);
  await clip.setFadeIn(B / 2);
  await clip.setFadeOut(B / 2);
  await clip.warps.load();
  await clip.warps.set({ start: 3 * B, sourceStart: 1.5e9 });
  await engine.settled();
  await luna.settled();
  const lane = session.playlistFor(session.tracks.byId('Gtr')!)!;
  await lane.compiledClips.load();
  const seg = lane.compiledClips.inOrder()[0]!;
  return { engine, luna, session, clip, seg };
}

describe('CompiledClip.copyRange', () => {
  it('copies the range to another track keeping gain and stretch, with no fades, in one undo step', async () => {
    const { engine, luna, session, clip, seg } = await setUp();
    const undoBefore = engine.requests.filter((r) => r.path.endsWith('/begin_transaction')).length;
    const copy = await seg.copyRange(2 * B, 5 * B, { trackUid: 'Slices', toTick: 20 * B });
    expect([copy.start.value, copy.stop.value]).toEqual([20 * B, 23 * B]);
    expect(copy.gain.value).toBe(-6);
    expect(copy.playlistUid).toBe(session.tracks.byId('Slices')!.playlistUid.value);
    // The same audio at the same place in the range as in the original.
    for (const beat of [2, 3, 4, 5]) {
      const want = (await clip.sourceRangeAt(beat * B, beat * B)).sourceStartNs;
      expect((await copy.sourceRangeAt((beat + 18) * B, (beat + 18) * B)).sourceStartNs).toBe(want);
    }
    expect(copy.warps.markers.map((w) => [w.start, w.sourceStart])).toEqual([[B, 1.5e9]]);
    expect(await copy.fadeRows()).toEqual([]);
    // The original keeps its fades and marker.
    expect((await clip.fadeRows()).map((f) => f.type).sort()).toEqual(['fade_in', 'fade_out']);
    expect(clip.warps.markers.map((w) => w.start)).toEqual([3 * B]);
    expect(engine.requests.filter((r) => r.path.endsWith('/begin_transaction')).length).toBe(undoBefore + 1);
    await luna.close();
  });

  it('defaults to its own playlist and drops markers outside the range', async () => {
    const { luna, clip, seg } = await setUp();
    const copy = await seg.copyRange(4 * B, 6 * B, { toTick: 8 * B });
    expect(copy.playlistUid).toBe(clip.playlistUid);
    expect(copy.warps.markers).toEqual([]);
    expect((await copy.sourceRangeAt(8 * B, 10 * B))).toEqual(await clip.sourceRangeAt(4 * B, 6 * B));
    await luna.close();
  });

  it('refuses a span outside the segment or a negative toTick', async () => {
    const { luna, seg } = await setUp();
    await expect(seg.copyRange(5 * B, 7 * B, { toTick: 0 })).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(seg.copyRange(2 * B, 2 * B, { toTick: 0 })).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(seg.copyRange(0, B, { toTick: -1 })).rejects.toMatchObject({ code: 'out_of_range' });
    await luna.close();
  });
});
