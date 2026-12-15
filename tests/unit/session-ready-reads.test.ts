/**
 * `session.ready()` reads the session in pieces, not in one recursive read: LUNA builds a
 * read's reply on its main thread, and one read of a session with ~28k clips froze LUNA for
 * seconds. The pieces must still leave the store as full as the one read did.
 */
import { describe, expect, it, vi } from 'vitest';
import { Luna } from '../../src/index';

const S = 1_000_000_000;
const B = Luna.TICKS_PER_BEAT;

describe('session.ready() reads', () => {
  it('reads the session in pieces and still fills clips without clips.load()', async () => {
    const engine = new Luna.MockEngine();
    engine.addSession('abc', { tracks: ['Vocal', 'Guitar'], name: 'Demo' });
    engine.addSource('pkg_abc', 'src1', { name: 'take.wav', lengthNs: 12 * S });
    await engine.settled();

    // Make clips with a first client, then look with a second whose store starts empty.
    const maker = await Luna.connect({ port_: engine.port() });
    const made = await maker.session();
    await made.ready();
    for (const track of ['Vocal', 'Guitar']) {
      for (let i = 0; i < 3; i++) await made.insertClip({ trackUid: track, sourceUid: 'src1', startTick: i * 4 * B, stopTick: i * 4 * B + B, sourceStartNs: 0, sourceStopNs: S, clipType: 'audio' });
    }
    await maker.close();

    const port = engine.port();
    const luna = await Luna.connect({ port_: port });
    const get = vi.spyOn(port, 'get');
    const session = await luna.session();
    await session.ready();

    const reads = get.mock.calls.map(([path, options]) => ({ path, recursive: options?.recursive === true }));
    // Never the whole session in one recursive read.
    expect(reads).not.toContainEqual({ path: '/sessions/abc', recursive: true });
    expect(reads).not.toContainEqual({ path: '/sessions/abc/playlists', recursive: true });
    // Each playlist on its own.
    const playlists = session.playlists.items;
    expect(playlists.length).toBeGreaterThanOrEqual(2);
    for (const p of playlists) expect(reads).toContainEqual({ path: p.path, recursive: true });

    // Clips and their children are loaded, as after the old single read.
    const vocal = session.playlistFor(session.tracks.byId('Vocal')!)!;
    expect(vocal.clips.items).toHaveLength(3);
    expect(vocal.clips.items.map((c) => c.start.value)).toEqual([0, 4 * B, 8 * B]);
    expect(luna.store.wasRead(`${vocal.clips.items[0]!.path}/controls/gain`)).toBe(true);

    // And pushes still follow the whole subtree.
    const again = await Luna.connect({ port_: engine.port() });
    const other = await again.session();
    await other.ready();
    await other.insertClip({ trackUid: 'Vocal', sourceUid: 'src1', startTick: 12 * 4 * B, stopTick: 12 * 4 * B + B, sourceStartNs: 0, sourceStopNs: S, clipType: 'audio' });
    await again.close();
    await engine.settled();
    await luna.settled();
    expect(vocal.clips.items).toHaveLength(4);
    await luna.close();
  });

  it('a failed piece fails ready() and drops the subscription', async () => {
    const engine = new Luna.MockEngine();
    engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo' });
    await engine.settled();
    const port = engine.port();
    const luna = await Luna.connect({ port_: port });
    // luna.session() awaits ready(); take the object without it.
    await luna.sessions.ready();
    const session = luna.sessions.focused.value!;
    const realGet = port.get.bind(port);
    vi.spyOn(port, 'get').mockImplementation((path, options) => (path.startsWith('/sessions/abc/playlists/') ? Promise.reject(new Error('boom')) : realGet(path, options)));
    const unsubscribe = vi.fn();
    const realSubscribe = port.subscribe.bind(port);
    vi.spyOn(port, 'subscribe').mockImplementation((path, handler, options) => {
      const off = realSubscribe(path, handler, options);
      return path === '/sessions/abc' ? () => { unsubscribe(); off(); } : off;
    });
    await expect(session.ready()).rejects.toThrow('boom');
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    await luna.close();
  });
});

describe('session.ready() after a failure', () => {
  // As an Add On that retries: `luna.session()` reads the list and runs the session's ready().
  for (const [what, path] of [
    ['the session list', '/sessions'],
    ['the session node', '/sessions/abc'],
    ['a session folder', '/sessions/abc/tracks'],
    ['the tempo map', '/sessions/abc/tempo_map'],
  ] as const) {
    it(`tries again on the next call after a read of ${what} times out`, async () => {
      const engine = new Luna.MockEngine();
      engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo' });
      await engine.settled();
      const luna = await Luna.connect({ port_: engine.port() });
      // The list's own read of each session header would use up a fault on the session node.
      if (path !== '/sessions') await luna.sessions.ready();

      engine.fail(path, 'timeout', 2);
      await expect(luna.session()).rejects.toMatchObject({ code: 'timeout' });
      // Once the faults are used up, a later call reads again and resolves, instead of
      // repeating the first rejection.
      const session = await sessionWithin(luna, 3);
      expect(session.tracks.items.map((t) => t.id)).toEqual(['Vocal']);

      // And the session is followed afterwards.
      const other = await Luna.connect({ port_: engine.port() });
      await (await other.session()).newTrack({ name: 'Bass' });
      await other.close();
      await engine.settled();
      await luna.settled();
      expect(session.tracks.items).toHaveLength(2);
      await luna.close();
    });
  }
});

describe('load() after a failure', () => {
  it('a collection reads again on the next call', async () => {
    const engine = new Luna.MockEngine();
    await engine.settled();
    const luna = await Luna.connect({ port_: engine.port() });
    engine.fail('/renders', 'timeout');
    await expect(luna.renders.load()).rejects.toMatchObject({ code: 'timeout' });
    await expect(luna.renders.load()).resolves.toBeUndefined();
    await luna.close();
  });

  it('a node reads again on the next call', async () => {
    const engine = new Luna.MockEngine();
    await engine.settled();
    const luna = await Luna.connect({ port_: engine.port() });
    engine.fail('/preferences', 'timeout');
    await expect(luna.preferences.load()).rejects.toMatchObject({ code: 'timeout' });
    await expect(luna.preferences.load()).resolves.toBeUndefined();
    expect(luna.preferences.playFromStopLocation.value).toBe(false);
    await luna.close();
  });
});

/** Call `luna.session()` up to `tries` times, as an Add On that retries would; the last failure rethrows. */
async function sessionWithin(luna: Luna.Client, tries: number): Promise<Luna.Session> {
  for (let i = 1; ; i++) {
    try {
      return await luna.session();
    } catch (err) {
      if (i >= tries) throw err;
    }
  }
}
