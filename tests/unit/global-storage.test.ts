// luna.storage.context(): global storage, kept in LUNA's preferences (facts 232, 267).
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

async function connected() {
  const engine = new Luna.MockEngine();
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  return { engine, luna };
}

describe('luna.storage.context (facts 232, 267)', () => {
  it('stores, reads and removes JSON values under /preferences/<context>, writing them through at once', async () => {
    const { engine, luna } = await connected();
    const store = luna.storage.context('com.example.my-add-on');
    expect(store).toBeInstanceOf(Luna.GlobalStorageContext);
    expect(store.name).toBe('com.example.my-add-on');
    expect(await store.get('presets')).toBeUndefined();
    await store.set('presets', [{ name: 'Warm', gain: 3 }]);
    expect(await store.get('presets')).toEqual([{ name: 'Warm', gain: 3 }]);
    expect(engine.preferenceFiles.get('com.example.my-add-on')).toEqual({ presets: [{ name: 'Warm', gain: 3 }] });
    await store.remove('presets');
    expect(await store.get('presets')).toBeUndefined();
    expect(engine.preferenceFiles.get('com.example.my-add-on')).toEqual({ presets: null });
    await store.set('presets', 1);
    await store.set('presets', undefined);
    expect(await store.get('presets')).toBeUndefined();
  });

  it('reads values an earlier run of the Add On left, as after an update', async () => {
    const { engine, luna } = await connected();
    engine.preferenceFiles.set('com.example.my-add-on', { presets: ['from the previous version'] });
    expect(await luna.storage.context('com.example.my-add-on').get('presets')).toEqual(['from the previous version']);
  });

  it('gives the same context object for a name, so each key is initialised once', async () => {
    const { luna } = await connected();
    const posted: unknown[] = [];
    const post = luna.raw.post.bind(luna.raw);
    luna.raw.post = (path, data) => { if (path === '/preferences/init_preference') posted.push(data); return post(path, data); };
    expect(luna.storage.context('com.example.x')).toBe(luna.storage.context('com.example.x'));
    await luna.storage.context('com.example.x').set('a', 1);
    await luna.storage.context('com.example.x').get('a');
    await luna.storage.context('com.example.x').remove('a');
    expect(posted).toEqual([{ context: 'com.example.x', preference: 'a' }]);
  });

  it('initialises each key again after a reconnect, since a LUNA that restarted has unloaded the context', async () => {
    const engine = new Luna.MockEngine();
    await engine.settled();
    const port = engine.port();
    const luna = await Luna.connect({ port_: port });
    const posted: unknown[] = [];
    const post = luna.raw.post.bind(luna.raw);
    luna.raw.post = (path, data) => { if (path === '/preferences/init_preference') posted.push(data); return post(path, data); };
    const store = luna.storage.context('com.example.x');
    await store.set('a', 1);
    await store.set('a', 2);
    expect(posted).toHaveLength(1);
    await port.reconnect();
    await store.set('a', 3);
    expect(posted).toHaveLength(2);
    expect(await store.get('a')).toBe(3);
  });

  it('shares its values with the deprecated luna.preferences.context()', async () => {
    const { luna } = await connected();
    await luna.preferences.context('com.example.my-add-on').set('theme', 'dark');
    expect(await luna.storage.context('com.example.my-add-on').get('theme')).toBe('dark');
    await luna.storage.context('com.example.my-add-on').set('theme', 'light');
    expect(await luna.preferences.context('com.example.my-add-on').get('theme')).toBe('light');
    expect(luna.preferences.context('com.example.my-add-on')).toBeInstanceOf(Luna.GlobalStorageContext);
  });

  it('refuses an empty name or one with a "/", for the context and the key', async () => {
    const { luna } = await connected();
    for (const name of ['', 'a/b']) {
      expect(() => luna.storage.context(name)).toThrow(expect.objectContaining({ code: 'out_of_range' }));
    }
    const store = luna.storage.context('com.example.x');
    for (const key of ['', 'a/b']) {
      await expect(store.set(key, 1)).rejects.toMatchObject({ code: 'out_of_range' });
      await expect(store.get(key)).rejects.toMatchObject({ code: 'out_of_range' });
      await expect(store.remove(key)).rejects.toMatchObject({ code: 'out_of_range' });
    }
  });
});
