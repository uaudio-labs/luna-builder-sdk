/**
 * Live lane for facts 259, 260 and 272, which the MockEngine models: an instrument track's insert
 * slots, an uploaded WAV file's metadata, and how `location` moves while playing and on stop.
 *
 * Needs LUNA on 4718 with a session open. It makes a temporary instrument track and uploads a
 * one-second file, and deletes both afterwards; the undo entries remain. The transport check
 * plays for about a second from the play start and stops, and is skipped while LUNA is playing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const live = process.env['UA_LIVE'] === '1';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** One second of mono 16-bit silence at 44.1 kHz. */
function wav(): Uint8Array {
  const frames = 44100;
  const bytes = new Uint8Array(44 + frames * 2);
  const v = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 44100, true);
  v.setUint32(28, 88200, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, frames * 2, true);
  return bytes;
}

describe.skipIf(!live)('live: what the MockEngine models (facts 259, 260, 272)', () => {
  let luna: Luna.Client;
  let session: Luna.Session;
  const made: Luna.Track[] = [];
  const uploaded: string[] = [];

  beforeAll(async () => {
    luna = await Luna.connect({ requestTimeoutMs: 10000 });
    session = await luna.session();
    await session.ready();
  });

  afterAll(async () => {
    for (const t of made) await t.delete().catch(() => undefined);
    if (uploaded.length) await luna.raw.post('/workspace/delete_audio_files', { session_package_uid: session.sessionPackageUid.value, files: uploaded, move_to_trash: true }).catch(() => undefined);
    await luna?.close();
  });

  it('fact 259: an instrument track has midi_0 and instrument slots and no record FX', async () => {
    const [track] = await session.newTrack({ trackType: 'instrument', stemFormat: 'stereo', name: 'sdk-mock-parity' });
    made.push(track!);
    await track!.effects.load();
    const ids = track!.effects.items.map((e) => e.id);
    console.info('instrument track slots', ids);
    expect(ids).toEqual(['midi_0', 'instrument', 'tape', 'console', 'reserved_0', ...Array.from({ length: 8 }, (_, i) => `effect_${i}`), 'sidechain_filter']);
  });

  it('an uploaded WAV file reports its own rate and length', async () => {
    const source = await session.uploadFile({ bytes: wav(), name: 'sdk-mock-parity.wav' });
    uploaded.push(source.id);
    expect(source.sampleRate.value).toBe(44100);
    expect(source.length.value).toBeCloseTo(1e9, -6);
    expect(source.stemFormat.value).toBe('mono');
  });

  it('fact 260: location moves from the play start while playing and goes back to it on stop', async () => {
    const t = session.transport;
    if (t.playing.value) return console.info('transport rolling; skipped');
    const start = t.playStart.value ?? 0;
    await t.play();
    try {
      await sleep(1000);
      const tick = t.location.value?.tick ?? start;
      console.info('after ~1 s', { start, tick, tempo: t.tempo.value });
      expect(tick).toBeGreaterThan(start);
    } finally {
      await t.stop();
    }
    await sleep(300);
    // With "play from stop location" on, LUNA moves the play start to the stop point (fact 272).
    if (luna.preferences.playFromStopLocation.value !== true) expect(t.location.value?.tick).toBe(start);
  });

  for (const playFromStop of [true, false]) {
    it(`fact 272: play_start is pushed after a stop, and a play start written after stop() is kept (play from stop location ${playFromStop ? 'on' : 'off'})`, async () => {
      const t = session.transport;
      if (t.playing.value) return console.info('transport rolling; skipped');
      await luna.preferences.load();
      // Typed read-only, but `/preferences` takes writes (the property is writable).
      const pref = luna.preferences.playFromStopLocation as Luna.WritableProp<boolean>;
      const prefWas = pref.value;
      const startWas = t.playStart.value ?? 0;
      await pref.set(playFromStop);
      try {
        // Push timing: listen to play_start around a raw stop.
        await t.play();
        await sleep(800);
        let pushedAfter: number | undefined;
        const stoppedAt = Date.now();
        const off = luna.store.onEvent((e) => {
          if (e.path === `${session.path}/play_start`) pushedAfter ??= Date.now() - stoppedAt;
        });
        await t.playing.set(false);
        await sleep(1200);
        off();
        console.info('play_start pushed after stop (ms)', { playFromStop, pushedAfter });
        if (playFromStop) expect(pushedAfter).toBeDefined();

        // stop() then a play start: the play start is kept.
        await t.playStart.set(startWas);
        await t.play();
        await sleep(800);
        const target = startWas + 8 * Luna.TICKS_PER_BEAT;
        await t.stop();
        await t.playStart.set(target);
        await sleep(600);
        await luna.store.load(session.path, { children: false, commands: false, propfilter: ['play_start'] });
        expect(t.playStart.value).toBe(target);
      } finally {
        if (t.playing.value) await t.stop().catch(() => undefined);
        await t.playStart.set(startWas).catch(() => undefined);
        if (prefWas !== undefined) await pref.set(prefWas).catch(() => undefined);
      }
    });
  }
});
