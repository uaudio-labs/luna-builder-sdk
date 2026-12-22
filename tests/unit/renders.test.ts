/**
 * Bounce, export and the render lifecycle (fact 44).
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

async function connected() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { tracks: ['Vocal', 'Bass'], name: 'Demo', packageUid: 'pkg_abc' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  await luna.renders.watch().ready;   // /renders is outside the session watch (fact 34)
  return { engine, luna, session };
}

describe('Luna.Session.bounce', () => {
  it('creates a render, starts it, and reports it running', async () => {
    const { engine, session } = await connected();
    const { render, fileUids } = await session.bounce({ channelUids: ['Vocal'], name: 'Stem' });
    expect(fileUids).toHaveLength(1);
    expect(render.state.value).toBe('running');
    expect(render.name.value).toBe('Stem');
    expect(render.isOffline.value).toBe(true);     // offline unless realTime
    expect(engine.value(render.path, 'type')).toBe('bounce');
  });

  it('reports progress as 0..1 and resolves done() on completion', async () => {
    const { engine, luna, session } = await connected();
    const { render } = await session.bounce({ channelUids: ['Vocal', 'Bass'] });
    const settled = render.done();

    engine.finishRender(render.id, { percent: 50 });
    await engine.settled();
    await luna.settled();
    expect(render.progress.value).toBe(0.5);
    expect(render.isTerminal).toBe(false);

    engine.finishRender(render.id, { state: 'completed' });
    await expect(settled).resolves.toBeUndefined();
    expect(render.progress.value).toBe(1);
    expect(render.isTerminal).toBe(true);
  });

  it('rejects done() when the render is aborted or fails', async () => {
    const { engine, session } = await connected();
    const aborted = await session.bounce({ channelUids: ['Vocal'] });
    const abortedDone = aborted.render.done();
    await aborted.render.abort();
    await expect(abortedDone).rejects.toMatchObject({ code: 'aborted' });

    const failed = await session.bounce({ channelUids: ['Bass'] });
    const failedDone = failed.render.done();
    engine.finishRender(failed.render.id, { state: 'failed', error: 'disk full' });
    await expect(failedDone).rejects.toMatchObject({ code: 'failed' });
  });

  it('rejects done() when the engine drops the render before it is seen to finish', async () => {
    const { engine, session } = await connected();
    const { render } = await session.bounce({ channelUids: ['Vocal'] });
    const settled = render.done();
    engine.finishRender(render.id, { remove: true });
    await expect(settled).rejects.toMatchObject({ code: 'removed' });
  });

  it('writes to paths instead of the session when outputPaths are given', async () => {
    const { engine, session } = await connected();
    const { render } = await session.bounce({ channelUids: ['Vocal'], outputPaths: ['/tmp/vocal.wav'] });
    expect(engine.value(render.path, 'state')).toBe('running');
    await expect(session.bounce({ channelUids: ['Vocal', 'Bass'], outputPaths: ['/tmp/only-one.wav'] })).rejects.toMatchObject({ code: 'out_of_range' });
  });

  it('applies a tick range as the selection and puts the old one back', async () => {
    const { engine, session } = await connected();
    await session.contexts.load();
    await session.context.select({ startTick: 100, stopTick: 200 });
    await engine.settled();

    await session.bounce({ channelUids: ['Vocal'], range: { startTick: 0, stopTick: 8 * Luna.TICKS_PER_BEAT } });
    await engine.settled();
    expect(session.context.selectionStart.value).toBe(100);   // restored
    expect(session.context.selectionStop.value).toBe(200);
  });

  it('refuses an empty channel list, an unknown channel and a bad range', async () => {
    const { session } = await connected();
    await expect(session.bounce({ channelUids: [] })).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(session.bounce({ channelUids: ['nope'] })).rejects.toMatchObject({ code: 'not_found' });
    await expect(session.bounce({ channelUids: ['Vocal'], range: { startTick: 200, stopTick: 100 } })).rejects.toMatchObject({ code: 'out_of_range' });
  });
});

describe('Luna.Session.exportMain', () => {
  it('starts LUNA\'s own export and hands back the path it wrote, named after the session (fact 252)', async () => {
    const { session } = await connected();
    const { render, file } = await session.exportMain({ name: 'Rough mix' });
    const folder = session.sessionPackagePath.value!.slice(0, session.sessionPackagePath.value!.lastIndexOf('/'));
    expect(file).toBe(`${folder}/Exported Files/Demo - Main Output.wav`);
    expect(render.renderType.value).toBe('export');
    expect(render.state.value).toBe('running');
  });

  it('refuses a range, which LUNA\'s export ignores, before sending anything (fact 252)', async () => {
    const { engine, session } = await connected();
    await expect(session.exportMain({ range: { startTick: 0, stopTick: Luna.WHOLE_NOTE } })).rejects.toBeInstanceOf(Luna.Unsupported);
    expect(engine.requests.some((r) => r.path.endsWith('/export_session'))).toBe(false);
  });

  it('refuses on the wasm engine, which has no export_session, before sending anything (fact 285)', async () => {
    const engine = new Luna.MockEngine();
    engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo', packageUid: 'pkg_abc' });
    await engine.settled();
    const luna = await Luna.connect({ port_: engine.port(), engine: 'wasm' });
    const session = await luna.session();
    await session.ready();
    await expect(session.exportMain()).rejects.toBeInstanceOf(Luna.Unsupported);
    expect(engine.requests.some((r) => r.path.endsWith('/export_session'))).toBe(false);
    luna.close();
  });
});

describe('Luna.Session.bounceMain', () => {
  it('bounces the main bus over the range to the path, and restores the selection', async () => {
    const { engine, session } = await connected();
    await session.context.select({ startTick: 5, stopTick: 7 });
    const range = { startTick: Luna.WHOLE_NOTE, stopTick: Luna.WHOLE_NOTE * 2 };
    const { render, file } = await session.bounceMain({ outputPath: '/tmp/out/01 - Intro.wav', range, name: 'Intro' });
    expect(file).toBe('/tmp/out/01 - Intro.wav');
    const created = engine.requests.find((r) => r.path === '/renders/new')!.data as Record<string, Record<string, string>>;
    expect(Object.keys(created['buses']!)).toEqual([session.master!.id]);
    expect(Object.values(created['output_paths']!)).toEqual(['/tmp/out/01 - Intro.wav']);
    const selected = engine.requests.filter((r) => r.verb === 'set' && r.path.endsWith('/selection_start')).map((r) => r.data);
    expect(selected.slice(-2)).toEqual([Luna.WHOLE_NOTE, 5]); // the range, then the user's selection back
    expect(render.name.value).toBe('Intro');
  });

  it('leaves nothing selected when nothing was, instead of the rendered range', async () => {
    const { session } = await connected();
    await session.contexts.load();
    const ctx = session.context;
    expect([ctx.selectionStart.value, ctx.selectionStop.value]).toEqual([null, null]);
    const range = { startTick: Luna.WHOLE_NOTE, stopTick: Luna.WHOLE_NOTE * 2 };
    for (let i = 0; i < 2; i++) { // the second time, LUNA holds the cleared selection as "null" (fact 246)
      await session.bounceMain({ outputPath: '/tmp/out/none.wav', range });
      expect([ctx.selectionStart.value, ctx.selectionStop.value]).toEqual([null, null]);
    }
  });

  it('refuses a relative path', async () => {
    const { session } = await connected();
    await expect(session.bounceMain({ outputPath: 'out.wav' })).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(session.bounceMain({ outputPath: 'C:\\Exports\\a.wav' })).resolves.toMatchObject({ file: 'C:\\Exports\\a.wav' });
  });
});

describe('Render.done() for a render LUNA drops at once (fact 44)', () => {
  it('resolves for a bounce that completed and vanished before done() was called', async () => {
    const { engine, luna, session } = await connected();
    const other = await Luna.connect({ port_: engine.port() }); // a page that does not watch /renders
    const s = await other.session();
    const { render } = await s.bounceMain({ outputPath: '/tmp/x.wav' });
    engine.finishRender(render.id, { state: 'completed', remove: true });
    await engine.settled();
    await expect(render.done(1000)).resolves.toBeUndefined();
    await other.close();
    void luna;
    void session;
  });

  it('rejects with the failure and its message once the node is gone', async () => {
    const { engine, session } = await connected();
    const { render } = await session.bounce({ channelUids: ['Vocal'] });
    engine.finishRender(render.id, { state: 'failed', error: 'disk full', remove: true });
    await engine.settled();
    await expect(render.done(1000)).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('disk full') });
  });
});

describe('Luna.Renders', () => {
  it('lists every render, from any client', async () => {
    const { engine, luna, session } = await connected();
    const { render } = await session.bounce({ channelUids: ['Vocal'] });
    await engine.settled();
    expect(luna.renders.refresh().map((r) => r.id)).toContain(render.id);
    await render.delete();
    await engine.settled();
    expect(luna.renders.refresh().map((r) => r.id)).not.toContain(render.id);
  });
});

describe('Luna.Session.bounceRange', () => {
  const B = Luna.TICKS_PER_BEAT;

  /** Finish each render as soon as it starts running. */
  function finishRunning(engine: InstanceType<typeof Luna.MockEngine>, state: 'completed' | 'failed' = 'completed') {
    const timer = setInterval(() => {
      for (const uid of engine.children('/renders')) {
        if (engine.value(`/renders/${uid}`, 'state') === 'running') engine.finishRender(uid, { state });
      }
    }, 5);
    return () => clearInterval(timer);
  }

  it('renders a range of one track to a new source as long as the range, and puts the selection back', async () => {
    const { engine, session } = await connected();
    const ctx = session.context;
    await session.contexts.load();
    await ctx.select({ startTick: B, stopTick: 2 * B });
    const stop = finishRunning(engine);
    try {
      const source = await session.bounceRange({ track: session.tracks.byId('Vocal')!, startTick: 2 * B, stopTick: 6 * B, name: 'Vocal slice' });
      expect(session.sources?.byId(source.id)).toBe(source);
      expect(source.length.value).toBe(2e9); // 4 beats at 120 BPM
      expect(source.name.value).toBe('Vocal slice');
      // No track was added, and the selection is what it was.
      expect(session.tracks.items.map((t) => t.id)).toEqual(['Vocal', 'Bass']);
      expect([ctx.selectionStart.value, ctx.selectionStop.value]).toEqual([B, 2 * B]);
    } finally {
      stop();
    }
  });

  it('takes a uid, and refuses an empty range before rendering', async () => {
    const { engine, session } = await connected();
    await expect(session.bounceRange({ track: 'Bass', startTick: B, stopTick: B })).rejects.toMatchObject({ code: 'out_of_range' });
    expect(engine.children('/renders')).toEqual([]);
    const stop = finishRunning(engine);
    try {
      const source = await session.bounceRange({ track: 'Bass', startTick: 0, stopTick: B });
      expect(source.length.value).toBe(0.5e9);
      expect(source.name.value).toBe('Bounce');
    } finally {
      stop();
    }
  });

  it('rejects when the render fails, filing nothing', async () => {
    const { engine, session } = await connected();
    await session.loadSources();
    const before = session.sources!.items.length;
    const stop = finishRunning(engine, 'failed');
    try {
      await expect(session.bounceRange({ track: 'Vocal', startTick: 0, stopTick: B })).rejects.toMatchObject({ code: 'failed' });
      expect(session.sources!.items.length).toBe(before);
    } finally {
      stop();
    }
  });
});
