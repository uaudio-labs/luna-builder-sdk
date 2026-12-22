/**
 * Live lane for Add On presets (facts 293-296). Needs a LUNA with Add On presets on 4718.
 * Works on the examples' `com.uaudio.builder.add-on-presets` when it is installed (its factory
 * presets are then checked too), else on `UA_LIVE_ADD_ON_ID`, else on the first installed Add
 * On LUNA lists. Everything is made in a folder of its own, which is deleted at the end.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const live = process.env['UA_LIVE'] === '1';
const EXAMPLES_ID = 'com.uaudio.builder.add-on-presets';
const FOLDER = `SDK live ${Date.now()}`;

describe.skipIf(!live)('live: Add On presets', () => {
  let luna: Luna.Client;
  let other: Luna.Client;
  let presets: Luna.AddOnPresets;

  beforeAll(async () => {
    luna = await Luna.connect();
    other = await Luna.connect();
    const listed = await luna.raw.get('/presets/add_ons?levels=1&flatvalue=1') as { children?: { path: string; properties?: { installed?: boolean } }[] };
    const ids = (listed.children ?? []).map((c) => c.path);
    const installed = (listed.children ?? []).filter((c) => c.properties?.installed === true).map((c) => c.path);
    const id = ids.includes(EXAMPLES_ID) ? EXAMPLES_ID : process.env['UA_LIVE_ADD_ON_ID'] ?? installed[0];
    if (!id) throw new Error('LUNA lists no installed Add On to keep presets for');
    presets = luna.presets.addOn(id);
    await presets.watch().ready;
  });

  afterAll(async () => {
    await presets?.deleteFolder(FOLDER).catch(() => undefined);
    luna?.close();
    other?.close();
  });

  it('lists the id with its roots', () => {
    expect(presets.listed.value).toBe(true);
    expect(presets.installed.value).toBe(true);
    expect(presets.userRoot.value).toMatch(new RegExp(`Presets[/\\\\]Add Ons[/\\\\]${presets.addOnId.replaceAll('.', '\\.')}$`));
  });

  it('saves, loads, updates, renames, moves, exports and deletes a user preset', async () => {
    const saved = await presets.save('Live', { gain: 3, list: [1, 2] }, { folder: FOLDER, addOnVersion: '9.9.9' });
    expect(saved).toMatchObject({ name: 'Live', folder: FOLDER, factory: false, version: 1 });
    expect(await presets.loadPreset(saved.uid)).toMatchObject({ data: { gain: 3, list: [1, 2] }, addOnVersion: '9.9.9' });

    const again = await presets.save('Live', 1, { folder: FOLDER });
    expect(again.name).toBe('Live 1');

    expect((await presets.update(saved.uid, { gain: 4 })).version).toBe(2);
    expect((await presets.rename(again.uid, 'Renamed')).name).toBe('Renamed');
    await presets.newFolder('Inner', FOLDER);
    expect((await presets.move(again.uid, `${FOLDER}/Inner`)).folder).toBe(`${FOLDER}/Inner`);

    await luna.settled();
    await presets.list.membersReady();
    const mine = presets.list.items.filter((p) => p.folder.value?.startsWith(FOLDER)).map((p) => `${p.folder.value}|${p.name.value}`).sort();
    expect(mine).toEqual([`${FOLDER}/Inner|Renamed`, `${FOLDER}|Live`]);

    const exported = await presets.export([saved.uid]);
    expect(exported).toHaveLength(1);
    expect(exported[0]).toMatchObject({ name: 'Live', data: { gain: 4 } });

    await presets.delete(saved.uid);
    await expect(presets.loadPreset(saved.uid)).rejects.toMatchObject({ code: 'uasrv.invalid_object' });
  });

  it('imports into a folder and checks every preset first', async () => {
    const added = await presets.import([{ name: 'A', data: 1 }, { name: 'A', data: 2 }], { folder: FOLDER });
    expect(added.map((p) => p.name)).toEqual(['A', 'A 1']);
    await expect(luna.raw.post(`/presets/add_ons/${presets.addOnId}/import`, { presets: [{ name: 'B', data: 1 }, { name: '..', data: 1 }], folder: FOLDER })).rejects.toMatchObject({ code: 'uasrv.invalid_value' });
    expect((await presets.read()).some((p) => p.name === 'B')).toBe(false);
  });

  it('refuses data over 1 MB and a write to a preset node', async () => {
    await expect(luna.raw.post(`/presets/add_ons/${presets.addOnId}/save`, { name: 'Big', folder: FOLDER, data: 'x'.repeat(1024 * 1024) })).rejects.toMatchObject({ code: 'uasrv.invalid_value' });
    const saved = await presets.save('Fixed', 1, { folder: FOLDER });
    await expect(luna.raw.set(`/presets/add_ons/${presets.addOnId}/presets/${saved.uid}/file_name`, '../Escaped.json')).rejects.toMatchObject({ code: 'uasrv.read_only' });
  });

  it('pushes a save by another client to a watching one', async () => {
    const seen = new Promise<void>((resolve) => {
      const off = presets.list.onChange(() => {
        if (presets.list.items.some((p) => p.name.value === 'From other')) { off(); resolve(); }
      });
    });
    await other.presets.addOn(presets.addOnId).save('From other', 1, { folder: FOLDER });
    await seen;
  });

  it('answers uasrv.invalid_object for an id LUNA does not list', async () => {
    const nobody = luna.presets.addOn(`com.example.sdk-live-nobody-${Date.now()}`);
    await nobody.watch().ready;
    expect(nobody.listed.value).toBe(false);
    await expect(nobody.save('X', 1)).rejects.toMatchObject({ code: 'uasrv.invalid_object' });
  });

  it('lists and loads the examples\' factory presets, read-only', async (ctx) => {
    if (presets.addOnId !== EXAMPLES_ID) ctx.skip();
    const factory = presets.list.items.filter((p) => p.factory.value).map((p) => `${p.folder.value ? `${p.folder.value}/` : ''}${p.name.value}`).sort();
    expect(factory).toEqual(['Bass/Pluck', 'Bass/Sub', 'Init', 'Leads/Bright', 'Warm Pad']);
    const sub = presets.list.items.find((p) => p.name.value === 'Sub')!;
    expect((await presets.loadPreset(sub.uid.value!)).data).toMatchObject({ wave: 'sine', cutoff: 400 });
    await expect(presets.update(sub.uid.value!, {})).rejects.toMatchObject({ code: 'uasrv.read_only' });
    await expect(presets.delete(sub.uid.value!)).rejects.toMatchObject({ code: 'uasrv.read_only' });
  });
});
