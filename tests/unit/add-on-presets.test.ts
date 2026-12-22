// luna.presets.addOn(id): an Add On's own presets, user and factory (facts 293-296).
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const ID = 'com.example.synth';

async function connected(factory = true) {
  const engine = new Luna.MockEngine();
  const factoryUids = engine.addAddOnPresets(ID, {
    name: 'Synth',
    factory: factory
      ? [
          { name: 'Init', data: { cutoff: 1 } },
          { name: 'Pad', folder: 'Keys', data: { cutoff: 0.4 } },
        ]
      : [],
  });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  return { engine, luna, factoryUids, presets: luna.presets.addOn(ID) };
}

const names = (presets: Luna.AddOnPresets) =>
  presets.list.items.map((p) => `${p.factory.value ? 'F' : 'U'}:${p.folder.value ? `${p.folder.value}/` : ''}${p.name.value}`).sort();

describe('luna.presets.addOn (facts 293-296)', () => {
  it('gives one object per id, with the Add On node props and its factory presets once watched', async () => {
    const { luna, presets } = await connected();
    expect(luna.presets.addOn(ID)).toBe(presets);
    await presets.watch().ready;
    expect(presets.addOnId).toBe(ID);
    expect(presets.installed.value).toBe(true);
    expect(presets.listed.value).toBe(true);
    expect(presets.userRoot.value).toMatch(/Presets\/Add Ons\/com\.example\.synth$/);
    expect(presets.factoryRoot.value).toMatch(/presets$/);
    expect(names(presets)).toEqual(['F:Init', 'F:Keys/Pad']);
  });

  it('saves, loads, updates and lists user presets, numbering a name already in its folder', async () => {
    const { luna, presets } = await connected();
    await presets.watch().ready;
    const warm = await presets.save('Warm', { cutoff: 0.2 }, { addOnVersion: '1.0.0' });
    expect(warm).toEqual({ uid: warm.uid, name: 'Warm', folder: '', factory: false, version: 1 });
    expect(warm.uid).toMatch(/^[0-9a-f]{32}$/);
    const again = await presets.save('Warm', { cutoff: 0.3 });
    expect(again.name).toBe('Warm 1');
    const inFolder = await presets.save('Warm', { cutoff: 0.5 }, { folder: 'Moods/Dark' });
    expect(inFolder).toMatchObject({ name: 'Warm', folder: 'Moods/Dark' });

    expect(await presets.loadPreset(warm.uid)).toEqual({ ...warm, data: { cutoff: 0.2 }, addOnVersion: '1.0.0' });
    const updated = await presets.update(warm.uid, { cutoff: 0.25 });
    expect(updated.version).toBe(2);
    expect((await presets.loadPreset<{ cutoff: number }>(warm.uid)).data.cutoff).toBe(0.25);

    await luna.settled();
    expect(names(presets)).toEqual(['F:Init', 'F:Keys/Pad', 'U:Moods/Dark/Warm', 'U:Warm', 'U:Warm 1']);
  });

  it('renames, moves and deletes user presets, and manages folders', async () => {
    const { luna, presets } = await connected();
    await presets.watch().ready;
    const a = await presets.save('A', 1);
    const b = await presets.save('B', 2);
    expect((await presets.rename(a.uid, 'B')).name).toBe('B 1');
    expect((await presets.move(b.uid, 'Live')).folder).toBe('Live');
    await presets.newFolder('Empty');
    await expect(presets.newFolder('Empty')).rejects.toMatchObject({ code: 'uasrv.invalid_value' });
    await presets.renameFolder('Live', 'Stage');
    await luna.settled();
    expect(names(presets)).toEqual(['F:Init', 'F:Keys/Pad', 'U:B 1', 'U:Stage/B']);
    // A preset keeps its uid through renames and moves, and the list shows the new name and
    // folder although LUNA sends each as a remove and an add (fact 296).
    expect(presets.list.items.find((p) => p.uid.value === b.uid)?.folder.value).toBe('Stage');
    expect(presets.list.items.find((p) => p.uid.value === a.uid)?.name.value).toBe('B 1');
    expect((await presets.loadPreset(b.uid)).folder).toBe('Stage');
    await presets.deleteFolder('Stage');
    await presets.delete(a.uid);
    await luna.settled();
    expect(names(presets)).toEqual(['F:Init', 'F:Keys/Pad']);
    await expect(presets.loadPreset(a.uid)).rejects.toMatchObject({ code: 'uasrv.invalid_object' });
  });

  it('loads factory presets but refuses to change them', async () => {
    const { presets, factoryUids } = await connected();
    const init = factoryUids[0]!;
    expect(await presets.loadPreset(init)).toMatchObject({ name: 'Init', factory: true, folder: '', data: { cutoff: 1 } });
    await expect(presets.update(init, { cutoff: 0 })).rejects.toMatchObject({ code: 'uasrv.read_only' });
    await expect(presets.rename(init, 'Mine')).rejects.toMatchObject({ code: 'uasrv.read_only' });
    await expect(presets.delete(init)).rejects.toMatchObject({ code: 'uasrv.read_only' });
  });

  it('imports presets with new uids and exports them with their data', async () => {
    const { luna, presets } = await connected();
    await presets.watch().ready;
    const added = await presets.import([{ name: 'X', data: { a: 1 } }, { name: 'X', data: { a: 2 }, addOnVersion: '0.9' }], { folder: 'Shared' });
    expect(added.map((p) => p.name)).toEqual(['X', 'X 1']);
    const all = await presets.export();
    expect(all.filter((p) => !p.factory).map((p) => [p.name, p.data, p.addOnVersion])).toEqual([
      ['X', { a: 1 }, ''],
      ['X 1', { a: 2 }, '0.9'],
    ]);
    expect(all.filter((p) => p.factory)).toHaveLength(2);
    expect((await presets.export([added[1]!.uid])).map((p) => p.name)).toEqual(['X 1']);
    await luna.settled();
    expect(names(presets)).toContain('U:Shared/X 1');
  });

  it('checks names, folders and data before asking LUNA', async () => {
    const { luna, presets } = await connected();
    const posted: string[] = [];
    const post = luna.raw.post.bind(luna.raw);
    luna.raw.post = (path, data) => { posted.push(path); return post(path, data); };
    for (const bad of ['', '.hidden', 'a/b', 'trail.', 'trail ', 'x'.repeat(129), 'c:d']) {
      await expect(presets.save(bad, 1)).rejects.toMatchObject({ code: 'out_of_range' });
    }
    await expect(presets.save('ok', 1, { folder: 'a/../b' })).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(presets.save('ok', undefined)).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(presets.save('ok', 'x'.repeat(Luna.MAX_ADD_ON_PRESET_BYTES))).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(presets.import([{ name: 'ok', data: 1 }, { name: '..', data: 1 }])).rejects.toMatchObject({ code: 'out_of_range' });
    expect(posted).toEqual([]);
    expect(() => luna.presets.addOn('a/b')).toThrow(Luna.Error);
  });

  it('answers uasrv.invalid_object for an id LUNA does not list', async () => {
    const { luna } = await connected();
    const nobody = luna.presets.addOn('com.example.nobody');
    await nobody.watch().ready;
    expect(nobody.listed.value).toBe(false);
    expect(nobody.list.items).toEqual([]);
    await expect(nobody.save('X', 1)).rejects.toMatchObject({ code: 'uasrv.invalid_object' });
  });

  it('keeps user presets when the Add On is uninstalled, and updates factory presets on reinstall', async () => {
    const { engine, luna, presets } = await connected();
    await presets.watch().ready;
    await presets.save('Mine', 1);
    engine.uninstallAddOnPresets(ID);
    await engine.settled();
    await luna.settled();
    expect(presets.installed.value).toBe(false);
    expect(names(presets)).toEqual(['U:Mine']);
    engine.addAddOnPresets(ID, { factory: [{ name: 'Init v2', data: 2 }] });
    await engine.settled();
    await luna.settled();
    expect(presets.installed.value).toBe(true);
    expect(names(presets)).toEqual(['F:Init v2', 'U:Mine']);
  });

  it('follows its id when LUNA stops listing it and lists it again (the same object throughout)', async () => {
    const { engine, luna, presets } = await connected();
    await presets.watch().ready;
    let listedChanges = 0;
    presets.listed.onChange(() => listedChanges++);
    // No user presets: uninstalling the Add On removes the id's node (fact 293).
    engine.uninstallAddOnPresets(ID);
    await engine.settled();
    await luna.settled();
    expect(presets.listed.value).toBe(false);
    expect(presets.installed.value).toBeUndefined();
    expect(presets.list.items).toEqual([]);
    expect(listedChanges).toBeGreaterThan(0);

    engine.addAddOnPresets(ID, { factory: [{ name: 'Reinstalled', data: 1 }] });
    await engine.settled();
    await luna.settled();
    await presets.list.membersReady();
    expect(luna.presets.addOn(ID)).toBe(presets);
    expect(presets.listed.value).toBe(true);
    expect(presets.installed.value).toBe(true);
    expect(names(presets)).toEqual(['F:Reinstalled']);
    expect((await presets.save('After', 1)).name).toBe('After');
  });

  it('follows presets another client saves', async () => {
    const { engine, presets } = await connected(false);
    await presets.watch().ready;
    const other = await Luna.connect({ port_: engine.port() });
    let changes = 0;
    presets.list.onChange(() => changes++);
    await other.presets.addOn(ID).save('From elsewhere', { z: 1 });
    await engine.settled();
    await presets.list.membersReady();
    expect(names(presets)).toEqual(['U:From elsewhere']);
    expect(changes).toBeGreaterThan(0);
  });

  it('reads every preset once without watching', async () => {
    const { presets } = await connected();
    await presets.save('Mine', 1, { folder: 'F' });
    const all = await presets.read();
    expect(all.map((p) => `${p.folder}|${p.name}|${p.factory}`).sort()).toEqual(['F|Mine|false', 'Keys|Pad|true', '|Init|true']);
  });
});
