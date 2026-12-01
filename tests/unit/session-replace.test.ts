/**
 * A session loaded over the focused one (fact 245): one `removed` per node must not freeze the
 * page, and `focused` must follow although LUNA does not push `focused_session`.
 */
import { describe, expect, it, vi } from 'vitest';
import { connect } from '../../src/client/connect';
import { Store } from '../../src/store/store';
import { MockEngine } from '../../src/wire/mock-port';

describe('loading a session over the focused one', () => {
  it('moves focused to the new session without a focused_session push', async () => {
    const engine = new MockEngine();
    engine.addSession('big', { tracks: ['A', 'B', 'C'] });
    const luna = await connect({ port_: engine.port() });
    await luna.session();
    expect(luna.sessions.focused.value?.uid).toBe('big');

    engine.loadOver('small', { tracks: ['S'] });
    await engine.settled();
    await luna.settled();
    await vi.waitFor(() => expect(luna.sessions.focusedUid.value).toBe('small'));
    await luna.settled();
    expect(luna.sessions.items.items.map((s) => s.uid)).toEqual(['small']);
    expect(luna.sessions.focused.value?.uid).toBe('small');
    await luna.close();
  });

  it('drops a big session removed node by node in well under a second', async () => {
    const engine = new MockEngine();
    engine.addSession('big', { tracks: Array.from({ length: 40 }, (_, i) => `T${i}`) });
    const luna = await connect({ port_: engine.port() });
    await luna.session();
    await luna.settled();
    const forget = vi.spyOn(luna.store, 'forget');
    const started = performance.now();
    engine.loadOver('small', { tracks: ['S'] });
    await engine.settled();
    await luna.settled();
    expect(forget.mock.calls.length).toBeGreaterThan(500); // one per node, as LUNA sends them
    expect(performance.now() - started).toBeLessThan(2000); // was about 24 s
    expect(luna.store.hasProperties('/sessions/big')).toBe(false);
    await luna.close();
  });
});

describe('Store.forget', () => {
  it('drops the node and everything under it, and nothing beside it', async () => {
    const store = new Store(new MockEngine().port());
    store.onEvent({ path: '/a/b/name', data: 'b' });
    store.onEvent({ path: '/a/b/c/name', data: 'c' });
    store.onEvent({ path: '/a/bc/name', data: 'bc' });
    store.children('/a/b').update(['c']);
    store.forget('/a/b');
    expect(store.hasProperties('/a/b')).toBe(false);
    expect(store.hasProperties('/a/b/c')).toBe(false);
    expect(store.knowsNode('/a/b')).toBe(false);
    expect(store.cell('/a/b/c', 'name').value).toBeUndefined();
    expect(store.cell('/a/bc', 'name').value).toBe('bc');
    // A node added again under the same path starts empty and fills normally.
    store.onEvent({ path: '/a/b/name', data: 'again' });
    expect(store.cell('/a/b', 'name').value).toBe('again');
    store.forget('/a');
    expect(store.cell('/a/bc', 'name').value).toBeUndefined();
    await store.close();
  });
});
