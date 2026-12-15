/**
 * Live lane for fact 262: a recursive session subscription with `excluded_names=meters` gets
 * no meter pushes, while one without it does, and `Meter.onChange` still gets its meter.
 *
 * Needs LUNA on 4718 with a session open. Meters only push when levels move: when nothing
 * moves them for two seconds, it plays the session for two seconds from the play start and
 * stops (skipped while LUNA is already playing). It edits nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const live = process.env['UA_LIVE'] === '1';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const isMeter = (path: string): boolean => path.includes('/meters/');

describe.skipIf(!live)('live: meters off the session subscription (fact 262)', () => {
  let luna: Luna.Client;
  let session: Luna.Session;
  const ports: Luna.WebSocketPort[] = [];

  beforeAll(async () => {
    luna = await Luna.connect({ requestTimeoutMs: 10000 });
    session = await luna.session();
    await session.ready();
  });

  afterAll(async () => {
    for (const p of ports) await p.close();
    await luna?.close();
  });

  async function open(): Promise<Luna.WebSocketPort> {
    const port = new Luna.WebSocketPort({ port: 4718 });
    await port.open();
    ports.push(port);
    return port;
  }

  it('leaves meters out of a recursive subscription that excludes them, and only there', async () => {
    const excluding = await open();
    const plain = await open();
    const counts = { excluding: { meters: 0, other: 0 }, plain: { meters: 0, other: 0 } };
    // Meters nothing observes on the SDK client: their values must not move there (session.ready()).
    const channels: Luna.Channel[] = [...session.tracks.value, ...session.buses.value];
    const track = channels[0];
    // The two older patterns, which must keep working: a listener on `level` alone, and a
    // frame loop that only reads `level.value` (read lease).
    const levelListened = channels[1];
    const polled = channels[2];
    const unobserved = channels.slice(3);
    const unobservedBefore = new Map(unobserved.map((c) => [c.meter.path, JSON.stringify(c.meter.level.value)]));
    const unobservedPushes = new Set<string>();
    excluding.subscribe(session.path, (e) => counts.excluding[isMeter(e.path) ? 'meters' : 'other']++, { recursive: true, excludedNames: ['meters'] });
    plain.subscribe(
      session.path,
      (e) => {
        counts.plain[isMeter(e.path) ? 'meters' : 'other']++;
        for (const path of unobservedBefore.keys()) if (e.path.startsWith(path + '/')) unobservedPushes.add(path);
      },
      { recursive: true },
    );

    let observed = 0;
    const stop = track?.meter.onChange(() => observed++);
    let levelCalls = 0;
    const stopLevel = levelListened?.meter.level.onChange(() => levelCalls++);
    const polledValues = new Set<string>();
    const poll = setInterval(() => polled && polledValues.add(JSON.stringify(polled.meter.level.value)), 16);
    await sleep(2000);
    let played = false;
    if (counts.plain.meters === 0 && session.transport.playing.value !== true) {
      played = true;
      await session.transport.play();
      try {
        await sleep(2000);
      } finally {
        await session.transport.stop();
      }
      await sleep(300);
    }
    stop?.();
    stopLevel?.();
    clearInterval(poll);
    const unobservedMoved = unobserved.filter((c) => unobservedPushes.has(c.meter.path) && JSON.stringify(c.meter.level.value) !== unobservedBefore.get(c.meter.path));
    console.log('fact 262 counts', JSON.stringify({ ...counts, observed, levelCalls, polledDistinct: polledValues.size, played, unobservedPushed: unobservedPushes.size, unobservedMoved: unobservedMoved.length }));
    // LUNA pushed these meters, yet the client that called session.ready() did not get them.
    expect(unobservedMoved.map((c) => c.meter.path)).toEqual([]);

    expect(counts.excluding.meters).toBe(0);
    if (counts.plain.meters === 0) {
      console.warn('No meter moved, even playing: the session is silent, so only the excluding side was checked.');
      return;
    }
    expect(counts.plain.meters).toBeGreaterThan(0);
    // The excluding connection still hears the rest of the session (location while playing).
    if (played) expect(counts.excluding.other).toBeGreaterThan(0);
    // Older pages keep their meters: a `level` listener and a polling loop both see them move.
    if (track) expect(observed).toBeGreaterThan(0);
    if (levelListened) expect(levelCalls).toBeGreaterThan(0);
    if (polled) expect(polledValues.size).toBeGreaterThan(1);
  }, 20000);
});
