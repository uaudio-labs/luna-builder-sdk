// @vitest-environment jsdom
/**
 * The read-only bar (SUB-833): a second tab of a site restores read-only and never saves
 * (fact 279), and stays so after the saving tab closes (fact 280). `Luna.connect()` says so on
 * the page, and offers a reload once the saving tab's lock is free.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { resetWasmBoot, type BootOptions, type WasmHooks, type WasmModule } from '../../src/engine/loader';
import { Luna } from '../../src/index';
import {
  FREED_TEXT,
  READ_ONLY_NOTICE_ID,
  READ_ONLY_TEXT,
  SHARED_READ_ONLY_TEXT,
  showReadOnlyNotice,
  type NoticeEngine,
  type ReadOnlyNotice,
} from '../../src/client/read-only-notice';

const LOCK = 'ua-luna-engine-opfs:com.example.site';

function engine(mode: string, site: string | null = 'com.example.site'): NoticeEngine {
  return { persistStatus: () => ({ mode, site }), storeLock: () => LOCK };
}

/** A Web Lock manager whose held locks the test sets. */
function locks(held: string[]) {
  return { held, query: async () => ({ held: held.map((name) => ({ name })) }) };
}

function parts(notice: ReadOnlyNotice) {
  const root = notice.element.shadowRoot!;
  return {
    bar: root.querySelector<HTMLElement>('.bar')!,
    text: root.querySelector<HTMLElement>('.text')!.textContent,
    reload: root.querySelector<HTMLButtonElement>('.reload')!,
    close: root.querySelector<HTMLButtonElement>('.close')!,
  };
}

const notices: ReadOnlyNotice[] = [];
function show(e: NoticeEngine, env: Parameters<typeof showReadOnlyNotice>[1] = {}): ReadOnlyNotice | undefined {
  const notice = showReadOnlyNotice(e, { intervalMs: 60_000, ...env });
  if (notice) notices.push(notice);
  return notice;
}

afterEach(() => {
  for (const n of notices.splice(0)) n.dispose();
  resetWasmBoot();
  document.body.innerHTML = '';
});

