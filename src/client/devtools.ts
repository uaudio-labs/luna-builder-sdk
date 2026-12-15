/**
 * Dev tools: a floating panel of developer tools for an Add On, shown on `?debug=1`. For now it
 * works with the wasm engine only: a Console for raw requests and the engine's output, and Files
 * for the engine's file system. Tools for other engines can join it as tabs.
 *
 * The panel is not in this bundle. It is a separate script, `luna-devtools.js`, loaded from
 * beside the engine (`<engineUrl>luna-devtools.js`) only when it is asked for, so a page
 * without `?debug=1` never downloads it. `ua-builder serve` serves it at `/__engine/` and
 * `ua-builder eject-wasm` copies it into `__engine/`. The script defines
 * `globalThis.LunaDevTools`, and this file hands it a {@link DevToolsHost}: the only
 * way the panel reaches the engine.
 *
 * @hidden Wasm support is not released.
 */
import { UAError, Unsupported } from '../wire/errors';
import type { AudioHealth, WasmEngine } from '../engine/loader';

/**
 * The panel's script, beside the engine.
 *
 * @hidden
 */
export const DEVTOOLS_FILE = 'luna-devtools.js';

/**
 * The {@link DevToolsHost} shape this SDK hands the panel. The panel refuses another.
 *
 * @hidden
 */
export const DEVTOOLS_HOST_VERSION = 1;

/** The most lines {@link EngineOutput} keeps. */
const OUTPUT_LIMIT = 2000;

/**
 * One line of the engine's output: `print` and `error` from the engine, `state` for its
 * lifecycle, `update` for a subscribed path.
 *
 * @hidden
 */
export interface EngineOutputLine {
  kind: 'print' | 'error' | 'state' | 'update';
  text: string;
  /** When it arrived, in ms since the epoch. */
  time: number;
}

/**
 * The engine's output, buffered so the panel shows what happened before it was opened. Kept
 * only on `?debug=1` from boot, or from the first time the panel opens: every update is a line,
 * and a page that never asks for the panel should not pay for that.
 *
 * @hidden
 */
export class EngineOutput {
  private readonly buffer: EngineOutputLine[] = [];
  private readonly listeners = new Set<(line: EngineOutputLine) => void>();

  /** Every line kept, oldest first. The same objects each call, so a reader can find its place. */
  lines(): EngineOutputLine[] {
    return this.buffer.slice();
  }

