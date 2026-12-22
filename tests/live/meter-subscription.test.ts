/**
 * Live lane for fact 262: a recursive session subscription with `excluded_names=meters` gets
 * no meter pushes, while one without it does, and `Meter.onChange` still gets its meter.
 *
 * Needs LUNA on 4718 with a session open. Meters only push when levels move, so it follows a
 * channel that is sounding: when none is, it plays from the play start and stops after (an
 * empty session's click is enough). It edits nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const live = process.env['UA_LIVE'] === '1';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const isMeter = (path: string): boolean => path.includes('/meters/');

describe.skipIf(!live)('live: meters off the session subscription (fact 262)', () => {
  const clients: Luna.Client[] = [];
  const ports: Luna.WebSocketPort[] = [];

  afterAll(async () => {
    for (const p of ports) await p.close();
    for (const c of clients) await c.close();
  });

  async function open(): Promise<Luna.WebSocketPort> {
    const port = new Luna.WebSocketPort({ port: 4718 });
    await port.open();
    ports.push(port);
    return port;
  }

  /** A page of its own that has called `session.ready()`, so no page's subscriptions help another's. */
  async function page(): Promise<{ client: Luna.Client; session: Luna.Session }> {
    const client = await Luna.connect({ requestTimeoutMs: 10000 });
    clients.push(client);
    const session = await client.session();
    await session.ready();
    return { client, session };
  }

  async function until(done: () => boolean, ms: number): Promise<boolean> {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (done()) return true;
    return done();
  }

  it('leaves meters out of a recursive subscription that excludes them, and only there', async (ctx) => {
    const [idle, changed, levelled, polled] = await Promise.all([page(), page(), page(), page()]);
    const session = idle!.session;
    const excluding = await open();
    const plain = await open();
    const counts = { excluding: { meters: 0, other: 0 }, plain: { meters: 0, other: 0 } };
    const levels = new Map<string, Set<string>>(); // channel path -> the levels LUNA pushed
    const paths = [...session.tracks.value, ...session.buses.value].map((c) => [c.path, c.meter.path] as const);
    excluding.subscribe(session.path, (e) => counts.excluding[isMeter(e.path) ? 'meters' : 'other']++, { recursive: true, excludedNames: ['meters'] });
    plain.subscribe(
      session.path,
      (e) => {
        counts.plain[isMeter(e.path) ? 'meters' : 'other']++;
        const channel = paths.find(([, meter]) => e.path.startsWith(`${meter}/level`))?.[0];
        if (channel) levels.set(channel, (levels.get(channel) ?? new Set()).add(JSON.stringify(e.data)));
      },
      { recursive: true },
    );
    const moving = (): string | undefined => [...levels].find(([, seen]) => seen.size > 1)?.[0];

    let played = false;
    try {
      if (!(await until(() => moving() !== undefined, 1000)) && session.transport.playing.value !== true) {
        played = true;
        await session.transport.play();
        await until(() => moving() !== undefined, 3000);
      }
      const path = moving();
      if (!path) {
        expect(counts.excluding.meters).toBe(0);
        console.warn('No meter moved, even playing: the session is silent, so only the excluding side was checked.');
        return ctx.skip();
      }
      const meterOf = (s: Luna.Session): Luna.Meter => [...s.tracks.value, ...s.buses.value].find((c) => c.path === path)!.meter;
      // The idle page's cell, read from the store: reading `level.value` would subscribe the meter.
      const idleLevel = idle!.client.store.cell<unknown>(meterOf(session).path, 'level');
      const idleBefore = JSON.stringify(idleLevel.value);
      levels.clear();

      let onChange = 0;
      const stopChange = meterOf(changed!.session).onChange(() => onChange++);
      // The two older patterns, which must keep working: a listener on `level` alone, and a
      // frame loop that only reads `level.value`.
      let levelCalls = 0;
      const stopLevel = meterOf(levelled!.session).level.onChange(() => levelCalls++);
      const read = new Set<string>();
      const meter = meterOf(polled!.session);
      const poll = setInterval(() => read.add(JSON.stringify(meter.level.value)), 16);
      await sleep(2000);
      clearInterval(poll);
      stopChange();
      stopLevel();
      console.log('fact 262 counts', JSON.stringify({ ...counts, path, pushed: levels.get(path)?.size ?? 0, onChange, levelCalls, polledDistinct: read.size, played }));

      expect(levels.get(path)?.size ?? 0).toBeGreaterThan(1); // it kept sounding while the pages were watched
      expect(counts.excluding.meters).toBe(0);
      // The excluding connection still hears the rest of the session (location while playing).
      if (played) expect(counts.excluding.other).toBeGreaterThan(0);
      // LUNA pushed this meter, yet the page that only called session.ready() did not get it.
      expect(JSON.stringify(idleLevel.value)).toBe(idleBefore);
      expect(onChange).toBeGreaterThan(0);
      expect(levelCalls).toBeGreaterThan(0);
      expect(read.size).toBeGreaterThan(1);
    } finally {
      if (played) await session.transport.stop();
    }
  }, 30000);
});
