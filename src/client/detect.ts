/**
 * Where am I running? LUNA opens an Add On page with `?port=<engine port>` (and optionally
 * `?host=`) appended to the URL. That is the only signal an Add On gets, so it is the switch
 * between "inside LUNA" and "a plain web page".
 */
import { DEFAULT_LUNA_PORT } from '../wire/websocket-port';
import type { AddOnTarget } from '../model/gui';
import type { Engine } from './client';

export interface LocationOptions {
  host?: string;
  port?: number;
  /** `?engine=mock` asks for an in-memory {@link MockEngine}; `?engine=luna` for LUNA. */
  engine?: Engine;
  /** @hidden */
  engineUrl?: string;
  /** @hidden The site whose browser storage the wasm engine keeps its files in: `<meta name="luna-engine-store">`. */
  engineStore?: string;
  /**
   * @hidden The plug-ins the wasm engine loads, exactly (empty for none): `?engine_plugins=a,b`,
   * else `<meta name="luna-engine-plugins" content="a,b">`. Absent: the engine's default set.
   */
  enginePlugins?: string[];
}

/** `a,b` as `['a', 'b']`, blanks dropped. */
function idList(text: string): string[] {
  return text.split(',').map((id) => id.trim()).filter(Boolean);
}

function search(): string | undefined {
  const loc = (globalThis as { location?: { search?: string } }).location;
  return typeof loc?.search === 'string' ? loc.search : undefined;
}

type Doc = { baseURI?: string; querySelector?: (selector: string) => { getAttribute(name: string): string | null } | null };

/** The `content` of the page's `<meta name="<name>">`, if any. */
function pageMeta(name: string): string | undefined {
  const doc = (globalThis as { document?: Doc }).document;
  return doc?.querySelector?.(`meta[name="${name}"]`)?.getAttribute('content') ?? undefined;
}

/** The engine the page itself names in `<meta name="luna-engine" content="...">`, if any. */
function pageEngine(): Engine | undefined {
  const engine = pageMeta('luna-engine');
  return engine === 'wasm' || engine === 'luna' || engine === 'mock' ? engine : undefined;
}

/**
 * The wasm engine's folder the page names in `<meta name="luna-engine-url" content="...">`, made
 * absolute against the page's own URL: `ua-builder eject-wasm` writes it relative to each page,
 * so an ejected site works from any folder of its host.
 */
function pageEngineUrl(): string | undefined {
  const url = pageMeta('luna-engine-url');
  if (!url) return undefined;
  const base = (globalThis as { document?: Doc }).document?.baseURI;
  try {
    return base ? new URL(url, base).href : url;
  } catch {
    return url;
  }
}

/** `host` and `port` from the page URL, if present. */
export function locationOptions(): LocationOptions {
  const out: LocationOptions = {};
  // `ua-builder eject-wasm` marks its pages with a meta tag: a hosted page gets no `?engine=`.
  // The URL still wins, and LUNA opening the page (`?port=`) always means LUNA.
  const s = search();
  const params = new URLSearchParams(s ?? '');
  if (!params.has('engine') && !params.has('port')) {
    const engine = pageEngine();
    if (engine) out.engine = engine;
  }
  const metaEngineUrl = pageEngineUrl();
  if (metaEngineUrl) out.engineUrl = metaEngineUrl;
  const store = pageMeta('luna-engine-store');
  if (store) out.engineStore = store;
  const plugins = pageMeta('luna-engine-plugins');
  if (plugins !== undefined) out.enginePlugins = idList(plugins);
  if (!s) return out;
  const host = params.get('host');
  const port = params.get('port');
  if (host) out.host = host;
  if (port && Number.isFinite(Number(port))) out.port = Number(port);
  const engine = params.get('engine');
  if (engine === 'wasm' || engine === 'luna' || engine === 'mock') out.engine = engine;
  const engineUrl = params.get('engine_url');
  if (engineUrl) out.engineUrl = engineUrl;
  const enginePlugins = params.get('engine_plugins');
  if (enginePlugins !== null) out.enginePlugins = idList(enginePlugins);
  return out;
}

/**
 * The host LUNA loaded this Add On page in, from the `?target=` it puts on the page URL (fact 144):
 * `'window'`, `'browser'`, `'editor'`, `'app'` or `'page'`, or `'remote'` on a page LUNA opened in a
 * browser on another device (manifest `targets` lists `"remote"`). `undefined` outside LUNA and on a
 * LUNA older than the parameter. Synchronous, so a page that lists several manifest `targets` can lay
 * itself out for its host before it connects. LUNA reloads the page when the user moves it to
 * another host, so it never changes while the page runs.
 *
 * @example
 * document.body.classList.add(`host-${Luna.addOnTarget() ?? 'window'}`);
 */
export function addOnTarget(): AddOnTarget | 'remote' | undefined {
  const target = new URLSearchParams(search() ?? '').get('target');
  // 'remote': the page is open in a browser on another device, through LUNA's Open on Device
  // gateway, which puts ?target=remote on the URL.
  return target === 'window' || target === 'browser' || target === 'editor' || target === 'app' || target === 'page' || target === 'remote' ? target : undefined;
}

/**
 * True on a page LUNA opened in a browser on another device (`?target=remote`): no webview
 * bridge, and LUNA's dialogs would open on the computer, not in front of the user.
 * @internal
 */
export function isRemoteDevice(): boolean {
  return addOnTarget() === 'remote';
}

/** True when the page was opened by LUNA (a `?port=` is on the URL). */
export function isEmbeddedInLuna(): boolean {
  return locationOptions().port !== undefined;
}

/** True when the page is talking to LUNA's own engine on its default port. */
export function isLunaEnginePort(port: number | undefined): boolean {
  return port === DEFAULT_LUNA_PORT;
}

/** True when LUNA's native webview bridge is present. */
export function hasNativeBridge(): boolean {
  const w = globalThis as { lunaAPI?: { setAcceptsFileDrops?: unknown } };
  return typeof w.lunaAPI?.setAcceptsFileDrops === 'function';
}