  /** Call `listener` with each new line; returns the unsubscribe. */
  listen(listener: (line: EngineOutputLine) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** @internal */
  push(kind: EngineOutputLine['kind'], text: string): void {
    const line: EngineOutputLine = { kind, text, time: Date.now() };
    this.buffer.push(line);
    if (this.buffer.length > OUTPUT_LIMIT) this.buffer.splice(0, this.buffer.length - OUTPUT_LIMIT);
    for (const listener of [...this.listeners]) {
      try {
        listener(line);
      } catch (err) {
        console.warn('Luna dev tools: an output listener failed', err);
      }
    }
  }
}

/**
 * What the panel gets: the engine, reached only through this. Versioned by `version`
 * ({@link DEVTOOLS_HOST_VERSION}), so a panel from another SDK build can say it doesn't fit
 * rather than half-work.
 *
 * @hidden
 */
export interface DevToolsHost {
  version: number;
  /** The SDK's version, for the panel's status line. */
  sdkVersion: string;
  /** Where the engine was loaded from. */
  engineUrl: string;
  /** The engine's Emscripten module: its file system (`FS`), `UAPersist` and `UADownload`. */
  module: unknown;
  /** The engine's last reported state. */
  state(): string;
  /** Audio-path health. */
  audio(): AudioHealth;
  /** OPFS persistence status, when the engine has it. */
  persistStatus(): { mode: string; [k: string]: unknown } | undefined;
  /**
   * Send one request by the server's method number (0 GET, 1 SET, 2 POST, 3 SUBSCRIBE,
   * 4 UNSUBSCRIBE), straight to the engine, past the SDK's Store: it answers what the server
   * holds. Resolves with the reply's data; rejects with an `Error` when the engine is down, or
   * with `{ error, data }` when the server answers with an error.
   */
  raw(method: number, path: string, body: string): Promise<unknown>;
  output: Pick<EngineOutput, 'lines' | 'listen'>;
}

/** What `luna-devtools.js` defines on `globalThis`. */
interface DevToolsScript {
  version: number;
  show(host: DevToolsHost): void;
}

declare const __PACKAGE_VERSION__: string;

/**
 * Whether the page asked for the dev tools: `?debug=1` (or `true`) on its URL, unless the page
 * turns them off with `<meta name="luna-devtools" content="off">` (what `ua-builder eject-wasm`
 * adds unless `--devtools` is passed, as it leaves the panel out).
 *
 * @hidden
 */
export function devToolsRequested(search?: string): boolean {
  const s = search ?? (globalThis as { location?: { search?: string } }).location?.search;
  const debug = new URLSearchParams(s ?? '').get('debug');
  if (debug !== '1' && debug !== 'true') return false;
  type Doc = { querySelector?: (selector: string) => { getAttribute(name: string): string | null } | null };
  const doc = (globalThis as { document?: Doc }).document;
  return doc?.querySelector?.('meta[name="luna-devtools"]')?.getAttribute('content') !== 'off';
}

/** The host for `engine`, built once. */
const hosts = new WeakMap<WasmEngine, DevToolsHost>();

function hostFor(engine: WasmEngine): DevToolsHost {
  let host = hosts.get(engine);
  if (!host) {
    const output = engine.keepOutput();
    host = {
      version: DEVTOOLS_HOST_VERSION,
      sdkVersion: __PACKAGE_VERSION__,
      engineUrl: engine.engineUrl,
      module: engine.module,
      state: () => engine.state,
      audio: () => engine.audio(),
      persistStatus: () => engine.persistStatus(),
      raw: (method, path, body) => engine.rawRequest(method, path, body),
      output: { lines: () => output.lines(), listen: (l) => output.listen(l) },
    };
    hosts.set(engine, host);
  }
  return host;
}

let loading: Promise<DevToolsScript> | undefined;

/** Load `luna-devtools.js` from beside the engine, once per page. */
function loadScript(engineUrl: string): Promise<DevToolsScript> {
  const g = globalThis as { LunaDevTools?: DevToolsScript; document?: Document };
  if (g.LunaDevTools) return Promise.resolve(g.LunaDevTools);
  loading ??= new Promise<DevToolsScript>((resolve, reject) => {
    const doc = g.document;
    if (!doc) {
      reject(new Unsupported('the dev tools need a browser page'));
      return;
    }
    const script = doc.createElement('script');
    script.src = `${engineUrl}${DEVTOOLS_FILE}`;
    script.onload = () => {
      if (g.LunaDevTools) resolve(g.LunaDevTools);
      else reject(new UAError('devtools', `${script.src} loaded but defined no LunaDevTools`));
    };
    script.onerror = () => reject(new UAError('devtools', `could not load ${script.src}: is ${DEVTOOLS_FILE} served beside the engine?`));
    doc.head.appendChild(script);
  }).catch((err: unknown) => {
    loading = undefined;
    throw err;
  });
  return loading;
}

/**
 * Show the dev tools for `engine`, loading the panel's script on first use.
 *
 * @hidden
 */
export async function showDevTools(engine: WasmEngine): Promise<void> {
  const script = await loadScript(engine.engineUrl);
  if (script.version !== DEVTOOLS_HOST_VERSION) {
    throw new UAError('devtools', `${DEVTOOLS_FILE} expects dev tools host ${script.version}, this SDK gives ${DEVTOOLS_HOST_VERSION}: serve the one from the same SDK build`);
  }
  script.show(hostFor(engine));
}

/** The button's id, so a second connect() doesn't add another. */
const BUTTON_ID = 'luna-devtools-button';

/**
 * Add the small floating button that opens the dev tools: bottom left, faint until hovered.
 * Does nothing without a document, or when the page already has it.
 *
 * @hidden
 */
export function addDevToolsButton(engine: WasmEngine): void {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc?.body || doc.getElementById(BUTTON_ID)) return;
  const button = doc.createElement('button');
  button.id = BUTTON_ID;
  button.type = 'button';
  button.textContent = 'Dev tools';
  button.title = 'Dev tools (?debug=1)';
  button.setAttribute(
    'style',
    [
      'position:fixed',
      'left:8px',
      'bottom:8px',
      'z-index:2147483646',
      'padding:3px 8px',
      'font:500 11px/1.4 system-ui,-apple-system,sans-serif',
      'color:#fff',
      'background:rgba(30,30,34,0.85)',
      'border:1px solid rgba(255,255,255,0.25)',
      'border-radius:999px',
      'cursor:pointer',
      'opacity:0.55',
    ].join(';'),
  );
  button.addEventListener('mouseenter', () => (button.style.opacity = '1'));
  button.addEventListener('mouseleave', () => (button.style.opacity = '0.55'));
  button.addEventListener('click', () => {
    showDevTools(engine).catch((err: unknown) => console.error('Luna dev tools:', err));
  });
  doc.body.appendChild(button);
}
