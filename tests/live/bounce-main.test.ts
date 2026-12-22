/**
 * Live lane for main-bus renders (facts 44, 252). Needs LUNA on 4718 with a session open.
 * Bounces half a second of the main bus to a WAV in the system temp folder, checks the file's
 * length and format, checks the user's selection came back, and deletes the file. Nothing is
 * added to the session.
 */
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const live = process.env['UA_LIVE'] === '1';

/** The fmt chunk and data length of a WAV file. */
function readWav(path: string): { format: number; subFormat: number | undefined; channels: number; rate: number; bits: number; seconds: number } {
  const b = readFileSync(path);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 12;
  let fmt: { format: number; subFormat: number | undefined; channels: number; rate: number; bits: number } | undefined;
  let seconds = NaN;
  while (at + 8 <= b.length) {
    const id = b.toString('ascii', at, at + 4);
    const len = v.getUint32(at + 4, true);
    if (id === 'fmt ') {
      const format = v.getUint16(at + 8, true);
      fmt = { format, subFormat: format === 0xfffe ? v.getUint16(at + 32, true) : undefined, channels: v.getUint16(at + 10, true), rate: v.getUint32(at + 12, true), bits: v.getUint16(at + 22, true) };
    }
    if (id === 'data' && fmt) seconds = len / (fmt.channels * (fmt.bits / 8)) / fmt.rate;
    at += 8 + len + (len % 2);
  }
  if (!fmt) throw new Error(`${path} has no fmt chunk`);
  return { ...fmt, seconds };
}

describe.skipIf(!live)('live: main-bus renders', () => {
  let luna: Luna.Client;
  let session: Luna.Session;
  const out = join(tmpdir(), `sdk-live-bounce-main-${Date.now()}.wav`);

  beforeAll(async () => {
    luna = await Luna.connect({ requestTimeoutMs: 15_000 });
    session = await luna.session();
    await session.ready();
    await session.musical.ready();
  }, 30_000);

  afterAll(async () => {
    rmSync(out, { force: true });
    await luna?.close();
  });

  it('bounces an exact range of the main bus to a 32-bit float WAV and restores the selection', async () => {
    const t = session.musical.timeline;
    const startTick = t.tickAt({ bar: 2 });
    const stopTick = t.tickAtSeconds(t.seconds(startTick) + 0.5);
    // LUNA keeps a cleared selection as the string "null" (fact 246): the same, nothing selected.
    const selection = () => JSON.stringify(session.context.snapshot()).replaceAll('"null"', 'null');
    const before = selection();

    const { render, file } = await session.bounceMain({ outputPath: out, range: { startTick, stopTick }, name: 'SDK live main' });
    expect(file).toBe(out);
    await render.done(60_000); // followed from the start: resolves even if LUNA drops it at once

    let wav: ReturnType<typeof readWav> | undefined;
    for (let i = 0; i < 50 && !wav; i++) {
      try {
        wav = readWav(out);
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    expect(wav).toBeDefined();
    expect(Math.abs(wav!.seconds - 0.5)).toBeLessThan(0.001);
    expect(wav!.bits).toBe(32);
    expect(wav!.format === 3 || wav!.subFormat === 3).toBe(true); // IEEE float
    expect(wav!.channels).toBeGreaterThan(0);
    console.info('[live] bounceMain WAV', JSON.stringify(wav));
    expect(selection()).toBe(before);
  }, 90_000);

  it('leaves nothing selected when nothing was', async () => {
    const ctx = session.context;
    const user = ctx.snapshot();
    const other = await Luna.connect({ requestTimeoutMs: 15_000 });
    try {
      await ctx.selectionStart.set(null);
      await ctx.selectionStop.set(null);
      const startTick = session.musical.timeline.tickAt({ bar: 2 });
      const { render } = await session.bounceMain({ outputPath: out, range: { startTick, stopTick: startTick + Luna.TICKS_PER_BEAT }, name: 'SDK live main' });
      await render.done(60_000);
      const seen = (await other.session()).context;
      await seen.reload();
      expect([seen.selectionStart.value, seen.selectionStop.value]).toEqual([null, null]);
    } finally {
      await ctx.restore(user);
      await other.close();
    }
  }, 90_000);

  it('refuses a range for LUNA\'s export, which would render the whole session', async () => {
    await expect(session.exportMain({ range: { startTick: 0, stopTick: Luna.WHOLE_NOTE } })).rejects.toBeInstanceOf(Luna.Unsupported);
  });
});
