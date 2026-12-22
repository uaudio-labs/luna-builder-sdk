/**
 * One call to a connected client.
 *
 * Resolution order:
 * 1. `port_` — use this transport as-is (tests, custom transports).
 * 2. `engine: 'mock'` (or `?engine=mock`) — an in-memory {@link MockEngine}, filled by `setup`,
 *    else by a page-defined `globalThis.LunaMockSetup`, else with {@link MockEngine.demo}.
 * 3. `url` / `host` / `port` — explicit WebSocket target.
 * 4. `?host=` / `?port=` on the page URL — set by LUNA when it opens an Add On.
 * 5. `ws://localhost:4718` — LUNA's engine on this machine. On an `https:` page, `wss://` first,
 *    then `ws://` if that does not open (see `secure`).
 *
 * @example
 * const luna = await Luna.connect();                    // inside LUNA, or LUNA on localhost
 * const luna = await Luna.connect({ port_: engine.port() }); // tests
 * const luna = await Luna.connect({ engine: 'mock', setup: (e) => e.addSession('s', { tracks: ['Vox'] }) });
 */
import { bootWasmEngine, type BootOptions } from '../engine/loader';
import { addDevToolsButton, devToolsRequested } from './devtools';
import type { LogFn, Port } from '../wire/port';
import { MockEngine } from '../wire/mock-port';
import { WasmPort } from '../wire/wasm-port';
import { DEFAULT_LUNA_PORT, WebSocketPort, type SocketConstructor } from '../wire/websocket-port';
import { Client, type Engine } from './client';
import { locationOptions } from './detect';
import { showReadOnlyNotice } from './read-only-notice';
import { ensureWebSession, pageWebSession, type WebSessionRequest } from './web-session';

export interface ConnectOptions {
  /** Which engine to reach: `'luna'` or `'mock'`. Default: infer from the other options and the page URL. */
  engine?: Engine;
  url?: string;
  host?: string;
  port?: number;
  /**
   * `true` for `wss://`, `false` for `ws://`, either with no fallback. Default: on an `https:`
   * page `wss://`, then `ws://` once if that does not open; elsewhere `ws://`. Ignored with `url`.
   *
   * @example
   * const luna = await Luna.connect({ secure: true }); // wss://localhost:4718 only
   */
  secure?: boolean;
  /** Per-request timeout. Default 10 000 ms. */
  requestTimeoutMs?: number;
  /** Injected WebSocket implementation (tests, Node). */
  WebSocket?: SocketConstructor;
  /** Use this transport instead of opening one. Its status is taken as-is. */
  port_?: Port;
  /** @hidden */
  engineUrl?: string;
  /**
   * For `engine: 'mock'`: fill the engine before the client connects. Without it the page's
   * `globalThis.LunaMockSetup` is used, and without that {@link MockEngine.demo}'s session.
   * The client reaches the engine afterwards as `luna.mock`.
   *
   * @example
   * await Luna.connect({ engine: 'mock', setup: (engine) => engine.addSession('s', { tracks: ['Vox', 'Bass'] }) });
   */
  setup?: (engine: MockEngine) => void | Promise<void>;
  /** @hidden */
  wasm?: Omit<BootOptions, 'engineUrl'>;
  /**
   * On the wasm engine with `?debug=1`, add the small floating button that opens the engine
   * tools. Default true; false for an Add On that opens them from its own menu with
   * `luna.showDevTools()`.
   *
   * @hidden
   */
  devToolsButton?: boolean;
  /**
   * On the wasm engine, when another tab of this site already saves its work and so this tab
   * won't (fact 279), show a bar at the top of the page that says so, and that offers a reload
   * once the other tab closes. Default true; false for an Add On that tells the user itself:
   * `luna.wasm?.persistStatus()?.mode === 'readonly'` is that state.
   *
   * @hidden
   */
  readOnlyNotice?: boolean;
  /**
   * On the wasm engine, the session to open when the engine has none: by default what the page's
   * `luna-web-session` meta asks for (`ua-builder eject-wasm` writes it from the manifest's
   * `"web_session": "new"`), else none. `false` opens none whatever the page says.
   *
   * @hidden
   */
  webSession?: WebSessionRequest | false;
  /**
   * Where the connection reports status changes, reconnects, timeouts and listener errors,
   * and the SDK its warnings. Default: warnings and errors to the console.
   *
   * @example
   * await Luna.connect({ log: (level, message) => level !== 'debug' && console.log(level, message) });
   */
  log?: LogFn;
}

export async function connect(options: ConnectOptions = {}): Promise<Client> {
  const client = await open(options);
  if (options.log !== undefined) client.log = options.log;
  if (client.engine === 'wasm' && options.port_ === undefined) {
    const request = options.webSession === undefined ? pageWebSession() : options.webSession;
    if (request) await ensureWebSession(client, request);
  }
  return client;
}

async function open(options: ConnectOptions): Promise<Client> {
  if (options.port_) {
    return new Client(options.port_, options.engine ?? 'mock');
  }
  const fromLocation = locationOptions();
  if (options.engine === 'mock' || (options.engine === undefined && fromLocation.engine === 'mock')) {
    const setup = options.setup ?? (globalThis as { LunaMockSetup?: (engine: MockEngine) => void | Promise<void> }).LunaMockSetup;
    const engine = setup ? new MockEngine() : MockEngine.demo();
    await setup?.(engine);
    await engine.settled();
    return new Client(engine.port(), 'mock');
  }
  if (options.engine === 'wasm' || (options.engine === undefined && fromLocation.engine === 'wasm')) {
    const tools = devToolsRequested();
    const boot: BootOptions = { ...(tools ? { keepOutput: true } : {}), ...(options.wasm ?? {}) };
    if (options.engineUrl !== undefined) boot.engineUrl = options.engineUrl;
    else if (fromLocation.engineUrl !== undefined) boot.engineUrl = fromLocation.engineUrl;
    if (boot.store === undefined && fromLocation.engineStore !== undefined) boot.store = fromLocation.engineStore;
    if (boot.plugins === undefined && fromLocation.enginePlugins !== undefined) boot.plugins = fromLocation.enginePlugins;
    const engine = await bootWasmEngine(boot);
    const port = new WasmPort(engine, options.requestTimeoutMs !== undefined ? { requestTimeoutMs: options.requestTimeoutMs } : {});
    if (tools && options.devToolsButton !== false) addDevToolsButton(engine);
    if (options.readOnlyNotice !== false) showReadOnlyNotice(engine);
    return new Client(port, 'wasm');
  }
  const host = options.host ?? fromLocation.host;
  const port = options.port ?? fromLocation.port ?? DEFAULT_LUNA_PORT;
  const wsOptions: ConstructorParameters<typeof WebSocketPort>[0] = { port };
  if (options.url !== undefined) wsOptions.url = options.url;
  if (host !== undefined) wsOptions.host = host;
  if (options.secure !== undefined) wsOptions.secure = options.secure;
  if (options.requestTimeoutMs !== undefined) wsOptions.requestTimeoutMs = options.requestTimeoutMs;
  if (options.WebSocket !== undefined) wsOptions.WebSocket = options.WebSocket;
  if (options.log !== undefined) wsOptions.log = options.log;
  const wsPort = new WebSocketPort(wsOptions);
  await wsPort.open();
  const engine: Engine = options.engine ?? 'luna';
  return new Client(wsPort, engine);
}
