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
});
