/**
 * Plugin inserts and transactions (GitHub issue #17): inserting inside a batch transaction,
 * session.insertPlugins(), a transaction left open by a page that went away, and an effect's
 * controls following its plugin.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Luna } from '../../src/index';

const PLUGIN = 'com.uaudio.uadx.1176';

async function connected(options: Luna.MockEngineOptions = { holdBatchPushes: true }) {
  const engine = new Luna.MockEngine(options);
  engine.addSession('abc', { tracks: ['Vocal', 'Bass'], name: 'Demo' });
  engine.addPlugin(PLUGIN, { name: '1176' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  const vocal = session.tracks.byId('Vocal')!;
  const bass = session.tracks.byId('Bass')!;
  await vocal.effects.load();
  await bass.effects.load();
  return { engine, luna, session, vocal, bass };
}

const posts = (engine: Luna.MockEngine, command: string) => engine.requests.filter((r) => r.verb === 'post' && r.path.endsWith(`/${command}`));

describe('MockEngine holdBatchPushes (fact 74)', () => {
  it('holds a session push inside a batch and delivers it at the commit', async () => {
    const { engine, luna, session, vocal } = await connected();
    // A second client sees the push; the writer's own cell moves at once.
    const other = await Luna.connect({ port_: engine.port() });
    const watcher = await other.session();
    await watcher.ready();
    const seen = watcher.tracks.byId('Vocal')!;
    await session.transaction('Rename', async () => {
      await vocal.name.set('Lead');
      await engine.settled();
      expect(seen.name.value).toBe('Vocal');
    });
    await engine.settled();
    expect(seen.name.value).toBe('Lead');
    await other.close();
    await luna.close();
  });
});

describe('Channel.insert and Effect.setPlugin inside a batch transaction', () => {
  it('resolves on the reply without waiting, and the slot loads after the commit', async () => {
    const { engine, luna, session, vocal } = await connected();
    let slot: Luna.Effect | undefined;
    await session.transaction('Insert', async () => {
      slot = await vocal.insert(PLUGIN, { timeoutMs: 200 });
      expect(slot?.loaded.value).toBe(false); // held until the commit
    });
    expect(engine.transactions).toEqual(['begin', 'commit']);
    await slot!.waitForPlugin(1000, PLUGIN);
    expect(slot!.loaded.value).toBe(true);
    await luna.close();
  });

  it('still takes a slot name as the second argument', async () => {
    const { luna, vocal } = await connected();
    const slot = await vocal.insert(PLUGIN, 'effect_2');
    expect(slot?.id).toBe('effect_2');
    expect(slot?.loaded.value).toBe(true);
    await luna.close();
  });

  it('refuses wait: true inside a batch before sending anything', async () => {
    const { engine, luna, session, vocal } = await connected();
    const slot = vocal.effectSlots[0]!;
    await expect(session.transaction('Insert', () => slot.setPlugin(PLUGIN, { wait: true }))).rejects.toMatchObject({ code: 'unavailable' });
    expect(posts(engine, 'set_inserts')).toHaveLength(0);
    expect(engine.transactions).toEqual(['begin', 'abort']);
    await luna.close();
  });
});

describe('Session.insertPlugins', () => {
  it('inserts on several channels as one undo step and resolves once all have loaded', async () => {
    const { engine, luna, session, vocal, bass } = await connected();
    const slots = await session.insertPlugins([
      { channel: vocal, pluginId: PLUGIN },
      { channel: vocal, pluginId: PLUGIN },
      { channel: bass, pluginId: PLUGIN, slot: 'effect_3' },
    ]);
    expect(slots.map((s) => s.path.replace(/^.*tracks\//, ''))).toEqual(['Vocal/effects/effect_0', 'Vocal/effects/effect_1', 'Bass/effects/effect_3']);
    expect(slots.every((s) => s.loaded.value)).toBe(true);
    expect(engine.transactions).toEqual(['begin', 'commit']);
    expect(posts(engine, 'set_inserts')).toHaveLength(3);
    await luna.close();
  });

  it('rejects with the plugin error after the commit when a plugin does not load', async () => {
    const { engine, luna, session, vocal, bass } = await connected();
    await expect(
      session.insertPlugins([
        { channel: vocal, pluginId: PLUGIN },
        { channel: bass, pluginId: 'com.nope.nothing' },
      ]),
    ).rejects.toMatchObject({ code: 'mixer.missing_plug-in' });
    expect(engine.transactions).toEqual(['begin', 'commit']);
    expect(vocal.effectSlots[0]!.loaded.value).toBe(true);
    await luna.close();
  });

  it('sends nothing when a channel has no free slot or two entries share one', async () => {
    const { engine, luna, session, vocal } = await connected();
    await expect(session.insertPlugins([{ channel: vocal, pluginId: PLUGIN, slot: 'effect_99' }])).rejects.toMatchObject({ code: 'unavailable' });
    await expect(
      session.insertPlugins([
        { channel: vocal, pluginId: PLUGIN, slot: 'effect_1' },
        { channel: vocal, pluginId: PLUGIN, slot: 'effect_1' },
      ]),
    ).rejects.toMatchObject({ code: 'invalid_slot' });
    expect(engine.transactions).toEqual([]);
    expect(posts(engine, 'set_inserts')).toHaveLength(0);
    await luna.close();
  });

  it('joins a transaction already open and resolves without waiting', async () => {
    const { engine, luna, session, vocal } = await connected();
    await session.transaction('Mine', async () => {
      const [slot] = await session.insertPlugins([{ channel: vocal, pluginId: PLUGIN }], { timeoutMs: 100 });
      expect(slot!.loaded.value).toBe(false);
    });
    expect(engine.transactions).toEqual(['begin', 'commit']);
    await luna.close();
  });
});

describe('A transaction left open (fact 249)', () => {
  const g = globalThis as { addEventListener?: unknown; removeEventListener?: unknown };
  const saved = [g.addEventListener, g.removeEventListener];
  afterEach(() => {
    [g.addEventListener, g.removeEventListener] = saved;
  });

  it('stays open in LUNA when the client that began it disconnects', async () => {
    const { engine, luna, session } = await connected();
    const other = await Luna.connect({ port_: engine.port() });
    await other.raw.post('/sessions/abc/begin_transaction', { session_uid: 'abc', name: 'Gone', is_continuous: false });
    await other.close();
    expect(engine.transactionsOpen('abc')).toBe(1);
    // abortTransaction() recovers it, and says so; a second call finds nothing open.
    await expect(session.abortTransaction()).resolves.toBe(true);
    await expect(session.abortTransaction()).resolves.toBe(false);
    expect(engine.transactionsOpen('abc')).toBe(0);
    await luna.close();
  });

  it('is aborted when the page goes away mid-transaction', async () => {
    const target = new EventTarget();
    g.addEventListener = target.addEventListener.bind(target);
    g.removeEventListener = target.removeEventListener.bind(target);
    const { engine, luna, session, vocal } = await connected();
    let release!: () => void;
    const running = session.transaction('Slow', async () => {
      await vocal.name.set('Lead');
      await new Promise<void>((r) => (release = r));
    });
    await vi.waitFor(() => expect(engine.transactionsOpen('abc')).toBe(1));
    target.dispatchEvent(new Event('pagehide'));
    await vi.waitFor(() => expect(engine.transactionsOpen('abc')).toBe(0));
    expect(session.batching).toBe(false);
    expect(engine.transactions).toEqual(['begin', 'abort']);
    release();
    await running.catch(() => undefined);
    await luna.close();
  });

  it('leaves no pagehide listener behind once the transaction ends', async () => {
    const target = new EventTarget();
    g.addEventListener = target.addEventListener.bind(target);
    g.removeEventListener = target.removeEventListener.bind(target);
    const { engine, luna, session } = await connected();
    await session.transaction('Quick', async () => undefined);
    target.dispatchEvent(new Event('pagehide'));
    await engine.settled();
    expect(engine.transactions).toEqual(['begin', 'commit']);
    await luna.close();
  });
});

describe('A load waits for its parameters (fact 287)', () => {
  const initialized = (slot: Luna.Effect) => slot.controls.items.filter((c) => c.initialized.value === true).length;

  it('insert() resolves with every parameter initialized, though the engine initializes them after the instance id', async () => {
    const { vocal } = await connected();
    const slot = (await vocal.insert(PLUGIN))!;
    expect(slot.loaded.value).toBe(true);
    expect(slot.params.map((p) => p.id)).toEqual(['bypass', 'input']);
  });

  it('the mock, like the engine, reports the instance id before the parameters are initialized', async () => {
    const { engine, luna, vocal } = await connected();
    const slot = vocal.effectSlots[0]!;
    const seen: string[] = [];
    const off = luna.store.onEvent((e) => {
      if (e.path === `${slot.path}/external_sdk_instance_id` && e.data !== null) seen.push('instance');
      else if (e.path.startsWith(`${slot.path}/controls/`) && e.path.endsWith('/initialized') && e.data === true) seen.push('initialized');
    });
    await slot.setPlugin(PLUGIN, { wait: false });
    await engine.settled();
    off();
    // Each push can reach the Store through more than one watch: compare first occurrences.
    expect(seen.indexOf('instance')).toBeGreaterThanOrEqual(0);
    expect(seen.indexOf('instance')).toBeLessThan(seen.indexOf('initialized'));
    expect(initialized(slot)).toBe(2);
  });

  it('waitForPlugin() after a batch commit waits for the parameters of the load it sent', async () => {
    const { session, vocal, bass } = await connected();
    const slots = await session.insertPlugins([{ channel: vocal, pluginId: PLUGIN }, { channel: bass, pluginId: PLUGIN }], { name: 'Two' });
    for (const slot of slots) expect(slot.params).toHaveLength(2);
  });

  it('does not wait for leftovers in a slot that held another plugin (fact 86), and resolves when a load announces no parameters', async () => {
    const { engine, luna, vocal } = await connected();
    engine.addPlugin('com.example.other', { name: 'Other' });
    const slot = (await vocal.insert(PLUGIN))!;
    await slot.clear();
    await engine.settled();
    // The mock's load reuses the leftovers' nodes and announces no add: nothing to wait for.
    await slot.setPlugin('com.example.other', { timeoutMs: 1_000 });
    expect(slot.loaded.value).toBe(true);
    await engine.settled();
    await luna.settled();
    await slot.controls.load();
    expect(slot.params).toHaveLength(2);
  });

  it('a failed load does not wait for parameters', async () => {
    const { vocal } = await connected();
    await expect(vocal.insert('com.example.missing')).rejects.toMatchObject({ code: 'mixer.missing_plug-in' });
  });
});

describe('Effect.controls follows the plugin (fact 250)', () => {
  it('reads the controls again when the plugin changes, once they were loaded', async () => {
    const { engine, luna, session, vocal } = await connected({});
    const slot = vocal.effectSlots[0]!;
    const reads = () => engine.requests.filter((r) => r.verb === 'get' && r.path.startsWith(`${slot.path}/controls`)).length;
    await slot.setPlugin(PLUGIN);
    expect(reads()).toBe(0); // not loaded: nothing to follow
    await slot.controls.load();
    expect(slot.params.length).toBeGreaterThan(0);
    const before = reads();
    await slot.clear();
    await engine.settled();
    await luna.settled();
    await vi.waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(slot.params).toHaveLength(0);
    const afterClear = reads();
    await slot.setPlugin(PLUGIN);
    await vi.waitFor(() => expect(reads()).toBeGreaterThan(afterClear));
    await luna.settled();
    expect(slot.params.length).toBeGreaterThan(0);
    void session;
    await luna.close();
  });
});

describe('MockEngine track slots by track type (fact 259)', () => {
  const effects = Array.from({ length: 8 }, (_, i) => `effect_${i}`);

  it('gives an instrument track a MIDI effect and an instrument slot and no record FX', async () => {
    const { engine, session } = await connected({});
    const [track] = await session.newTrack({ trackType: 'instrument', stemFormat: 'stereo' });
    await track!.effects.load();
    expect(track!.effects.items.map((e) => e.id)).toEqual(['midi_0', 'instrument', 'tape', 'console', 'reserved_0', ...effects, 'sidechain_filter']);
    expect(engine.children(`${track!.path}/effects`)).not.toContain('record_fx_0');
  });

  it('loads an instrument into the instrument slot', async () => {
    const SYNTH = 'uaudio_shape';
    const { engine, session } = await connected({});
    engine.addPlugin(SYNTH, { name: 'Shape', effectType: 'instrument' });
    const [track] = await session.newTrack({ trackType: 'instrument', stemFormat: 'stereo' });
    const slot = await track!.insert(SYNTH, 'instrument');
    expect(slot?.id).toBe('instrument');
    expect(engine.value(`${track!.path}/effects/instrument`, 'plugin_id')).toBe(SYNTH);
  });

  it('keeps the audio track layout', async () => {
    const { vocal } = await connected({});
    expect(vocal.effects.items.map((e) => e.id)).toEqual(['tape', 'console', 'reserved_0', ...effects, 'sidechain_filter', 'record_fx_0', 'record_fx_1', 'record_fx_2', 'record_fx_3']);
  });
});
