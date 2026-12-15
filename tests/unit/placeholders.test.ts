/**
 * LUNA's placeholder values read as null (HBH-36767): a cleared selection property is the
 * string "null" (fact 246), and with no session open focused_session is 32 zeros (fact 245).
 */
import { describe, expect, it } from 'vitest';
import { connect } from '../../src/client/connect';
import { MockEngine } from '../../src/wire/mock-port';

describe('placeholder values', () => {
  it('reads a cleared selection as null, not the string "null"', async () => {
    const engine = new MockEngine();
    engine.addSession('abc', { tracks: ['Vocal'] });
    const luna = await connect({ port_: engine.port() });
    const session = await luna.session();
    const ctx = session.context;
    await ctx.select({ startTick: 0, stopTick: 960, trackUids: ['Vocal'] });
    expect(ctx.selectionTracks.value).toEqual(['Vocal']);

    // Another client clears it: LUNA stores and pushes the string.
    const other = await connect({ port_: engine.port() });
    for (const p of ['selection_start', 'selection_stop', 'selection_tracks', 'selection_playlists', 'selection_notes']) await other.raw.set(`${ctx.path}/${p}`, null);
    await engine.settled();
    await luna.settled();
    expect(engine.value(ctx.path, 'selection_tracks')).toBe('null');
    expect(ctx.selectionStart.value).toBeNull();
    expect(ctx.selectionStop.value).toBeNull();
    expect(ctx.selectionTracks.value).toBeNull();
    expect(ctx.selectionPlaylists.value).toBeNull();
    expect(engine.value(ctx.path, 'selection_notes')).toBe('null');
    expect(ctx.selectionNotes.value).toBeNull();

    let told = 0;
    const stop = ctx.selectionTracks.onChange(() => told++);
    await ctx.selectionTracks.set(['Vocal']);
    await luna.settled();
    expect(ctx.selectionTracks.value).toEqual(['Vocal']);
    expect(told).toBeGreaterThan(0);
    stop();
    await other.close();
    await luna.close();
  });

  it('reads focusedUid as null with no session open', async () => {
    const engine = new MockEngine();
    const luna = await connect({ port_: engine.port() });
    await luna.sessions.ready();
    expect(await luna.raw.get('/sessions/focused_session', { flatvalue: true })).toBe('00000000000000000000000000000000');
    expect(luna.sessions.focusedUid.value).toBeNull();
    expect(luna.sessions.focused.value).toBeUndefined();

    engine.addSession('abc', { tracks: ['Vocal'] });
    await engine.settled();
    await luna.settled();
    expect(luna.sessions.focusedUid.value).toBe('abc');
    expect(luna.sessions.focused.value?.uid).toBe('abc');
    await luna.close();
  });
});
