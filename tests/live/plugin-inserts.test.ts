/**
 * Live lane for plugin inserts and transactions (facts 249-250). Needs LUNA on 4718 with a
 * session open. Makes two temporary audio tracks, inserts a plugin on both through
 * `session.insertPlugins()`, undoes and redoes the inserts, leaves a transaction open from a
 * client that disconnects, and deletes the tracks afterwards; the undo entries remain.
 * `UA_LIVE_PLUGIN` names the plugin (default Apple's AUDelay, which every Mac has).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const live = process.env['UA_LIVE'] === '1';
const PLUGIN = process.env['UA_LIVE_PLUGIN'] ?? 'com.appl.au.aufx_dely';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!live)('live: plugin inserts and transactions', () => {
  let luna: Luna.Client;
  let session: Luna.Session;
  let made: string[] = [];

  beforeAll(async () => {
    luna = await Luna.connect({ requestTimeoutMs: 20_000 });
    session = await luna.session();
    await session.ready();
    made = (await session.newTrack({ name: 'sdk-live-inserts', trackType: 'audio', stemFormat: 'stereo', count: 2 })).map((t) => t.id);
    await Luna.settle(() => made.every((id) => session.tracks.byId(id)?.name.value !== undefined), 'temporary tracks');
  }, 60_000);

  afterAll(async () => {
    await session?.abortTransaction().catch(() => undefined);
    if (made.length) await session.deleteTracks(made).catch(() => undefined);
    await luna?.close();
  });

  it('inserts on two tracks as one undo step and waits after the commit (fact 74)', async () => {
    const tracks = made.map((id) => session.tracks.byId(id)!);
    const slots = await session.insertPlugins(tracks.map((channel) => ({ channel, pluginId: PLUGIN })), { name: 'SDK live inserts' });
    expect(slots.every((s) => s.loaded.value)).toBe(true);
    await Promise.all(slots.map((s) => s.controls.load()));
    expect(slots.every((s) => s.params.length > 0)).toBe(true);

    // One undo removes both; the parameters follow without a manual reload (fact 250).
    await session.undo();
    await Luna.settle(() => slots.every((s) => s.isEmpty), 'undo the inserts');
    await Luna.settle(() => slots.every((s) => s.params.length === 0), 'parameters gone after undo');
    await session.redo();
    await Luna.settle(() => slots.every((s) => s.loaded.value), 'redo the inserts');
    await Luna.settle(() => slots.every((s) => s.params.length > 0), 'parameters back after redo');
  }, 60_000);

  it('keeps a transaction open after its client disconnects, and abortTransaction() ends it (fact 249)', async () => {
    const other = await Luna.connect({ requestTimeoutMs: 8000 });
    await other.raw.post(`/sessions/${session.uid}/begin_transaction`, { session_uid: session.uid, name: 'sdk-live-left-open', is_continuous: false });
    await other.close();
    await wait(2000);
    await expect(session.abortTransaction()).resolves.toBe(true);
    await expect(session.abortTransaction()).resolves.toBe(false);
  }, 30_000);
});

/**
 * Fact 265: a load's outcome is its own, a failed one leaves the slot empty, the instrument
 * slot takes only instruments, and the catalog name is stored. Makes a mono audio track and an
 * instrument track, and deletes them afterwards. Uses Apple AUs every Mac has: AUMatrixReverb
 * and AUSpatialMixer are stereo-only, so they fail on the mono track.
 */
describe.skipIf(!live)('live: setPlugin outcomes (fact 265)', () => {
  const STEREO_ONLY = ['com.appl.au.aufx_mrev', 'com.appl.au.aumx_3dem'];
  const MISMATCH = 'mixer.audio_unit_channel_format_mismatch';
  const SWAP_PAUSE_MS = 2000;
  let luna: Luna.Client;
  let session: Luna.Session;
  let fx: Luna.Effect;
  let instrument: Luna.Effect;
  const made: string[] = [];

  beforeAll(async () => {
    luna = await Luna.connect({ requestTimeoutMs: 20_000 });
    session = await luna.session();
    await session.ready();
    const [mono] = await session.newTrack({ name: 'sdk-live-outcomes', trackType: 'audio', stemFormat: 'mono' });
    const [keys] = await session.newTrack({ name: 'sdk-live-outcomes', trackType: 'instrument', stemFormat: 'stereo' });
    made.push(mono!.id, keys!.id);
    await Luna.settle(() => made.every((id) => session.tracks.byId(id)?.name.value !== undefined), 'temporary tracks');
    fx = session.tracks.byId(mono!.id)!.effects.byId('effect_0')!;
    instrument = session.tracks.byId(keys!.id)!.effects.byId('instrument')!;
  }, 60_000);

  afterAll(async () => {
    if (made.length) await session.deleteTracks(made).catch(() => undefined);
    await luna?.close();
  });

  it('loads after a failure, rejects a failure over a loaded plugin, and leaves a failed slot empty', async () => {
    await expect(fx.setPlugin(STEREO_ONLY[0]!)).rejects.toMatchObject({ code: MISMATCH });
    await Luna.settle(() => fx.isEmpty, 'failed slot cleared');
    await expect(fx.setPlugin(STEREO_ONLY[0]!, { wait: false })).resolves.toBeDefined();
    await Luna.settle(() => fx.pluginError.value === MISMATCH, 'failure left in place without waiting');
    await expect(fx.setPlugin(STEREO_ONLY[1]!)).rejects.toMatchObject({ code: MISMATCH });
    await fx.setPlugin(PLUGIN);
    expect(fx.loaded.value).toBe(true);
    // A swap that loads resolves on the new instance (LUNA pushes null, then a new id). LUNA
    // can crash when loaded plugins are swapped back to back (fact 265), so pause between.
    const first = fx.instanceId.value;
    await wait(SWAP_PAUSE_MS);
    await fx.setPlugin('com.appl.au.aufx_rvb2');
    expect(fx.instanceId.value).not.toBe(first);
    await wait(SWAP_PAUSE_MS);
    await fx.setPlugin(PLUGIN);
    await wait(SWAP_PAUSE_MS);
    await expect(fx.setPlugin(STEREO_ONLY[0]!)).rejects.toMatchObject({ code: MISMATCH });
    await Luna.settle(() => fx.isEmpty, 'failed slot cleared after a loaded plugin');
    await fx.setPlugin('com.appl.au.aufx_rvb2');
    expect(fx.loaded.value).toBe(true);
    await Luna.settle(() => Boolean(fx.pluginName.value), 'effect name stored');
  }, 60_000);

  it('refuses an effect in the instrument slot and names the instrument it loads', async () => {
    await expect(instrument.setPlugin(PLUGIN)).rejects.toMatchObject({ code: 'invalid_slot' });
    expect(instrument.isEmpty).toBe(true);
    await instrument.setPlugin('com.appl.au.aumu_dls ');
    expect(instrument.loaded.value).toBe(true);
    await Luna.settle(() => instrument.pluginName.value === 'DLSMusicDevice', 'instrument name stored');
  }, 60_000);
});
