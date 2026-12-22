/**
 * A folder read fills every member, so a collection must not read each one again: one slow
 * member (a plugin id ending in a space, fact 244) held `luna.settled()` for the timeout.
 */
import { describe, expect, it, vi } from 'vitest';
import { connect } from '../../src/client/connect';
import { MockEngine } from '../../src/wire/mock-port';

describe('Collection reads', () => {
  it('does not read each member again after a folder read', async () => {
    const engine = new MockEngine();
    for (let i = 0; i < 5; i++) engine.addPlugin(`com.x.p${i}`, { name: `P${i}` });
    const port = engine.port();
    const luna = await connect({ port_: port });
    const get = vi.spyOn(port, 'get');
    const w = luna.plugins.watch();
    await w.ready;
    expect(luna.plugins.items).toHaveLength(5);
    await luna.settled();
    expect(get.mock.calls.map(([p]) => p)).toEqual(['/plugins']);
    expect(luna.plugins.byId('com.x.p3')?.name.value).toBe('P3');

    // A member the engine adds later still gets its one read.
    engine.addPlugin('com.x.late', { name: 'Late' });
    await engine.settled();
    await luna.settled();
    expect(get.mock.calls.map(([p]) => p)).toContain('/plugins/com.x.late');
    expect(luna.plugins.byId('com.x.late')?.name.value).toBe('Late');
    w.release();
    await luna.close();
  });

  it('makes a fresh member for one removed and added again under the same name in one batch', async () => {
    // LUNA sends a renamed Add On preset as `removed` then `added` of the same uid (fact 296):
    // the store drops the old node's cells, so the old member must not be kept on them.
    const engine = new MockEngine();
    engine.addPlugin('com.x.a', { name: 'Before' });
    const luna = await connect({ port_: engine.port() });
    const w = luna.plugins.watch();
    await w.ready;
    const before = luna.plugins.byId('com.x.a')!;
    expect(before.name.value).toBe('Before');
    engine.removeNode('/plugins/com.x.a');
    engine.addPlugin('com.x.a', { name: 'After' });
    await engine.settled();
    await luna.settled();
    await luna.plugins.membersReady();
    const after = luna.plugins.byId('com.x.a')!;
    expect(after).not.toBe(before);
    expect(before.disposed).toBe(true);
    expect(after.name.value).toBe('After');
    expect(luna.plugins.items).toHaveLength(1);
    w.release();
    await luna.close();
  });

  it('adopts an instance asked for before the engine lists it, and keeps it', async () => {
    const engine = new MockEngine();
    const luna = await connect({ port_: engine.port() });
    const w = luna.plugins.watch();
    await w.ready;
    const early = luna.plugins.member('com.x.later');
    engine.addPlugin('com.x.other', { name: 'Other' });
    engine.addPlugin('com.x.later', { name: 'Later' });
    await engine.settled();
    await luna.settled();
    await luna.plugins.membersReady();
    expect(luna.plugins.byId('com.x.later')).toBe(early);
    expect(early.name.value).toBe('Later');
    engine.removeNode('/plugins/com.x.other');
    await engine.settled();
    await luna.settled();
    expect(luna.plugins.byId('com.x.later')).toBe(early);
    w.release();
    await luna.close();
  });

  it('tells listeners when a member goes that was still held for its read', async () => {
    // A replaced member is held (not announced) until its read lands, while `items` already
    // lists it; a remove before the read lands must still reach listeners that drew `items`.
    const engine = new MockEngine();
    engine.addPlugin('com.x.a', { name: 'A' });
    const port = engine.port();
    const luna = await connect({ port_: port });
    const w = luna.plugins.watch();
    await w.ready;
    let release: () => void = () => undefined;
    const get = port.get.bind(port);
    port.get = (path: string, options?: Parameters<typeof port.get>[1]) => {
      if (path !== '/plugins/com.x.a') return get(path, options);
      return new Promise((resolve) => { release = () => resolve(get(path, options)); });
    };
    let calls = 0;
    luna.plugins.onChange(() => calls++);
    engine.removeNode('/plugins/com.x.a');
    engine.addNode('/plugins/com.x.a');
    await engine.settled();
    await luna.store.scheduler.flush?.();
    expect(luna.plugins.items).toHaveLength(1);
    const before = calls;
    engine.removeNode('/plugins/com.x.a');
    await engine.settled();
    await new Promise((r) => setTimeout(r, 20));
    expect(luna.plugins.items).toHaveLength(0);
    expect(calls).toBeGreaterThan(before);
    release();
    w.release();
    await luna.close();
  });
});
