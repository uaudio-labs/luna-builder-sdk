/**
 * Live lane for `seg.copyRange()` (fact 275). Needs LUNA on 4718 with a session open. Writes a
 * 2 s tone to the system temp folder, imports it, makes two tracks with a stretched, warped,
 * faded clip on the first, copies part of it to the second, checks the copy maps as the
 * original does with no fades, undoes the copy in one step, and deletes the tracks. The
 * imported source stays in the session's package; run it in a scratch session.
 */
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const live = process.env['UA_LIVE'] === '1';
const B = Luna.TICKS_PER_BEAT;

function toneWav(path: string, seconds: number): void {
  const rate = 48000;
  const n = rate * seconds;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  writeFileSync(path, b);
}

describe.skipIf(!live)('live: seg.copyRange', () => {
  let luna: Luna.Client;
  let session: Luna.Session;
  const wav = join(tmpdir(), `sdk-live-copy-range-${Date.now()}.wav`);
  const made: Luna.Track[] = [];

  beforeAll(async () => {
    toneWav(wav, 2);
    luna = await Luna.connect({ requestTimeoutMs: 15_000 });
    session = await luna.session();
    await session.ready();
    await session.musical.ready();
  }, 30_000);

  afterAll(async () => {
    for (const t of made) await t.delete().catch(() => undefined);
    rmSync(wav, { force: true });
    await luna?.close();
  });

  it('copies a warped range keeping gain and stretch, without fades, in one undo step', async () => {
    const src = await session.importPath(wav);
    const [a] = await session.newTrack({ name: 'SDK copyRange src' });
    const [d] = await session.newTrack({ name: 'SDK copyRange dst' });
    made.push(a!, d!);
    const clip = await session.insertClip({ trackUid: a!.id, sourceUid: src.id, startTick: 0, stopTick: 6 * B, sourceStopNs: src.length.value! });
    await clip.gain.set(-6);
    await clip.setFadeIn(B / 2);
    await clip.setFadeOut(B / 2);
    await clip.warps.load();
    await clip.warps.set({ start: 3 * B, sourceStart: 1.5e9 });
    const lane = session.playlistFor(a!)!;
    await lane.compiledClips.load();
    const seg = lane.compiledClips.inOrder().find((x) => x.clipUid.value === clip.id)!;

    const copy = await seg.copyRange(2 * B, 5 * B, { trackUid: d!.id, toTick: 20 * B });
    const at = async (c: Luna.Clip, tick: number) => (await c.sourceRangeAt(tick, tick)).sourceStartNs;
    const mapped = [];
    for (const beat of [2, 3, 4, 5]) mapped.push([await at(clip, beat * B), await at(copy, (beat + 18) * B)]);
    console.info(`copyRange: original vs copy source ns ${JSON.stringify(mapped)}`);
    for (const [want, got] of mapped) expect(got).toBe(want);
    expect(copy.gain.value).toBe(-6);
    expect(await copy.fadeRows()).toEqual([]);

    const dst = session.playlistFor(d!)!.clips;
    await session.undo();
    await luna.settled();
    await dst.reload();
    expect(dst.byId(copy.id)).toBeUndefined();
  }, 90_000);
});
