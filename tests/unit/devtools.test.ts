// @vitest-environment jsdom
/**
 * The dev tools (`src/client/devtools.ts`, the panel in `src/devtools/`): asked for by `?debug=1`,
 * fed by the engine's output from boot, sending raw requests past the port, and loaded from
 * beside the engine only when opened.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootWasmEngine, resetWasmBoot, type WasmEngine, type WasmHooks, type WasmModule } from '../../src/engine/loader';
import { DEVTOOLS_FILE, DEVTOOLS_HOST_VERSION, devToolsRequested, showDevTools, type DevToolsHost } from '../../src/client/devtools';
import { WasmPort } from '../../src/wire/wasm-port';
import { Luna } from '../../src/index';
import { showPanel, statusText } from '../../src/devtools/panel';
import { downloadWorkspaceDB, resetFileSystem, type EngineFS, type EngineModule } from '../../src/devtools/files-actions';

/** Stands in for the Emscripten module: answers sends with ids, and the audio exports. */
class FakeModule implements WasmModule {
  sent: { method: number; path: string; body: string }[] = [];
  nextId = 1;
  hooks!: WasmHooks;
  ccall(name: string, _ret: string | null, _types: string[], args: unknown[]): unknown {
    if (name === 'wasmd_send_export') {
      this.sent.push({ method: args[0] as number, path: args[1] as string, body: args[2] as string });
      return this.nextId++;
    }
    if (name === 'wasmd_is_running_export' || name === 'wasmd_audio_state_export') return 1;
    return 0;
  }
}

/** Boot the loader on a fake module that prints a line and reports its states. */
async function boot(keepOutput: boolean): Promise<{ mod: FakeModule; engine: WasmEngine; target: { WasmDeviced?: WasmHooks } }> {
  resetWasmBoot();
  const mod = new FakeModule();
  const target: { WasmDeviced?: WasmHooks } = {};
  const engine = await bootWasmEngine({
    hooksTarget_: target,
    keepOutput,
    resumeOnGesture: false,
    factory_: async (options) => {
      (options['print'] as (t: string) => void)('deviced ready');
      queueMicrotask(() => {
        target.WasmDeviced!.onState('booting', '');
        target.WasmDeviced!.onState('running', '');
      });
      return mod;
    },
    log: () => undefined,
  });
  mod.hooks = target.WasmDeviced!;
  return { mod, engine, target };
}

/** A host for the panel, over a fake file system. */
function fakeHost(overrides: Partial<DevToolsHost> = {}): DevToolsHost & { lines: Luna.EngineOutput } {
  const lines = new Luna.EngineOutput();
  const files: Record<string, string> = { '/home/web_user/notes.txt': 'hello' };
  const dirs = new Set(['/', '/home', '/home/web_user']);
  const mode = (path: string) => (dirs.has(path) ? 0o40000 : 0o100000);
  const FS = {
    readdir: (path: string) => ['.', '..', ...[...dirs, ...Object.keys(files)].filter((p) => p !== path && p.slice(0, p.lastIndexOf('/') || 1) === path).map((p) => p.slice(p.lastIndexOf('/') + 1))],
    stat: (path: string) => ({ mode: mode(path), size: files[path]?.length ?? 0, mtime: new Date(0) }),
    lstat: (path: string) => ({ mode: mode(path), size: files[path]?.length ?? 0, mtime: new Date(0) }),
    isDir: (m: number) => (m & 0o170000) === 0o40000,
    isFile: (m: number) => (m & 0o170000) === 0o100000,
    isLink: () => false,
    readlink: () => '',
  };
  return {
    version: DEVTOOLS_HOST_VERSION,
    sdkVersion: '9.9.9',
    engineUrl: '/__engine/',
    module: { FS },
    state: () => 'running',
    audio: () => ({ contextState: 1, callbacks: 0, underruns: 0, peak: 0, inputState: 0, inputPeak: 0 }),
    persistStatus: () => ({ mode: 'writer' }),
    raw: async () => ({ ok: true }),
    output: lines,
    lines,
    ...overrides,
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 0) as unknown as number);
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { LunaDevTools?: unknown }).LunaDevTools;
  document.body.replaceChildren();
  document.head.replaceChildren();
  history.replaceState(null, '', '/');
});

describe('dev tools: asking for them', () => {
  it('is ?debug=1 or ?debug=true, nothing else', () => {
    expect(devToolsRequested('?debug=1')).toBe(true);
    expect(devToolsRequested('?engine=wasm&debug=true')).toBe(true);
    expect(devToolsRequested('?debug=0')).toBe(false);
    expect(devToolsRequested('')).toBe(false);
    history.replaceState(null, '', '/?debug=1');
    expect(devToolsRequested()).toBe(true);
  });

  it('is nothing on a page that turns the tools off (as eject-wasm makes by default)', () => {
    const meta = document.createElement('meta');
    meta.name = 'luna-devtools';
    meta.content = 'off';
    document.head.append(meta);
    expect(devToolsRequested('?debug=1')).toBe(false);
  });
});

