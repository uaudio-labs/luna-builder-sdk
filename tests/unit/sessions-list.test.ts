/**
 * `luna.sessions` reads like any other list (`session.tracks`): `items` is the array of open
 * sessions, with `byId`, `onChange` and `onAnyChange` on `luna.sessions`. Code written when
 * `luna.sessions.items` was the Collection keeps working.
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

async function connected() {
  const engine = new Luna.MockEngine({ clock: false });
  engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  await luna.sessions.ready();
  return { engine, luna };
}

describe('luna.sessions as a list', () => {
  it('items is the array of open sessions, like session.tracks.items', async () => {
    const { luna } = await connected();
    expect(Array.isArray(luna.sessions.items)).toBe(true);
    expect(luna.sessions.items.map((s) => s.name.value)).toEqual(['Demo']);
    expect(luna.sessions.value).toEqual([...luna.sessions.items]);
    expect(luna.sessions.byId('abc')?.id).toBe('abc');
    expect(luna.sessions.byId('nope')).toBeUndefined();
    // The same array until the list changes.
    expect(luna.sessions.items).toBe(luna.sessions.items);
    await luna.close();
  });

  it('onChange follows sessions opening and closing', async () => {
    const { engine, luna } = await connected();
    let calls = 0;
    const before = luna.sessions.items;
    luna.sessions.onChange(() => calls++);
    const made = await luna.sessions.create({ name: 'Second' });
    await engine.settled();
    await luna.settled();
    expect(calls).toBeGreaterThan(0);
    expect(luna.sessions.items.map((s) => s.id)).toContain(made.id);
    expect(luna.sessions.items).not.toBe(before);
    await luna.close();
  });

  it('keeps the old Collection forms working', async () => {
    const { luna } = await connected();
    const items = luna.sessions.items;
    expect(items.items.map((s) => s.id)).toEqual(['abc']);
    expect(items.value.map((s) => s.id)).toEqual(['abc']);
    expect(items.byId('abc')).toBe(luna.sessions.byId('abc'));
    expect(items.member('abc')).toBe(luna.sessions.byId('abc'));
    const off = items.onChange(() => undefined);
    expect(typeof off).toBe('function');
    off();
    await expect(items.load()).resolves.toBeUndefined();
    // The old members do not show up as array entries.
    expect(Object.keys(items)).toEqual(['0']);
    expect(JSON.stringify(items.map((s) => s.id))).toBe('["abc"]');
    await luna.close();
  });
});
