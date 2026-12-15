/**
 * Live lane for `session.bounceRange()` (fact 274). Needs LUNA on 4718 with a session open and
 * at least one track. Renders one beat of the first track to a new source and checks it is
 * listed with the range's length, under the render's name, with no track added and the
 * selection back. LUNA has no command to delete a source, so the source stays in the session's
 * package (unused by any clip); run it in a scratch session.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const live = process.env['UA_LIVE'] === '1';

describe.skipIf(!live)('live: bounceRange', () => {
  let luna: Luna.Client;
  let session: Luna.Session;

  beforeAll(async () => {
    luna = await Luna.connect({ requestTimeoutMs: 15_000 });
    session = await luna.session();
    await session.ready();
    await session.musical.ready();
  }, 30_000);

  afterAll(async () => {
    await luna?.close();
  });

  it('renders a range of one track to a listed source the length of the range', async () => {
    const track = session.tracks.items[0];
    expect(track, 'the session needs a track').toBeDefined();
    const t = session.musical.timeline;
    const startTick = t.tickAt({ bar: 2 });
    const stopTick = startTick + Luna.TICKS_PER_BEAT;
    const tracksBefore = session.tracks.items.map((x) => x.id);
    await session.contexts.load();
    const ctx = session.context;
    const before = [ctx.selectionStart.value, ctx.selectionStop.value];

    const source = await session.bounceRange({ track: track!, startTick, stopTick, name: 'SDK live range' });
    const expectedNs = (t.seconds(stopTick) - t.seconds(startTick)) * 1e9;
    console.info(`bounceRange: ${source.id} ${source.name.value} ${source.length.value} ns (expected ${expectedNs})`);
    expect(session.sources?.byId(source.id)).toBe(source);
    expect(source.name.value).toBe('SDK live range');
    expect(Math.abs(source.length.value! - expectedNs)).toBeLessThan(1e6);
    expect(session.tracks.items.map((x) => x.id)).toEqual(tracksBefore);
    await luna.settled();
    if (typeof before[0] === 'number' && typeof before[1] === 'number') {
      expect([ctx.selectionStart.value, ctx.selectionStop.value]).toEqual(before);
    }
  }, 60_000);
});
