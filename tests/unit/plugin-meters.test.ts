import { describe, expect, it, vi } from 'vitest';
import { Luna } from '../../src/index';

async function tick(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0));
}

const METERS: Luna.MockPluginMeter[] = [
  { id: 'curnote', name: 'CurNote' },
  { id: 'devcents', name: 'Dev_cents' },
  { id: 'status' },
];
const OTHER: Luna.MockPluginMeter[] = [{ id: 'gain_reduction', name: 'Gain Reduction' }];
/** The same meter ids as METERS, with other names: a swap removes and adds each id in one flush. */
const TWIN: Luna.MockPluginMeter[] = [
  { id: 'curnote', name: 'Twin Note' },
  { id: 'devcents', name: 'Twin Cents' },
  { id: 'status', name: 'Twin Status' },
];

async function connected() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo' });
  engine.addPlugin('com.example.meters', { meters: METERS });
  engine.addPlugin('com.example.other', { meters: OTHER });
  engine.addPlugin('com.example.twin', { meters: TWIN });
  engine.addPlugin('com.example.none');
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  const slot = session.tracks.byId('Vocal')!.effects.byId('effect_0')!;
  const requests = (verb: string, under: string) => engine.requests.filter((r) => r.verb === verb && r.path.startsWith(under)).length;
  /** Let the engine's pushes land and the SDK act on them. */
  const flush = async () => {
    await engine.settled();
    await luna.settled();
  };
  return { engine, luna, session, slot, requests, flush };
}

const ids = (slot: Luna.Effect) => slot.meters.items.map((m) => m.id);