describe('dev tools: the output feed', () => {
  it('keeps the output from boot when asked: prints, states and updates', async () => {
    const { engine, target } = await boot(true);
    target.WasmDeviced!.onUpdate('/sessions', '{"value":1}');
    const lines = engine.output!.lines().map((l) => `${l.kind} ${l.text}`);
    expect(lines).toEqual(['print deviced ready', 'state booting', 'state running', 'update /sessions  {"value":1}']);
  });

  it('keeps nothing until something asks, then from then on', async () => {
    const { engine, target } = await boot(false);
    expect(engine.output).toBeUndefined();
    target.WasmDeviced!.onUpdate('/a', '1');
    const output = engine.keepOutput();
    target.WasmDeviced!.onUpdate('/b', '2');
    expect(output.lines().map((l) => l.text)).toEqual(['/b  2']);
    expect(engine.keepOutput()).toBe(output);
  });

  it('caps the feed and tells listeners, one failing listener not stopping the others', () => {
    const output = new Luna.EngineOutput();
    const seen: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    output.listen(() => {
      throw new Error('boom');
    });
    const stop = output.listen((l) => seen.push(l.text));
    for (let i = 0; i < 2005; i++) output.push('print', String(i));
    stop();
    output.push('print', 'after');
    expect(output.lines()).toHaveLength(2000);
    expect(output.lines()[0]!.text).toBe('6');
    expect(seen).toHaveLength(2005);
  });
});

describe('dev tools: raw requests', () => {
  it('goes past the port: the reply answers the request, and the port never sees it', async () => {
    const { mod, engine } = await boot(false);
    const port = new WasmPort(engine, { requestTimeoutMs: 500 });
    const portReply = vi.spyOn(port as unknown as { handleReply: () => void }, 'handleReply');
    engine.attach((id, error, json) => (port as unknown as { handleReply: (i: number, e: string, j: string) => void }).handleReply(id, error, json), () => undefined);
    const reply = engine.rawRequest(0, '/sessions', '');
    expect(mod.sent.at(-1)).toEqual({ method: 0, path: '/sessions', body: '' });
    mod.hooks.onReply(mod.nextId - 1, '', '{"children":[]}');
    await expect(reply).resolves.toEqual({ children: [] });
    expect(portReply).not.toHaveBeenCalled();
    // A reply to the port's own request still reaches it.
    mod.hooks.onReply(42, '', '{}');
    expect(portReply).toHaveBeenCalledTimes(1);
  });

  it('rejects with the server error and its data, and passes a reply that is not JSON on as it came', async () => {
    const { mod, engine } = await boot(false);
    const failed = engine.rawRequest(2, '/nope', '{}');
    mod.hooks.onReply(mod.nextId - 1, 'not_found', '{"detail":"x"}');
    await expect(failed).rejects.toEqual({ error: 'not_found', data: { detail: 'x' } });
    const plain = engine.rawRequest(0, '/text', '');
    mod.hooks.onReply(mod.nextId - 1, '', 'plain text');
    await expect(plain).resolves.toBe('plain text');
  });

  it('rejects when the engine is not running', async () => {
    const { engine } = await boot(false);
    engine.setState('stopped');
    await expect(engine.rawRequest(0, '/', '')).rejects.toThrow(/not running/);
  });
});

