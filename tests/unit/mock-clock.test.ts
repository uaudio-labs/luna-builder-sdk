/**
 * The MockEngine's transport clock (fact 260): while a session plays, `location` moves on
 * from the play start at the session's tempo, wraps at the loop end while looping, and goes
 * back to the play start on stop. Only the clock's interval and `Date` are faked; the mock's
 * push delivery keeps real timers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Luna } from '../../src/index';

const BEAT = Luna.TICKS_PER_BEAT; // half a second at the default 120 BPM
const SESSION = '/sessions/abc';

async function connected(options: Luna.MockEngineOptions = {}) {
  const engine = new Luna.MockEngine(options);
  engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  const settle = async (): Promise<void> => {
    await engine.settled();
    await luna.settled();
  };
  return { engine, luna, transport: session.transport, settle };
}

describe('MockEngine transport clock', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves the playhead from the play start at the session tempo while playing', async () => {
    const { transport, settle } = await connected();
    await transport.playStart.set(4 * BEAT);
    await transport.play();
    await settle();
    expect(transport.location.value?.tick).toBe(4 * BEAT);
    expect(transport.location.value?.playing).toBe(true);

    vi.advanceTimersByTime(1000); // two beats at 120 BPM
    await settle();
    expect(transport.location.value?.tick).toBe(6 * BEAT);
    expect(transport.location.value?.bar_beat).toEqual({ bar: 2, beat: 3, tick: 0 });
  });

  it('follows the tempo map', async () => {
    const { engine, transport, settle } = await connected();
    engine.setValue(`${SESSION}/tempo_map/1`, 'tempo', 60); // one beat a second
    await transport.play();
    vi.advanceTimersByTime(2000);
    await settle();
    expect(transport.location.value?.tick).toBe(2 * BEAT);
  });

  it('goes back to the play start on stop and stays there', async () => {
    const { transport, settle } = await connected();
    await transport.play();
    vi.advanceTimersByTime(1500);
    await settle();
    expect(transport.location.value?.tick).toBe(3 * BEAT);

    await transport.stop();
    await settle();
    expect(transport.location.value?.tick).toBe(0);
    expect(transport.location.value?.playing).toBe(false);
    vi.advanceTimersByTime(1000);
    await settle();
    expect(transport.location.value?.tick).toBe(0);
  });

  it('wraps from the loop end to the loop start while looping', async () => {
    const { transport, settle } = await connected();
    await transport.loopStart.set(2 * BEAT);
    await transport.loopStop.set(4 * BEAT);
    await transport.looping.set(true);
    await transport.play();
    vi.advanceTimersByTime(2000); // tick 4 beats: the loop end, so back to its start
    await settle();
    expect(transport.location.value?.tick).toBe(2 * BEAT);
    vi.advanceTimersByTime(500);
    await settle();
    expect(transport.location.value?.tick).toBe(3 * BEAT);
  });

  it('carries on from a location set while playing', async () => {
    const { engine, transport, settle } = await connected();
    await transport.play();
    vi.advanceTimersByTime(500);
    engine.setValue(SESSION, 'location', engine.locationAt(SESSION, 16 * BEAT));
    vi.advanceTimersByTime(500);
    await settle();
    expect(transport.location.value?.tick).toBe(17 * BEAT);
  });

  it('stops when the session closes', async () => {
    const { engine, transport } = await connected();
    await transport.play();
    engine.removeNode(SESSION);
    expect(() => vi.advanceTimersByTime(1000)).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stays still with clock: false', async () => {
    const { transport, settle } = await connected({ clock: false });
    await transport.play();
    vi.advanceTimersByTime(2000);
    await settle();
    expect(transport.location.value?.tick ?? 0).toBe(0);
  });
});
