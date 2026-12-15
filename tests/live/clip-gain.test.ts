/**
 * Live lane for clip gain (fact 228): `clip.gain.set(dB)` is LUNA's Clip Gain. It clears the
 * clip's gain line, sets the gain control (what plays), and makes one undo step; a pre-effects
 * bounce moves by the same dB, and the user's selection comes back. Needs LUNA on 4718 with a
 * session open. Makes a
 * temporary audio track with a clip of test noise, bounces it twice to WAVs in the system temp
 * folder, and deletes the track and the files; the uploaded source and the undo entries remain.
 */
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';
import { noiseWav } from '../../cli/selftest/fixtures';

const live = process.env['UA_LIVE'] === '1';
const BAR = 4 * Luna.TICKS_PER_BEAT;

/** The largest absolute sample of a 32-bit float WAV. */
function peak(path: string): number {
  const b = readFileSync(path);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 12;
  let max = 0;
  while (at + 8 <= b.length) {
    const id = b.toString('ascii', at, at + 4);
    const len = v.getUint32(at + 4, true);
    if (id === 'data') for (let i = at + 8; i + 4 <= at + 8 + len; i += 4) max = Math.max(max, Math.abs(v.getFloat32(i, true)));
    at += 8 + len + (len % 2);
  }
  return max;
}

describe.skipIf(!live)('live: clip gain (fact 228)', () => {
  let luna: Luna.Client;
  let session: Luna.Session;
  let track: Luna.Track | undefined;
  const files: string[] = [];

  beforeAll(async () => {
    luna = await Luna.connect({ requestTimeoutMs: 20_000 });
    session = await luna.session();
    await session.ready();
  }, 30_000);

  afterAll(async () => {
    if (track) await session.deleteTracks([track.id]).catch(() => undefined);
    for (const f of files) rmSync(f, { force: true });
    await luna?.close();
  });

  /** Bounce the track's first bar before effects and return the WAV's peak. */
  async function bouncePeak(label: string): Promise<number> {
    const out = join(tmpdir(), `sdk-live-clip-gain-${label}-${Date.now()}.wav`);
    files.push(out);
    const { render } = await session.bounce({ channelUids: [track!.id], recordPoint: 'pre_effects', outputPaths: [out], range: { startTick: 0, stopTick: BAR }, name: `SDK clip gain ${label}` });
    await render.done(60_000);
    for (let i = 0; i < 50; i++) {
      try {
        const p = peak(out);
        if (p > 0) return p;
      } catch {
        // not written yet
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`no audio in ${out}`);
  }

  it('clears the gain line, sets what plays and makes one undo step', async () => {
    const source = await session.uploadFile({ bytes: noiseWav(4), name: 'sdk-live-clip-gain.wav' });
    const [made] = await session.newTrack({ name: 'sdk-live-clip-gain', trackType: 'audio', stemFormat: 'mono', makeNameUnique: true });
    await Luna.settle(() => session.tracks.byId(made!.id)?.name.value !== undefined, 'new track');
    track = session.tracks.byId(made!.id)!;
    const clip = await session.insertClip({ trackUid: track.id, sourceUid: source.id, sourceStartNs: 0, sourceStopNs: source.length.value!, startTick: 0, stopTick: BAR * 2 });
    await clip.controls.load();
    const control = clip.gainControl;
    await control.load();
    await control.automation.load();
    await control.automation.insert([{ tick: 0, value: -12 }, { tick: BAR, value: -3 }]);
    await Luna.settle(() => control.automation.breakpoints.length === 2, 'the gain line');

    await session.context.refreshSelection();
    // A selection property LUNA has been set to null holds the string "null" (fact 246), so
    // restoring a fresh session's null reads back as "null": the same empty selection.
    const selection = () => JSON.stringify(session.context.snapshot(), (_k, v: unknown) => (v === 'null' ? null : v));
    const selectionBefore = selection();
    await clip.gain.set(0);
    await Luna.settle(() => control.automation.breakpoints.length === 0, 'the gain line cleared');
    const flat = await bouncePeak('0dB');

    // LUNA does not push change_count (the SDK's session.changeCount goes stale), so read it.
    const changeCount = async () => {
      const r = (await luna.raw.get(`/sessions/${session.id}?flatvalue=1&commands=0&children=0`)) as { properties?: Record<string, unknown> } & Record<string, unknown>;
      return Number((r.properties ?? r)['change_count']);
    };
    const changes = await changeCount();
    await clip.gain.set(6);
    await Luna.settle(() => control.value.value === 6, 'the gain control at 6 dB');
    expect(await changeCount()).toBeGreaterThan(changes);
    const louder = await bouncePeak('6dB');
    console.info('[live] clip gain bounce', JSON.stringify({ flat, louder, db: 20 * Math.log10(louder / flat) }));
    expect(20 * Math.log10(louder / flat)).toBeCloseTo(6, 1);

    await session.undo();
    await Luna.settle(() => control.value.value === 0, 'the gain control back at 0 dB');
    expect(control.automation.breakpoints).toEqual([]);

    // Inside a transaction: one undo step with the transaction's other edits.
    await control.automation.insert([{ tick: 0, value: -12 }, { tick: BAR, value: -3 }]);
    await Luna.settle(() => control.automation.breakpoints.length === 2, 'the gain line again');
    await session.transaction('SDK clip gain', async () => {
      await clip.gain.set(-6);
    });
    await Luna.settle(() => control.value.value === -6 && control.automation.breakpoints.length === 0, 'set inside a transaction');
    await session.undo();
    await Luna.settle(() => control.value.value === 0 && control.automation.breakpoints.length === 2, 'the transaction undone in one step');

    // Clamped, and the clamped value is what clip.gain reads back.
    await clip.gain.set(100);
    await Luna.settle(() => control.value.value === 48, 'the gain control clamped to 48 dB');
    expect(clip.gain.value).toBe(48);
    const fresh = (await luna.raw.get(`${clip.path}?flatvalue=1&commands=0&children=0`)) as { properties?: Record<string, unknown> } & Record<string, unknown>;
    expect((fresh.properties ?? fresh)['gain']).toBe(48);

    // The selection the user had is back.
    expect(selection()).toBe(selectionBefore);
  }, 180_000);
});