describe('Luna.Meters (plugin meters, facts 288-289)', () => {
  it('lists one Meter per plugin meter, by id, with its name and value', async () => {
    const { slot } = await connected();
    await slot.setPlugin('com.example.meters');
    await slot.meters.load();
    expect(ids(slot)).toEqual(['curnote', 'devcents', 'status']);
    const note = slot.meters.byId('curnote')!;
    expect(note.name.value).toBe('CurNote');
    expect(slot.meters.byId('status')!.name.value).toBe('status');
    expect(note.value).toBe(0);
    expect(slot.meters.get('curnote')).toBe(note);
  });

  it('passes raw values through unchanged, negative and above 1', async () => {
    const { engine, slot, flush } = await connected();
    await slot.setPlugin('com.example.meters');
    await slot.meters.load();
    const cents = slot.meters.get('devcents');
    const note = slot.meters.get('curnote');
    const stops = [cents.onChange(() => undefined), note.onChange(() => undefined)];
    engine.setValue(cents.path, 'level', [-12.5]);
    engine.setValue(note.path, 'level', [3.7]);
    await flush();
    expect(cents.value).toBe(-12.5);
    expect(note.value).toBe(3.7);
    for (const stop of stops) stop();
  });

  it('subscribes a meter once for its first listener and unsubscribes after the last', async () => {
    const { engine, slot, requests, flush } = await connected();
    await slot.setPlugin('com.example.meters');
    await slot.meters.load();
    const note = slot.meters.get('curnote');
    const before = requests('subscribe', note.path);
    let calls = 0;
    const a = note.onChange(() => calls++);
    const b = note.onChange(() => undefined);
    await tick();
    expect(requests('subscribe', note.path)).toBe(before + 1);
    engine.setValue(note.path, 'level', [45]);
    await flush();
    expect(calls).toBeGreaterThan(0);
    expect(note.value).toBe(45);
    a();
    await tick();
    expect(requests('unsubscribe', note.path)).toBe(0);
    b();
    await tick();
    expect(requests('unsubscribe', note.path)).toBe(1);
  });

  it('has the current value with no push, and reads again after a lapsed lease', async () => {
    const { engine, luna, slot, requests } = await connected();
    await slot.setPlugin('com.example.meters');
    const path = `${slot.path}/meters/status`;
    engine.setValue(path, 'level', [2]);
    await engine.settled();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const status = slot.meters.get('status');
      void status.value;
      await vi.advanceTimersByTimeAsync(10);
      await luna.settled();
      expect(status.value).toBe(2);
      const gets = requests('get', path);
      // The first use's re-read made the subscription again (one unsubscribe); the lapse adds one.
      const unsubs = requests('unsubscribe', path);
      await vi.advanceTimersByTimeAsync(Luna.Meter.READ_LEASE_MS + 100);
      expect(requests('unsubscribe', path)).toBe(unsubs + 1);
      void status.value;
      await vi.advanceTimersByTimeAsync(10);
      expect(requests('get', path)).toBeGreaterThan(gets);
    } finally {
      vi.useRealTimers();
    }
  });

  it('follows a swap, a clear and a re-insert', async () => {
    const { luna, slot } = await connected();
    await slot.setPlugin('com.example.meters');
    await slot.meters.load();
    const old = slot.meters.byId('curnote')!;
    let changes = 0;
    const stop = slot.meters.onChange(() => changes++);
    await slot.setPlugin('com.example.other');
    await Luna.settle(() => ids(slot).join() === 'gain_reduction', 'meters follow the swap');
    expect(old.disposed).toBe(true);
    expect(changes).toBeGreaterThan(0);
    await slot.clear();
    await Luna.settle(() => slot.meters.items.length === 0, 'meters empty after clear');
    await slot.setPlugin('com.example.meters');
    await Luna.settle(() => slot.meters.items.length === 3, 'meters back after re-insert');
    await luna.settled();
    expect(slot.meters.byId('curnote')).not.toBe(old);
    stop();
  });

  it('is empty for an empty slot and for a plugin with no meters', async () => {
    const { slot } = await connected();
    await slot.meters.load();
    expect(slot.meters.items.length).toBe(0);
    expect(slot.meters.get('curnote').value).toBeUndefined();
    await slot.setPlugin('com.example.none');
    await slot.meters.reload();
    expect(slot.meters.items.length).toBe(0);
  });

  it('subscribes nothing under meters until observed, then one plain folder subscription follows the plugin', async () => {
    const { engine, luna, session, slot } = await connected();
    await session.ready();
    const subs = () => engine.requests.filter((r) => r.verb === 'subscribe' && r.path.includes('/effects/') && r.path.includes('/meters')).map((r) => r.path);
    await slot.setPlugin('com.example.meters');
    await luna.settled();
    expect(subs()).toEqual([]);
    void slot.meters.items;   // first use: subscribes to the folder and reads it
    await luna.settled();
    await Luna.settle(() => ids(slot).length === 3, 'listed after the first read');
    expect(subs()).toEqual([`${slot.path}/meters`]);   // plain: no recursive, no per-meter subscription
    const reads = () => engine.requests.filter((r) => r.verb === 'get' && r.path.startsWith(`${slot.path}/meters`) && !r.path.slice(`${slot.path}/meters`.length).startsWith('/')).length;
    const readsBefore = reads();
    await slot.setPlugin('com.example.other');
    await Luna.settle(() => ids(slot).join() === 'gain_reduction', 'follows the swap by subscription');
    expect(reads()).toBe(readsBefore);   // no re-read of the folder: the adds and removes were pushed
  });

  it.each([
    ['onAnyChange', (slot: Luna.Effect) => slot.meters.onAnyChange(() => undefined, { props: ['level'] })],
    ['value', (slot: Luna.Effect) => void slot.meters.value],
  ])('subscribes the folder when %s is the first use', async (_name, use) => {
    const { engine, luna, slot } = await connected();
    const folderSubs = () => engine.requests.filter((r) => r.verb === 'subscribe' && r.path === `${slot.path}/meters`).length;
    await slot.setPlugin('com.example.meters');
    await luna.settled();
    expect(folderSubs()).toBe(0);
    const stop = use(slot);
    await luna.settled();
    expect(folderSubs()).toBe(1);
    await Luna.settle(() => ids(slot).length === 3, 'listed after the first use');
    stop?.();
  });

  it('releases the folder subscription when the slot is released', async () => {
    const { engine, luna, slot } = await connected();
    await slot.setPlugin('com.example.meters');
    await slot.meters.load();
    await luna.settled();
    slot.dispose();
    await luna.settled();
    expect(engine.requests.some((r) => r.verb === 'unsubscribe' && r.path === `${slot.path}/meters`)).toBe(true);
  });

  it('revives a handle subscribed before the insert, disposes it on clear, and hands out a live one after', async () => {
    const { engine, luna, slot, flush } = await connected();
    const early = slot.meters.get('curnote');
    let calls = 0;
    const stop = early.onChange(() => calls++);
    await tick();
    await slot.setPlugin('com.example.meters');
    await Luna.settle(() => ids(slot).includes('curnote'), 'listed after the insert');
    await luna.settled();
    expect(slot.meters.byId('curnote')).toBe(early);
    engine.setValue(early.path, 'level', [40]);
    await flush();
    // Delivered only because the list's re-read subscribed it again: LUNA refused the first.
    expect(calls).toBeGreaterThan(0);
    expect(early.value).toBe(40);
    await slot.clear();
    await Luna.settle(() => slot.meters.items.length === 0, 'empty after clear');
    expect(early.disposed).toBe(true);
    stop();
    await slot.setPlugin('com.example.meters');
    await Luna.settle(() => ids(slot).includes('curnote'), 'back after re-insert');
    const fresh = slot.meters.get('curnote');
    expect(fresh).not.toBe(early);
    let freshCalls = 0;
    const stopFresh = fresh.onChange(() => freshCalls++);
    await tick();
    engine.setValue(fresh.path, 'level', [41]);
    await flush();
    expect(freshCalls).toBeGreaterThan(0);
    stopFresh();
  });

  it('keeps onAnyChange firing across a swap', async () => {
    const { engine, luna, slot, flush } = await connected();
    await slot.setPlugin('com.example.meters');
    await slot.meters.load();
    let draws = 0;
    const stop = slot.meters.onAnyChange(() => draws++, { props: ['level'] });
    engine.setValue(`${slot.path}/meters/curnote`, 'level', [45]);
    await flush();
    await tick();
    const afterFirst = draws;
    expect(afterFirst).toBeGreaterThan(0);
    await slot.setPlugin('com.example.other');
    await Luna.settle(() => ids(slot).join() === 'gain_reduction', 'swap');
    await luna.settled();
    await tick();
    const afterSwap = draws;
    engine.setValue(`${slot.path}/meters/gain_reduction`, 'level', [-6]);
    await flush();
    await tick();
    expect(draws).toBeGreaterThan(afterSwap);
    expect(slot.meters.byId('gain_reduction')!.value).toBe(-6);
    stop();
  });

  it('follows a swap to a plug-in with the same meter ids: a new Meter per id, and it moves (fact 289)', async () => {
    const { engine, luna, slot, flush } = await connected();
    await slot.setPlugin('com.example.meters');
    await slot.meters.load();
    let draws = 0;
    const stop = slot.meters.onAnyChange(() => draws++, { props: ['level'] });
    engine.setValue(`${slot.path}/meters/curnote`, 'level', [-1]);
    await flush();
    const before = slot.meters.byId('curnote')!;
    expect(before.value).toBe(-1);
    await slot.setPlugin('com.example.twin');
    await Luna.settle(() => slot.meters.byId('curnote')?.name.value === 'Twin Note', "the twin's meters listed and read");
    await luna.settled();
    await tick();
    const after = slot.meters.byId('curnote')!;
    expect(after).not.toBe(before);
    expect(before.disposed).toBe(true);
    const drawsBefore = draws;
    engine.setValue(after.path, 'level', [-9]);
    await flush();
    await tick();
    expect(after.value).toBe(-9);
    expect(draws).toBeGreaterThan(drawsBefore);
    stop();
  });

  it('follows one meter with one subscription across a same-id swap, a clear and a re-insert (the single-meter pattern)', async () => {
    const { engine, luna, slot, requests, flush } = await connected();
    await slot.setPlugin('com.example.meters');
    // The pattern Effect.meters documents: the list's onChange rebinds one meter's onChange.
    await slot.meters.load();
    let meter: Luna.Meter | undefined;
    let off: (() => void) | undefined;
    const shown: Array<number | undefined> = [];
    const draw = () => shown.push(meter?.value);
    const bind = () => {
      if (slot.meters.byId('curnote') === meter) return;
      off?.();
      meter = slot.meters.byId('curnote');
      off = meter?.onChange(draw);
      draw();
    };
    const stopList = slot.meters.onChange(bind);
    bind();
    const meterPath = (id: string) => `${slot.path}/meters/${id}`;
    const others = () => requests('subscribe', meterPath('devcents')) + requests('subscribe', meterPath('status'));

    engine.setValue(meterPath('curnote'), 'level', [-1]);
    await flush();
    await tick();
    expect(shown.at(-1)).toBe(-1);
    const first = meter!;

    await slot.setPlugin('com.example.twin'); // the same meter ids, removed and added in one flush
    await Luna.settle(() => slot.meters.byId('curnote')?.name.value === 'Twin Note', "the twin's meters listed and read");
    await luna.settled();
    await tick();
    expect(meter).not.toBe(first);
    expect(first.disposed).toBe(true);
    engine.setValue(meterPath('curnote'), 'level', [-9]);
    await flush();
    await tick();
    expect(shown.at(-1)).toBe(-9);

    await slot.clear();
    await Luna.settle(() => slot.meters.items.length === 0, 'meters empty after clear');
    await tick();
    expect(meter).toBeUndefined();
    expect(shown.at(-1)).toBeUndefined();

    await slot.setPlugin('com.example.meters');
    await Luna.settle(() => !!slot.meters.byId('curnote'), 'curnote back after re-insert');
    await luna.settled();
    await tick();
    engine.setValue(meterPath('curnote'), 'level', [7]);
    await flush();
    await tick();
    expect(shown.at(-1)).toBe(7);
    // Only the followed meter was ever subscribed; onAnyChange with level would hold all three.
    expect(requests('subscribe', meterPath('curnote'))).toBeGreaterThan(0);
    expect(others()).toBe(0);
    stopList();
    off?.();
  });

  it("reads a meter afresh after a removal it missed: session.ready() read the old plug-in's", async () => {
    const engine = new Luna.MockEngine();
    engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo' });
    engine.addPlugin('com.example.meters', { meters: METERS });
    engine.addPlugin('com.example.twin', { meters: TWIN });
    const raw = engine.port();
    const insert = async (pluginId: string) => {
      await raw.post('/sessions/abc/set_inserts', { session_uid: 'abc', channel_uid: 'Vocal', inserts: [{ insert_type: 'effect_0', plugin_id: pluginId }] });
      await engine.settled();
    };
    await insert('com.example.meters');
    const slotPath = '/sessions/abc/tracks/Vocal/effects/effect_0';
    engine.setValue(`${slotPath}/meters/curnote`, 'level', [7]);
    const luna = await Luna.connect({ port_: engine.port() });
    const session = await luna.session();
    await session.ready(); // reads the slot's meters; the session's subscription leaves them out after (fact 262)
    await insert(''); // a clear this page is not told of
    const slot = session.tracks.byId('Vocal')!.effects.byId('effect_0')!;
    await slot.meters.load();
    expect(ids(slot)).toEqual([]);
    await insert('com.example.twin');
    await Luna.settle(() => ids(slot).length === 3, "the twin's meters listed");
    await luna.settled();
    const note = slot.meters.byId('curnote')!;
    expect(note.name.value).toBe('Twin Note');
    expect(note.value).toBe(0);
  });

  it('subscribes the folder again when load() is retried after a failed first read', async () => {
    const { engine, slot } = await connected();
    const folder = `${slot.path}/meters`;
    engine.fail(folder, 'uasrv.timeout', 2); // the folder's subscribe and its read
    await expect(slot.meters.load()).rejects.toThrow();
    await slot.meters.load();
    await slot.setPlugin('com.example.meters');
    await Luna.settle(() => ids(slot).length === 3, 'listed after the insert');
    expect(engine.requests.filter((r) => r.verb === 'subscribe' && r.path === folder).length).toBe(2);
  });

  it('reads the folder once for a first reload(), and again for each later one', async () => {
    const { engine, luna, slot } = await connected();
    await slot.setPlugin('com.example.meters');
    await luna.settled();
    const folderReads = () => engine.requests.filter((r) => r.verb === 'get' && r.path.split('?')[0] === `${slot.path}/meters`).length;
    const before = folderReads();
    await slot.meters.reload();
    expect(folderReads()).toBe(before + 1);
    expect(ids(slot)).toEqual(['curnote', 'devcents', 'status']);
    await slot.meters.reload();
    expect(folderReads()).toBe(before + 2);
  });

  it('subscribes nothing for meters first read after the slot was released', async () => {
    const { engine, luna, slot } = await connected();
    await slot.setPlugin('com.example.meters');
    await luna.settled();
    slot.dispose();
    void slot.meters.items;
    await slot.meters.load().catch(() => undefined);
    await luna.settled();
    expect(engine.requests.some((r) => r.verb === 'subscribe' && r.path.startsWith(`${slot.path}/meters`))).toBe(false);
  });

  it('carries the meters when a plugin is moved or copied (mock guess, fact 289)', async () => {
    const { session, slot } = await connected();
    await slot.setPlugin('com.example.meters');
    await slot.meters.load();
    const track = session.tracks.byId('Vocal')!;
    const copy = track.effects.byId('effect_2')!;
    await slot.copyTo(copy);
    await Luna.settle(() => copy.meters.items.map((m) => m.id).join() === 'curnote,devcents,status', 'copy lists the meters');
    expect(ids(slot)).toEqual(['curnote', 'devcents', 'status']);
    const moved = track.effects.byId('effect_5')!;
    await slot.moveTo(moved);
    await Luna.settle(() => moved.meters.items.length === 3 && slot.meters.items.length === 0, 'move carries the meters and empties the source');
  });
});
