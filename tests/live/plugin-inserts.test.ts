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
