/**
 * `timeline.gridTicks()` lists LUNA's grid lines (fact 273, `UAGrid`): they start again at every
 * bar, a note grid's last step is cut at the next bar, and `'beat'` follows the time signature.
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const B = Luna.TICKS_PER_BEAT; // a quarter note
const BAR = 4 * B;

async function connect(sigs: [number, number, number][] = []) {
  const engine = new Luna.MockEngine({ clock: false });
  engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  for (const [n, d, bar] of sigs) await session.musical.setTimeSignature(n, d, bar);
  await engine.settled();
  await luna.settled();
  return { luna, session, timeline: session.musical.timeline };
}

describe('timeline.gridTicks', () => {
  it('lists bars, beats and note values in 4/4, from the start up to but not including the stop', async () => {
    const { luna, timeline } = await connect();
    expect(timeline.gridTicks(0, 3 * BAR, 'bar')).toEqual([0, BAR, 2 * BAR]);
    expect(timeline.gridTicks(0, BAR, 'beat')).toEqual([0, B, 2 * B, 3 * B]);
    expect(timeline.gridTicks(0, BAR, '1_8')).toHaveLength(8);
    expect(timeline.gridTicks(0, B, '1_64')).toHaveLength(16);
    expect(timeline.gridTicks(0, 2 * BAR, '1_2')).toEqual([0, 2 * B, BAR, BAR + 2 * B]);
    // A range that starts and stops off the grid.
    expect(timeline.gridTicks(B / 3, 2 * B + 1, 'beat')).toEqual([B, 2 * B]);
    expect(timeline.gridTicks(BAR, BAR, 'beat')).toEqual([]);
    await luna.close();
  });

  it('starts a dotted or triplet grid again at each bar, cutting the last step short', async () => {
    const { luna, timeline } = await connect();
    // Dotted quarters: 0, 1.5 and 3 beats, then the next bar (not 4.5 beats).
    expect(timeline.gridTicks(0, 2 * BAR, '1_4', 'dotted')).toEqual([0, 1.5 * B, 3 * B, BAR, BAR + 1.5 * B, BAR + 3 * B]);
    // Triplet eighths: three a beat.
    const triplets = timeline.gridTicks(0, BAR, '1_8', 'triplet');
    expect(triplets).toHaveLength(12);
    expect(triplets[3]).toBe(B);
    // Swing spaces lines as triplet does in LUNA as shipped.
    expect(timeline.gridTicks(0, BAR, '1_8', 'swing')).toEqual(triplets);
    // Modifiers leave bar and beat alone.
    expect(timeline.gridTicks(0, BAR, 'beat', 'triplet')).toEqual([0, B, 2 * B, 3 * B]);
    await luna.close();
  });

  it('follows time signature changes: a 6/8 beat is an eighth note', async () => {
    // Bars 1-2 in 4/4, from bar 3 in 6/8 (three quarters long).
    const { luna, timeline } = await connect([[6, 8, 3]]);
    const bar3 = 2 * BAR;
    expect(timeline.gridTicks(0, bar3 + 6 * B, 'bar')).toEqual([0, BAR, bar3, bar3 + 3 * B]);
    expect(timeline.gridTicks(bar3, bar3 + 3 * B, 'beat')).toEqual([0, 1, 2, 3, 4, 5].map((i) => bar3 + (i * B) / 2));
    // A half-note grid in a 6/8 bar: 0 and 2 beats, then the next bar a beat later.
    expect(timeline.gridTicks(bar3, bar3 + 6 * B, '1_2')).toEqual([bar3, bar3 + 2 * B, bar3 + 3 * B, bar3 + 5 * B]);
    await luna.close();
  });

  it('refuses the zoom-dependent ruler grid, an unknown modifier and a span with too many lines', async () => {
    const { luna, timeline } = await connect();
    expect(() => timeline.gridTicks(0, BAR, 'ruler')).toThrow(expect.objectContaining({ code: 'out_of_range' }));
    expect(() => timeline.gridTicks(0, BAR, '1_4', 'shuffle' as Luna.GridModifier)).toThrow(expect.objectContaining({ code: 'out_of_range' }));
    expect(() => timeline.gridTicks(0, 20_000 * BAR, '1_64')).toThrow(expect.objectContaining({ code: 'out_of_range' }));
    await luna.close();
  });

  it('context.gridModifier reads and writes the grid modifier', async () => {
    const { luna, session } = await connect();
    const ctx = session.context;
    await session.contexts.load();
    expect(ctx.gridModifier.value).toBe('normal');
    await ctx.gridModifier.set('triplet');
    expect(ctx.gridModifier.value).toBe('triplet');
    // LUNA refuses names it does not know (fact 273).
    await expect(ctx.gridModifier.set('shuffle' as Luna.GridModifier)).rejects.toMatchObject({ code: 'uasrv.invalid_value' });
    await expect(ctx.grid.set('1_3')).rejects.toMatchObject({ code: 'uasrv.invalid_value' });
    await luna.close();
  });
});
