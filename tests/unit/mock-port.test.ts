import { describe, expect, it } from 'vitest';
import { ConnectionLost, UAError } from '../../src/wire/errors';
import { MockEngine } from '../../src/wire/mock-port';
import type { Event } from '../../src/wire/port';

/** Load `pluginId` on track t1's effect_0 of session abc (`''` clears the slot), and let the engine finish. */
async function setInsert(engine: MockEngine, port: ReturnType<MockEngine['port']>, pluginId: string): Promise<void> {
  await port.post('/sessions/abc/set_inserts', { session_uid: 'abc', channel_uid: 't1', inserts: [{ insert_type: 'effect_0', plugin_id: pluginId }] });
  await engine.settled();
}

describe('MockEngine / MockPort', () => {
  it('describes a node like the engine does, with and without flatvalue', async () => {
    const engine = new MockEngine();
    engine.addSession('abc', { tracks: ['t1'] });
    const port = engine.port();
    const full = (await port.get('/sessions/abc')) as Record<string, unknown>;
    expect(full['properties']).toMatchObject({ playing: { value: false }, name: { value: 'abc' } });
    expect(full['children']).toEqual(expect.arrayContaining([{ path: 'tracks' }, { path: 'playlists' }, { path: 'buses' }, { path: 'contexts' }, { path: 'markers' }]));
    expect(full['commands']).toEqual(expect.arrayContaining([{ path: 'new_track' }, { path: 'begin_transaction' }]));
    const flat = (await port.get('/sessions/abc', { flatvalue: true, commands: false })) as Record<string, unknown>;
    expect(flat['properties']).toMatchObject({ playing: false });
    expect(flat['commands']).toBeUndefined();
  });

  it('reads properties directly, in both shapes', async () => {
    const engine = new MockEngine();
    engine.addSession('abc');
    const port = engine.port();
    expect(await port.get('/sessions/abc/playing')).toEqual({ value: false });
    expect(await port.get('/sessions/abc/playing', { flatvalue: true })).toBe(false);
    expect(await port.get('/sessions/abc/playing/value')).toBe(false);
  });

  it('answers recursive gets with nested children', async () => {
    const engine = new MockEngine();
    engine.addSession('abc', { tracks: ['t1', 't2'] });
    const port = engine.port();
    const tree = (await port.get('/sessions/abc/tracks', { recursive: true, flatvalue: true })) as { children: Record<string, unknown>[] };
    expect(tree.children.map((c) => c['path'])).toEqual(['t1', 't2']);
    expect(tree.children[0]!['properties']).toMatchObject({ name: 't1' });
  });

  it('answers a get on a missing path with {} and no error (fact 10)', async () => {
    const port = new MockEngine().port();
    await expect(port.get('/nope')).resolves.toEqual({});
  });

  it('omits empty sections (fact 18)', async () => {
    const engine = new MockEngine();
    engine.addNode('/empty');
    const port = engine.port();
    await expect(port.get('/empty')).resolves.toEqual({});
    await expect(port.get('/sessions', { properties: false, commands: false })).resolves.toEqual({});
  });

  it('rejects set on a node and on a read-only property', async () => {
    const engine = new MockEngine();
    engine.addNode('/x', { properties: { ro: 1, rw: 2 }, readOnly: ['ro'] });
    const port = engine.port();
    await expect(port.set('/x', 1)).rejects.toMatchObject({ code: 'uasrv.invalid_property' });
    await expect(port.set('/x/ro', 5)).rejects.toMatchObject({ code: 'uasrv.read_only' });
    await port.set('/x/rw', 5);
    expect(engine.value('/x', 'rw')).toBe(5);
    await port.set('/x/rw/value', 6);
    expect(engine.value('/x', 'rw')).toBe(6);
  });

  it('pushes a set to other ports but not to the writer', async () => {
    const engine = new MockEngine({ clock: false }); // no derived location pushes from the clock
    engine.addSession('abc');
    const writer = engine.port();
    const other = engine.port();
    const writerSaw: Event[] = [];
    const otherSaw: Event[] = [];
    writer.subscribe('/sessions/abc', (e) => writerSaw.push(e));
    other.subscribe('/sessions/abc', (e) => otherSaw.push(e));
    await writer.set('/sessions/abc/playing', true);
    await engine.settled();
    expect(writerSaw).toEqual([]);
    expect(otherSaw).toEqual([{ path: '/sessions/abc/playing', data: true }]);
  });

  it('delivers engine-side changes asynchronously to subscribers only', async () => {
    const engine = new MockEngine();
    engine.addSession('abc');
    const port = engine.port();
    const seen: Event[] = [];
    port.subscribe('/sessions/abc/playing', (e) => seen.push(e));
    engine.setValue('/sessions/abc', 'playing', true);
    engine.setValue('/sessions/abc', 'name', 'ignored');
    expect(seen).toEqual([]);
    await engine.settled();
    expect(seen).toEqual([{ path: '/sessions/abc/playing', data: true }]);
  });

  it('leaves out of a recursive subscription what every handler on it excludes (fact 262)', async () => {
    const engine = new MockEngine();
    engine.addSession('abc', { tracks: ['Vocal'] });
    await engine.settled();
    const port = engine.port();
    const seen: string[] = [];
    const off = port.subscribe('/sessions/abc', (e) => seen.push(e.path), { recursive: true, excludedNames: ['meters'] });
    const meter = '/sessions/abc/tracks/Vocal/outputs/main/meters/level';
    engine.setValue(meter, 'level', [0.5]);
    engine.setValue('/sessions/abc/tracks/Vocal', 'name', 'Lead');
    await engine.settled();
    expect(seen).toEqual(['/sessions/abc/tracks/Vocal/name']);

    // A second handler that wants everything brings the meters back for both.
    const all = port.subscribe('/sessions/abc', () => undefined, { recursive: true });
    engine.setValue(meter, 'level', [0.6]);
    await engine.settled();
    expect(seen.at(-1)).toBe(`${meter}/level`);
    all();
    off();
  });

  it('runs commands and pushes added/removed on the child path', async () => {
    const engine = new MockEngine();
    engine.addSession('abc');
    const port = engine.port();
    const seen: Event[] = [];
    port.subscribe('/sessions/abc/tracks', (e) => seen.push(e));
    const reply = await port.post('/sessions/abc/new_track', { name: 'Vocal' });
    expect(reply).toEqual({ uid: 't1' });
    await engine.settled();
    const direct = () => seen.filter((e) => e.path === '/sessions/abc/tracks/t1');
    expect(direct()).toEqual([{ path: '/sessions/abc/tracks/t1', data: undefined, operation: 'added' }]);
    expect(seen.some((e) => e.path === '/sessions/abc/tracks/t1/outputs/main' && e.operation === 'added')).toBe(true);
    engine.removeNode('/sessions/abc/tracks/t1');
    await engine.settled();
    expect(direct()[1]).toEqual({ path: '/sessions/abc/tracks/t1', data: undefined, operation: 'removed' });
    expect(engine.has('/sessions/abc/tracks/t1')).toBe(false);
    await expect(port.post('/sessions/abc/nope')).rejects.toMatchObject({ code: 'uasrv.invalid_object' });
  });

  it('injects faults for a number of requests', async () => {
    const engine = new MockEngine();
    engine.addSession('abc');
    const port = engine.port();
    engine.fail('/sessions/abc/playing', 'uasrv.busy', 2);
    await expect(port.set('/sessions/abc/playing', true)).rejects.toMatchObject({ code: 'uasrv.busy' });
    await expect(port.get('/sessions/abc/playing')).rejects.toMatchObject({ code: 'uasrv.busy' });
    await expect(port.get('/sessions/abc/playing', { flatvalue: true })).resolves.toBe(false);
  });

  it('re-reports location for an engine-side play_start set the way a client set does (fact 90)', async () => {
    const engine = new MockEngine();
    engine.addSession('abc');
    const port = engine.port();
    const seen: Event[] = [];
    port.subscribe('/sessions/abc', (e) => seen.push(e), { recursive: true });

    engine.setValue('/sessions/abc', 'play_start', 96e9 * 6); // beat 7: bar 2, beat 3
    await engine.settled();
    expect(engine.value('/sessions/abc', 'location')).toMatchObject({ tick: 96e9 * 6, bar_beat: { bar: 2, beat: 3, tick: 0 } });
    expect(seen.some((e) => e.path === '/sessions/abc/location' && (e.data as { tick: number }).tick === 96e9 * 6)).toBe(true);

    // Playing, the write only records the new start: the playhead carries on (fact 90).
    engine.setValue('/sessions/abc', 'playing', true);
    engine.setValue('/sessions/abc', 'play_start', 0);
    await engine.settled();
    expect(engine.value('/sessions/abc', 'location')).toMatchObject({ tick: 96e9 * 6 });
  });

  it('reports min_sec in location, integrating the tempo map (fact 96)', async () => {
    const engine = new MockEngine();
    engine.addSession('abc');
    engine.setValue('/sessions/abc/tempo_map/1', 'tempo', 60);
    // 90.5 beats at 60 BPM is 90.5 s
    expect(engine.locationAt('/sessions/abc', 96e9 * 90.5)['min_sec']).toEqual({ minutes: 1, seconds: 30.5 });
    // a second tempo event: 60 beats at 60 BPM, then 30.5 beats at 120 BPM = 60 + 15.25 s
    engine.addNode('/sessions/abc/tempo_map/2', { properties: { tick: 96e9 * 60, time: 60, tempo: 120 } });
    expect(engine.locationAt('/sessions/abc', 96e9 * 90.5)['min_sec']).toEqual({ minutes: 1, seconds: 15.25 });
    // the play_start follow pushes it too
    engine.setValue('/sessions/abc', 'play_start', 96e9 * 30);
    expect(engine.value('/sessions/abc', 'location')).toMatchObject({ min_sec: { minutes: 0, seconds: 30 } });
  });

  it('records every request and refuses after close or while disconnected', async () => {
    const engine = new MockEngine();
    const port = engine.port();
    await port.get('/status', { flatvalue: true });
    expect(engine.requests[0]).toMatchObject({ verb: 'get', path: '/status?flatvalue=1' });
    const reconnecting = port.reconnect();
    await expect(port.get('/status')).rejects.toBeInstanceOf(ConnectionLost);
    await reconnecting;
    expect(port.connected).toBe(true);
    await port.close();
    expect(port.connected).toBe(false);
    await expect(port.get('/status')).rejects.toBeInstanceOf(ConnectionLost);
  });

  it("puts a plugin's meters under the slot on load and removes them on clear (facts 288-289)", async () => {
    const engine = new MockEngine();
    engine.addSession('abc', { tracks: ['t1'] });
    engine.addPlugin('com.example.meters', { meters: [{ id: 'curnote', name: 'CurNote' }, { id: 'devcents', numStreams: 2, level: [-3, 1.5] }] });
    const port = engine.port();
    const slot = '/sessions/abc/tracks/t1/effects/effect_0';
    expect(engine.children(`${slot}/meters`)).toEqual([]);
    await setInsert(engine, port, 'com.example.meters');
    expect(engine.children(`${slot}/meters`)).toEqual(['curnote', 'devcents']);
    const note = (await port.get(`${slot}/meters/curnote?flatvalue=1`)) as { properties: Record<string, unknown> };
    expect(note.properties).toMatchObject({ type: 'meter', name: 'CurNote', description: '', enabled: true, units: '', num_streams: 1, level: [0] });
    const cents = (await port.get(`${slot}/meters/devcents?flatvalue=1`)) as { properties: Record<string, unknown> };
    expect(cents.properties).toMatchObject({ name: 'devcents', num_streams: 2, level: [-3, 1.5] });
    await setInsert(engine, port, '');
    expect(engine.children(`${slot}/meters`)).toEqual([]);
  });

  it('never delivers to a subscription on a plugin meter that did not exist yet, as LUNA refuses it (fact 289)', async () => {
    const engine = new MockEngine();
    engine.addSession('abc', { tracks: ['t1'] });
    engine.addPlugin('com.example.meters', { meters: [{ id: 'curnote' }] });
    const port = engine.port();
    const meter = '/sessions/abc/tracks/t1/effects/effect_0/meters/curnote';
    const early: Event[] = [];
    port.subscribe(meter, (e) => early.push(e));
    await setInsert(engine, port, 'com.example.meters');
    const late: Event[] = [];
    const other = engine.port();
    other.subscribe(meter, (e) => late.push(e));
    engine.setValue(meter, 'level', [45]);
    await engine.settled();
    expect(early).toEqual([]);
    expect(late.some((e) => e.path === `${meter}/level`)).toBe(true);
  });

  it('tells a plain subscription on a meters folder of meters added and removed, never of levels (fact 289)', async () => {
    const engine = new MockEngine();
    engine.addSession('abc', { tracks: ['t1'] });
    engine.addPlugin('com.example.meters', { meters: [{ id: 'curnote' }] });
    const port = engine.port();
    const folder = '/sessions/abc/tracks/t1/effects/effect_0/meters';
    const got: Event[] = [];
    port.subscribe(folder, (e) => got.push(e));
    await setInsert(engine, port, 'com.example.meters');
    expect(got.some((e) => e.path === `${folder}/curnote` && e.operation === 'added')).toBe(true);
    got.length = 0;
    engine.setValue(`${folder}/curnote`, 'level', [45]);
    await engine.settled();
    expect(got).toEqual([]);
    await setInsert(engine, port, '');
    expect(got.some((e) => e.path === `${folder}/curnote` && e.operation === 'removed')).toBe(true);
  });
});
