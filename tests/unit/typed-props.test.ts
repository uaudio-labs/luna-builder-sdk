/**
 * HBH-36766: selection grouping, track input errors and MIDI input source as typed props
 * (fact 247), and `Output.assigned` right as soon as the strip is loaded.
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

async function connected() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { tracks: ['Drums'], name: 'Demo' });
  engine.addBus('abc', 'fx', { name: 'FX', busType: 'aux', stemFormat: 'stereo' });
  engine.addAssignment('/sessions/abc/tracks/Drums/outputs/main', 'fx', '/sessions/abc/buses/fx');
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  return { engine, luna, session };
}

describe('typed props (fact 247)', () => {
  it('reads and writes selection grouping, on by default and shared by every window', async () => {
    const { engine, luna, session } = await connected();
    engine.addNode('/sessions/abc/contexts/editor', { properties: { context_type: 'editor', selection_grouping: true } });
    const ctx = session.context;
    expect(ctx.selectionGrouping.value).toBe(true);
    await ctx.selectionGrouping.set(false);
    await engine.settled();
    expect(engine.value('/sessions/abc/contexts/main', 'selection_grouping')).toBe(false);
    expect(engine.value('/sessions/abc/contexts/editor', 'selection_grouping')).toBe(false);
    await luna.close();
  });

  it("reads a track's input errors as null when LUNA reports '', and its MIDI input source", async () => {
    const { engine, luna, session } = await connected();
    const drums = session.tracks.byId('Drums')!;
    expect(drums.inputError.value).toBeNull();
    expect(drums.midiInputError.value).toBeNull();
    expect(drums.midiInputSource.value).toBeNull();
    engine.setValue(drums.path, 'input_connection_error', 'device.missing_input');
    engine.setValue(drums.path, 'midi_input_source', 'port_1');
    await engine.settled();
    await luna.settled();
    expect(drums.inputError.value).toBe('device.missing_input');
    expect(drums.midiInputSource.value).toBe('port_1');
    await luna.close();
  });

  it('has main.assigned and its destination once loadStrip() resolves', async () => {
    const { luna, session } = await connected();
    const drums = session.tracks.byId('Drums')!;
    await drums.loadStrip();
    expect(drums.main.assigned).toBe(true);
    expect(drums.main.destinations.value?.length).toBeGreaterThan(0);
    await luna.close();
  });

  it('reads assigned from the assignment rows before the objects are loaded', async () => {
    const { luna, session } = await connected();
    const drums = session.tracks.byId('Drums')!;
    await luna.store.load(drums.main.path, { children: false, commands: false, flatvalue: true });
    expect(drums.main.assigned).toBe(true);
    await luna.close();
  });
});