describe('dev tools: connect and open', () => {
  const connectWasm = async (search: string, options: Partial<Luna.ConnectOptions> = {}) => {
    history.replaceState(null, '', `/${search}`);
    resetWasmBoot();
    const target: { WasmDeviced?: WasmHooks } = {};
    return Luna.connect({
      engine: 'wasm',
      ...options,
      wasm: {
        hooksTarget_: target,
        resumeOnGesture: false,
        log: () => undefined,
        factory_: async () => {
          queueMicrotask(() => target.WasmDeviced!.onState('running', ''));
          return new FakeModule();
        },
      },
    });
  };

  it('on ?debug=1 keeps the output from boot and adds the button, and loads nothing yet', async () => {
    const luna = await connectWasm('?engine=wasm&debug=1');
    expect(luna.wasm!.output).toBeDefined();
    expect(document.getElementById('luna-devtools-button')?.textContent).toBe('Dev tools');
    expect(document.querySelector('script')).toBeNull();
  });

  it('without ?debug=1 adds nothing to the page and keeps no output', async () => {
    const luna = await connectWasm('?engine=wasm');
    expect(luna.wasm!.output).toBeUndefined();
    expect(document.getElementById('luna-devtools-button')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
  });

  it('leaves the button out for an Add On that opens the tools from its own menu', async () => {
    const luna = await connectWasm('?engine=wasm&debug=1', { devToolsButton: false });
    expect(document.getElementById('luna-devtools-button')).toBeNull();
    const show = vi.fn();
    (globalThis as { LunaDevTools?: unknown }).LunaDevTools = { version: DEVTOOLS_HOST_VERSION, show };
    await luna.showDevTools();
    const host = show.mock.calls[0]![0] as DevToolsHost;
    expect(host.version).toBe(DEVTOOLS_HOST_VERSION);
    expect(host.engineUrl).toBe('/__engine/');
    expect(host.state()).toBe('running');
    expect(host.output.lines().some((l) => l.text === 'running')).toBe(true);
  });

  it('loads the panel from beside the engine, and says so when it is not served there', async () => {
    const { engine } = await boot(false);
    const shown = showDevTools(engine);
    const script = document.head.querySelector('script')!;
    expect(script.getAttribute('src')).toBe(`/__engine/${DEVTOOLS_FILE}`);
    script.dispatchEvent(new Event('error'));
    await expect(shown).rejects.toThrow(/served beside the engine/);
  });

  it('refuses a panel built for another host version', async () => {
    const { engine } = await boot(false);
    (globalThis as { LunaDevTools?: unknown }).LunaDevTools = { version: 99, show: vi.fn() };
    await expect(showDevTools(engine)).rejects.toThrow(/expects dev tools host 99/);
  });

  it('is unsupported off the wasm engine', async () => {
    const luna = await Luna.connect({ engine: 'mock' });
    await expect(luna.showDevTools()).rejects.toMatchObject({ code: 'unsupported' });
  });
});

describe('dev tools: the panel', () => {
  const panelRoot = () => document.getElementById('luna-devtools')!.shadowRoot!;
  const button = (label: string) => [...panelRoot().querySelectorAll('button')].find((b) => b.textContent === label)!;

  it('sends a Console request and shows the reply, and follows the engine output', async () => {
    const raw = vi.fn(async () => ({ name: 'Demo' }));
    const host = fakeHost({ raw });
    host.lines.push('print', 'before opening');
    showPanel(host);
    const root = panelRoot();
    const path = root.querySelector<HTMLInputElement>('input[aria-label="UANet path"]')!;
    path.value = '/sessions/abc/name';
    button('Send').click();
    await settle();
    expect(raw).toHaveBeenCalledWith(0, '/sessions/abc/name', '');
    expect(root.textContent).toContain('"name": "Demo"');
    host.lines.push('error', 'after opening');
    await settle();
    await settle();
    expect(root.textContent).toContain('before opening');
    expect(root.textContent).toContain('after opening');
  });

  it('runs the read-only shell over the engine file system', () => {
    showPanel(fakeHost());
    button('Files').click();
    const input = panelRoot().querySelector<HTMLInputElement>('input[aria-label="Shell command"]')!;
    input.value = 'ls';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(panelRoot().textContent).toContain('notes.txt');
  });

  it('keeps keys pressed in the panel from reaching the Add On', () => {
    showPanel(fakeHost());
    const onKey = vi.fn();
    document.addEventListener('keydown', onKey);
    panelRoot().querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, composed: true }));
    document.removeEventListener('keydown', onKey);
    expect(onKey).not.toHaveBeenCalled();
  });

  it('says how the engine is doing in its status line', () => {
    expect(statusText(fakeHost())).toEqual({ text: 'engine running · audio running · storage writer · SDK 9.9.9 · /__engine/', ok: true });
    const down = statusText(fakeHost({ state: () => 'error', persistStatus: () => undefined }));
    expect(down.ok).toBe(false);
    expect(down.text).toContain('storage off');
  });
});

describe('dev tools: Files actions', () => {
  it('zips workspace.db with its WAL file, and cleans up the staging copies', async () => {
    const written: string[] = [];
    const removed: string[] = [];
    const FS = {
      analyzePath: () => ({ exists: true }),
      readFile: () => new Uint8Array(10),
      writeFile: (p: string) => written.push(p),
      mkdir: () => undefined,
      readdir: () => ['.', '..', 'workspace.db', 'workspace.db-wal'],
      unlink: (p: string) => removed.push(p),
      rmdir: (p: string) => removed.push(p),
    } as unknown as EngineFS;
    const saveBlob = vi.fn();
    const mod: EngineModule = { FS, UADownload: { zipFolder: async () => ({ blob: new Blob(['zip']) }), saveBlob } };
    const result = await downloadWorkspaceDB(mod);
    expect(written).toEqual(['/tmp/workspace_db/workspace.db', '/tmp/workspace_db/workspace.db-wal']);
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'workspace_db.zip');
    expect(result).toContain('extract both files');
    expect(removed).toContain('/tmp/workspace_db');
  });

  it('asks before a reset, and refuses one while another tab writes', async () => {
    const erase = vi.fn(async () => undefined);
    const reload = vi.fn();
    const persist = (mode: string): EngineModule => ({ UAPersist: { OPFS_DIR: 'luna', status: () => ({ mode }), erase } });
    await expect(resetFileSystem(persist('writer'), () => false, reload)).resolves.toBe('reset cancelled');
    expect(erase).not.toHaveBeenCalled();
    await expect(resetFileSystem(persist('readonly'), () => true, reload)).rejects.toThrow(/write lock/);
    await resetFileSystem(persist('writer'), () => true, reload);
    expect(erase).toHaveBeenCalled();
    expect(reload).toHaveBeenCalled();
  });
});
