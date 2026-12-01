/** `session.context.reveal()` scrolls LUNA's timeline with the `scroll_timeline_to` rack command (fact 253). */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

async function connected(options: { gui?: boolean } = {}) {
  const engine = new Luna.MockEngine(options);
  engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.contexts.load();
  const executed: unknown[] = [];
  if (options.gui !== false) {
    engine.overrideCommand('/gui/execute', (data) => {
      executed.push(data);
      return null;
    });
  }
  return { luna, session, executed };
}

describe('session.context.reveal()', () => {
  it('runs scroll_timeline_to for the tick, on this window, forward by default', async () => {
    const { luna, session, executed } = await connected();
    const before = session.context.snapshot();
    await session.context.reveal(Luna.WHOLE_NOTE * 119);
    await session.context.reveal(Luna.WHOLE_NOTE * 2.5, { direction: 'back' });
    expect(executed).toEqual([
      { command: 'scroll_timeline_to', location: Luna.WHOLE_NOTE * 119, next: true, context_type: 'main' },
      { command: 'scroll_timeline_to', location: Luna.WHOLE_NOTE * 2.5, next: false, context_type: 'main' },
    ]);
    expect(session.context.snapshot(), 'the selection is left alone').toEqual(before);
    await luna.close();
  });

  it('rounds a fractional tick and refuses a bad tick or direction before posting', async () => {
    const { luna, session, executed } = await connected();
    await session.context.reveal(10.6);
    expect(executed).toEqual([expect.objectContaining({ location: 11 })]);
    for (const bad of [-1, Number.NaN, Infinity, '5' as unknown as number]) {
      await expect(session.context.reveal(bad)).rejects.toMatchObject({ code: 'out_of_range' });
    }
    await expect(session.context.reveal(0, { direction: 'left' as 'back' })).rejects.toMatchObject({ code: 'out_of_range' });
    expect(executed).toHaveLength(1);
    await luna.close();
  });

  it('rejects with Unsupported when the engine has no LUNA UI', async () => {
    const { luna, session } = await connected({ gui: false });
    await expect(session.context.reveal(0)).rejects.toBeInstanceOf(Luna.Unsupported);
    await luna.close();
  });
});
