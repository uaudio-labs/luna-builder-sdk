/**
 * `transport.stop()` resolves once LUNA has finished stopping (fact 272): a little after a stop
 * LUNA writes the play start itself, moving it to where playback stopped when "play from stop
 * location" is on. A play start written before that would be overwritten.
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';
import { STOP_SETTLE_TIMEOUT_MS } from '../../src/model/transport';

const BEAT = Luna.TICKS_PER_BEAT;
const SESSION = '/sessions/abc';

async function connected(options: Luna.MockEngineOptions & { playFromStop?: boolean } = {}) {
  const engine = new Luna.MockEngine({ clock: false, ...options });
  engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo' });
  if (options.playFromStop !== undefined) engine.setValue('/preferences', 'play_from_stop_location', options.playFromStop);
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  return { engine, luna, transport: session.transport };
}

describe('transport.stop()', () => {
  it('waits for LUNA to move the play start, so a play start written next is kept', async () => {
    const { engine, luna, transport } = await connected({ stopSettleMs: 150, playFromStop: true });
    await transport.play();
    engine.setValue(SESSION, 'location', engine.locationAt(SESSION, 6 * BEAT)); // stops at bar 2 beat 3
    await engine.settled();

    await transport.stop();
    await transport.playStart.set(16 * BEAT);
    await engine.settled();

    expect(engine.value(SESSION, 'play_start')).toBe(16 * BEAT);
    await luna.close();
  });

  it('does not wait when LUNA keeps the play start', async () => {
    const { engine, luna, transport } = await connected({ stopSettleMs: 400, playFromStop: false });
    await transport.play();
    await engine.settled();

    const started = Date.now();
    await transport.stop();
    expect(Date.now() - started).toBeLessThan(300);
    await transport.playStart.set(16 * BEAT);
    await engine.settled();
    expect(engine.value(SESSION, 'play_start')).toBe(16 * BEAT);
    await luna.close();
  });

  it('does not wait on a LUNA that does not list the preference (feature off)', async () => {
    const { engine, luna, transport } = await connected({ stopSettleMs: 5000 });
    // As LUNA with the feature key off: `/preferences` has no play_from_stop_location.
    const prefs = (engine as unknown as { nodes: Map<string, { properties: Map<string, unknown> }> }).nodes.get('/preferences')!;
    prefs.properties.delete('play_from_stop_location');
    await transport.play();
    await engine.settled();

    const started = Date.now();
    await transport.stop();
    expect(Date.now() - started).toBeLessThan(300);
    await luna.close();
  });

  it('resolves at once when not playing', async () => {
    const { luna, transport } = await connected({ stopSettleMs: 400, playFromStop: true });
    const started = Date.now();
    await transport.stop();
    expect(Date.now() - started).toBeLessThan(300);
    expect(transport.playing.value).toBe(false);
    await luna.close();
  });

  it('gives up waiting after a bound when LUNA is slow to write the play start', async () => {
    const { engine, luna, transport } = await connected({ stopSettleMs: 5000, playFromStop: true });
    await transport.play();
    await engine.settled();

    const started = Date.now();
    await transport.stop();
    const took = Date.now() - started;
    expect(took).toBeGreaterThanOrEqual(STOP_SETTLE_TIMEOUT_MS - 50);
    expect(took).toBeLessThan(STOP_SETTLE_TIMEOUT_MS + 500);
    await luna.close();
  });

  it('toggle() stops the same way', async () => {
    const { engine, luna, transport } = await connected({ stopSettleMs: 150, playFromStop: true });
    await transport.play();
    engine.setValue(SESSION, 'location', engine.locationAt(SESSION, 6 * BEAT));
    await engine.settled();

    await transport.toggle();
    await transport.playStart.set(16 * BEAT);
    await engine.settled();
    expect(engine.value(SESSION, 'play_start')).toBe(16 * BEAT);
    await luna.close();
  });

  it('the mock moves the loop marks with the play start when they are equal, as LUNA does', async () => {
    const { engine, luna, transport } = await connected({ playFromStop: true });
    await transport.setLoop(2 * BEAT, 2 * BEAT);
    await transport.play();
    engine.setValue(SESSION, 'location', engine.locationAt(SESSION, 6 * BEAT));
    await engine.settled();

    await transport.stop();
    await engine.settled();
    expect([engine.value(SESSION, 'play_start'), engine.value(SESSION, 'loop_start'), engine.value(SESSION, 'loop_stop')]).toEqual([6 * BEAT, 6 * BEAT, 6 * BEAT]);
    await luna.close();
  });
});
