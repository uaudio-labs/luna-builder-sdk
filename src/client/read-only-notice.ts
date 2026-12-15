/**
 * @hidden Wasm support is not released.
 *
 * The bar a read-only tab shows. The wasm engine saves a store from one tab at a time (fact 279):
 * a second tab of the same site restores read-only and never saves, and stays so after the
 * saving tab closes, since it asks for the lock only at boot (fact 280). Without a word, its
 * edits are lost on reload. `Luna.connect()` shows this bar on such a tab
 * (`readOnlyNotice: false` turns it off), and watches the saving tab's lock: once nobody holds
 * it, the bar offers a reload, which makes this tab the one that saves.
 */
import type { WasmEngine } from '../engine/loader';

/** The bar's host element, one per page. */
export const READ_ONLY_NOTICE_ID = 'luna-read-only-notice';

/** What the bar says while another tab saves the site's own store: another tab of this Add On. */
export const READ_ONLY_TEXT =
  "This Add On is open in another tab, and only that tab can save changes. Changes you make in this tab won't be saved.";

/**
 * What it says on the shared store (`"web_store": "shared"`, a page without a site, an engine from
 * before site stores): the tab that saves may be another Add On's.
 */
export const SHARED_READ_ONLY_TEXT =
  "Another tab is sharing storage with this one, and only that tab can save changes. Changes you make in this tab won't be saved.";

/** What it says once that tab has closed. */
export const FREED_TEXT =
  'Other tabs have closed. Reload to allow saving in this tab. Note: You will lose any changes made in this tab.';

/** How often the bar checks the saving tab's lock. */
const WATCH_MS = 3000;

/** The part of a Web Lock manager the bar reads. */
interface LockQuery {
  query(): Promise<{ held?: { name?: string }[] }>;
}

/** What the bar needs from the engine. */
export type NoticeEngine = Pick<WasmEngine, 'persistStatus' | 'storeLock'>;

/** @internal Test seams. */
export interface ReadOnlyNoticeEnv {
  locks?: LockQuery | undefined;
  reload?: () => void;
  intervalMs?: number;
}

/** The bar on the page. */
export interface ReadOnlyNotice {
  /** The bar's host, its parts in an open shadow root. */
  readonly element: HTMLElement;
  /** `'busy'` while another tab holds the store's lock, `'free'` once none does. */
  readonly state: 'busy' | 'free';
  /** Check the lock now instead of waiting for the next tick. */
  check(): Promise<void>;
  /** Stop watching and take the bar off the page. */
  dispose(): void;
}

/** True when this tab restored read-only: another tab saves its store. */
export function isReadOnly(engine: NoticeEngine): boolean {
  return engine.persistStatus()?.mode === 'readonly';
}

const STYLE = `
:host { all: initial; }
.bar {
  position: fixed; top: 0; left: 0; right: 0; z-index: 2147483646;
  display: flex; align-items: center; gap: 12px;
  padding: 8px 12px;
  font: 13px/1.4 system-ui, -apple-system, sans-serif;
  color: #fff; background: rgba(30, 30, 34, 0.96);
  border-bottom: 2px solid #e0a030;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.35);
}
.bar[hidden] { display: none; }
.text { flex: 1; }
button {
  font: inherit; color: inherit; cursor: pointer;
  background: transparent; border: 1px solid rgba(255, 255, 255, 0.35); border-radius: 999px;
  padding: 2px 12px;
}
button[hidden] { display: none; }
.close { border: none; padding: 2px 6px; font-size: 16px; line-height: 1; opacity: 0.75; }
.close:hover { opacity: 1; }
`;

/**
 * Show the read-only bar when `engine` restored read-only; undefined when it saves, without a
 * document, or when the bar is already up. Waits for the body when called before it exists.
 */
export function showReadOnlyNotice(engine: NoticeEngine, env: ReadOnlyNoticeEnv = {}): ReadOnlyNotice | undefined {
  if (!isReadOnly(engine)) return undefined;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || doc.getElementById(READ_ONLY_NOTICE_ID)) return undefined;

  // The engine names the site of a site store; the shared store, and engines from before site
  // stores, have none.
  const site = engine.persistStatus()?.['site'];
  const busyText = typeof site === 'string' && site !== '' ? READ_ONLY_TEXT : SHARED_READ_ONLY_TEXT;

  const host = doc.createElement('div');
  host.id = READ_ONLY_NOTICE_ID;
  const root = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = STYLE;
  const bar = doc.createElement('div');
  bar.className = 'bar';
  bar.setAttribute('role', 'status');
  const text = doc.createElement('span');
  text.className = 'text';
  text.textContent = busyText;
  const reload = doc.createElement('button');
  reload.type = 'button';
  reload.className = 'reload';
  reload.textContent = 'Reload';
  reload.hidden = true;
  const close = doc.createElement('button');
  close.type = 'button';
  close.className = 'close';
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Dismiss');
  bar.append(text, reload, close);
  root.append(style, bar);

  const doReload = env.reload ?? (() => globalThis.location?.reload());
  reload.addEventListener('click', () => doReload());
  close.addEventListener('click', () => {
    bar.hidden = true;
  });

  const attach = (): void => {
    if (!host.isConnected) doc.body?.appendChild(host);
  };
  if (doc.body) attach();
  else doc.addEventListener('DOMContentLoaded', attach, { once: true });

  let state: 'busy' | 'free' = 'busy';
  const lock = engine.storeLock();
  const locks = 'locks' in env ? env.locks : (globalThis as { navigator?: { locks?: LockQuery } }).navigator?.locks;

  const check = async (): Promise<void> => {
    if (!lock || !locks) return;
    let held: boolean;
    try {
      const snapshot = await locks.query();
      held = (snapshot.held ?? []).some((l) => l.name === lock);
    } catch {
      return;
    }
    const next = held ? 'busy' : 'free';
    if (next === state) return;
    state = next;
    text.textContent = next === 'free' ? FREED_TEXT : busyText;
    reload.hidden = next !== 'free';
    // News the user dismissed nothing of: show the bar again.
    if (next === 'free') bar.hidden = false;
  };

  const timer = lock && locks ? setInterval(() => void check(), env.intervalMs ?? WATCH_MS) : undefined;

  return {
    element: host,
    get state() {
      return state;
    },
    check,
    dispose() {
      if (timer !== undefined) clearInterval(timer);
      doc.removeEventListener('DOMContentLoaded', attach);
      host.remove();
    },
  };
}
