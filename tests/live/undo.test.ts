/**
 * Live lane for undo timing (fact 251). Needs LUNA on 4718 with a session open. Makes a
 * temporary audio track, writes its gain and undoes at once, redoes, and deletes the track;
 * the undo entries remain.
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
});