describe('the read-only bar', () => {
  it('shows on a read-only tab, and on no other', () => {
    for (const mode of ['active', 'disabled', 'unsupported', 'error']) expect(show(engine(mode), { locks: locks([LOCK]) })).toBeUndefined();
    expect(document.getElementById(READ_ONLY_NOTICE_ID)).toBeNull();

    const notice = show(engine('readonly'), { locks: locks([LOCK]) })!;
    expect(document.getElementById(READ_ONLY_NOTICE_ID)).toBe(notice.element);
    const { bar, text, reload } = parts(notice);
    expect(bar.getAttribute('role')).toBe('status');
    expect(text).toBe(READ_ONLY_TEXT);
    expect(reload.hidden).toBe(true);
    // One per page.
    expect(show(engine('readonly'), { locks: locks([LOCK]) })).toBeUndefined();
  });

  it("says another tab shares the storage on the shared store, where the saving tab may be another Add On's", async () => {
    const manager = locks(['ua-luna-engine-opfs']);
    const shared = show({ persistStatus: () => ({ mode: 'readonly', site: null }), storeLock: () => 'ua-luna-engine-opfs' }, { locks: manager })!;
    expect(parts(shared).text).toBe(SHARED_READ_ONLY_TEXT);
    // Back to it, not the site wording, when another tab takes the lock after it was free.
    manager.held.length = 0;
    await shared.check();
    manager.held.push('ua-luna-engine-opfs');
    await shared.check();
    expect(parts(shared).text).toBe(SHARED_READ_ONLY_TEXT);
    shared.dispose();

    // An engine from before site stores reports no site: it has only the shared store.
    expect(parts(show({ persistStatus: () => ({ mode: 'readonly' }), storeLock: () => 'ua-luna-engine-opfs' }, { locks: manager })!).text).toBe(SHARED_READ_ONLY_TEXT);
  });

  it('can be dismissed', () => {
    const notice = show(engine('readonly'), { locks: locks([LOCK]) })!;
    parts(notice).close.click();
    expect(parts(notice).bar.hidden).toBe(true);
  });

  it('offers a reload once nobody holds the lock, shown again if it was dismissed', async () => {
    const manager = locks([LOCK, 'something-else']);
    let reloads = 0;
    const notice = show(engine('readonly'), { locks: manager, reload: () => reloads++ })!;
    parts(notice).close.click();

    await notice.check();
    expect(notice.state).toBe('busy');
    expect(parts(notice).bar.hidden).toBe(true);

    manager.held.splice(0, manager.held.length, 'something-else');
    await notice.check();
    expect(notice.state).toBe('free');
    const { bar, text, reload } = parts(notice);
    expect(bar.hidden).toBe(false);
    expect(text).toBe(FREED_TEXT);
    expect(reload.hidden).toBe(false);
    reload.click();
    expect(reloads).toBe(1);
  });

  it('goes back to saying another tab saves when one takes the lock first', async () => {
    const manager = locks([]);
    const notice = show(engine('readonly'), { locks: manager })!;
    await notice.check();
    expect(notice.state).toBe('free');
    manager.held.push(LOCK);
    await notice.check();
    expect(notice.state).toBe('busy');
    expect(parts(notice).text).toBe(READ_ONLY_TEXT);
    expect(parts(notice).reload.hidden).toBe(true);
  });

  it('still shows, without the watch, when the lock or the lock manager is unknown', async () => {
    const noLock = show({ persistStatus: () => ({ mode: 'readonly' }), storeLock: () => undefined }, { locks: locks([]) })!;
    await noLock.check();
    expect(noLock.state).toBe('busy');
    noLock.dispose();
    expect(document.getElementById(READ_ONLY_NOTICE_ID)).toBeNull();

    const noManager = show(engine('readonly'), { locks: undefined })!;
    await noManager.check();
    expect(noManager.state).toBe('busy');
  });

  it('waits for the body when the page has none yet', () => {
    document.documentElement.removeChild(document.body);
    const notice = show(engine('readonly'), { locks: locks([LOCK]) })!;
    expect(notice.element.isConnected).toBe(false);
    document.documentElement.appendChild(document.createElement('body'));
    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect(notice.element.isConnected).toBe(true);
  });
});

/** The fake engine module, reporting a persistence mode and lock as the real one does. */
class FakeModule implements WasmModule {
  nextId = 1;
  constructor(readonly mode: string) {}
  UAPersist = { STORE_LOCK: LOCK, status: () => ({ mode: this.mode }) };
  ccall(name: string): unknown {
    if (name === 'wasmd_send_export') return this.nextId++;
    if (name === 'wasmd_is_running_export' || name === 'wasmd_audio_state_export') return 1;
    return 0;
  }
}

function booting(mode: string): BootOptions {
  const target: { WasmDeviced?: WasmHooks } = {};
  return {
    hooksTarget_: target,
    resumeOnGesture: false,
    log: () => undefined,
    factory_: async () => {
      queueMicrotask(() => target.WasmDeviced!.onState('running', ''));
      return new FakeModule(mode);
    },
  };
}

describe('connect() on the wasm engine', () => {
  it('puts the bar up on a read-only tab unless readOnlyNotice is false', async () => {
    const luna = await Luna.connect({ engine: 'wasm', wasm: booting('readonly') });
    const bar = document.getElementById(READ_ONLY_NOTICE_ID);
    expect(bar).not.toBeNull();
    expect(luna.wasm?.storeLock()).toBe(LOCK);
    await luna.close();
    bar!.remove();

    resetWasmBoot();
    await (await Luna.connect({ engine: 'wasm', wasm: booting('readonly'), readOnlyNotice: false })).close();
    expect(document.getElementById(READ_ONLY_NOTICE_ID)).toBeNull();

    resetWasmBoot();
    await (await Luna.connect({ engine: 'wasm', wasm: booting('active') })).close();
    expect(document.getElementById(READ_ONLY_NOTICE_ID)).toBeNull();
  });
});
