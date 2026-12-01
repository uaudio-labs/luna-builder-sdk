/**
 * Undo timing (fact 251, GitHub issue #11): LUNA records a touched write's undo entry about
 * 100 ms after the write resolves, and answers undo before pushing what it restored. An undo
 * straight after a one-shot write must undo that write, and resolve with the restored values
 * in the model.
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

async function connected(undoEntryDelayMs = 100) {
  const engine = new Luna.MockEngine({ undoEntryDelayMs });
  engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  const track = session.tracks.byId('Vocal')!;
  await track.loadStrip();
  await track.controls.load();
  return { engine, luna, session, track };
}

describe('Session.undo after a one-shot write (fact 251)', () => {
  it('undoes the write, not the step before it, even when sent at once', async () => {
    const { engine, luna, session, track } = await connected();
    await track.mute.real.set(true);
    await Luna.settle(() => engine.undoEntries('abc').length === 1, 'mute entry');

    await track.gain.real.set(-6);
    expect(engine.undoEntries('abc')).toHaveLength(1); // LUNA has not recorded it yet
    await session.undo();
    expect(track.gain.real.value).toBe(0);
    expect(track.mute.on).toBe(true); // the step before is untouched
    await luna.close();
  });

  it('resolves with the restored value already in the model, and redo likewise', async () => {
    const { luna, session, track } = await connected(0);
    await track.gain.real.set(-6);
    await session.undo();
    expect(track.gain.real.value).toBe(0);
    await session.redo();
    expect(track.gain.real.value).toBe(-6);
    await luna.close();
  });

  it('does not wait for a write that changed nothing, or with nothing to undo', async () => {
    const { luna, session, track } = await connected();
    let started = Date.now();
    await session.undo(); // nothing to undo
    expect(Date.now() - started).toBeLessThan(500);

    await track.gain.real.set(-6);
    await session.undo();
    await track.gain.real.set(0); // already 0: LUNA records nothing
    started = Date.now();
    await session.redo();
    expect(Date.now() - started).toBeLessThan(500);
    expect(track.gain.real.value).toBe(-6);
    await luna.close();
  });

  it('expects no entry for a write inside a transaction', async () => {
    const { engine, luna, session, track } = await connected();
    await session.transaction('Gain', async () => {
      await track.gain.real.set(-3);
    });
    await engine.settled();
    expect(engine.undoEntries('abc')).toHaveLength(0);
    const started = Date.now();
    await session.undo();
    expect(Date.now() - started).toBeLessThan(500);
    await luna.close();
  });
});
