/**
 * The `/sessions` node: open sessions, the focused one, and the commands that open and
 * create sessions.
 *
 * @example
 * await luna.sessions.ready();
 * luna.sessions.items.map((s) => s.name.value);
 * luna.sessions.onChange(() => render(luna.sessions.items));
 * luna.sessions.focused.value?.uid;
 * const s = await luna.sessions.create({ name: 'Demo' });   // created, loaded, ready
 * const t = await luna.sessions.createFromTemplate({ templatePackageUid: uid, name: 'Song' });
 */
import type { Client } from '../client/client';
import { derived, writable, type List, type Prop, type WritableProp } from '../store/prop';
import { RequestTimeout } from '../wire/errors';
import type { Unsubscribe } from '../wire/port';
import { Collection, type PropKey } from './collection';
import { Node } from './node';
import { forgetOnFailure } from './once';
import { Session } from './session';

/**
 * The kind of session package `new_session` makes. LUNA's own list; `'default'` is an
 * ordinary session, `'standalone'` one kept in a standalone sessions subfolder named by
 * {@link CreateSessionOptions.standaloneId}.
 */
export type NewSessionType = 'default' | 'multi' | 'history' | 'template' | 'track_preset' | 'device_mixer' | 'volt' | 'standalone';

export interface CreateSessionOptions {
  name: string;
  /** Folder to create the session package in; the engine default when omitted. */
  directoryPath?: string;
  /**
   * The new package's uid, a UUID (dashes are ignored); LUNA makes one when omitted. Give a
   * fixed one so an Add On can find its own session again in `workspace.query()` (the row whose
   * `uid` it is) and reopen it with `sessions.open()` (fact 237).
   */
  sessionPackageUid?: string;
  /** The kind of package; `'default'` when omitted. An unknown value is treated as `'default'` by LUNA. */
  sessionType?: NewSessionType;
  /**
   * With `sessionType: 'standalone'`: the standalone sessions subfolder to create the package
   * in, in place of `directoryPath`.
   */
  standaloneId?: string;
  /** How long to wait for `loaded`. Default 15 000 ms. */
  timeoutMs?: number;
}

export interface CreateFromTemplateOptions {
  /** The template's package uid, from `workspace.templates()`. Dashes are ignored. */
  templatePackageUid: string;
  /** The new session's name. */
  name: string;
  /** Folder to create the session package in; the engine default when omitted. */
  directoryPath?: string;
  /** How long to wait for `loaded`. Default 15 000 ms. */
  timeoutMs?: number;
}

/**
 * A package uid in the form LUNA keeps it: dashes stripped (as `open_session` does), lower case.
 *
 * @example Luna.normalizePackageUid('7D3C0F9E-2B8A-…') // '7d3c0f9e2b8a…'
 */
export function normalizePackageUid(uid: string | undefined | null): string {
  return typeof uid === 'string' ? uid.replaceAll('-', '').toLowerCase() : '';
}

/** What LUNA's `focused_session` reads with no session open (fact 245). */
const NO_SESSION_UID = '00000000000000000000000000000000';

/** A session uid as LUNA writes them: a v4 UUID without dashes. */
function newSessionUid(): string {
  const uuid = globalThis.crypto?.randomUUID?.()
    ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  return uuid.replaceAll('-', '');
}

/**
 * `luna.sessions.items`: the open sessions, an array like `session.tracks.items`. Before 3.1.3 it
 * was the sessions' {@link Collection}, so it still carries that Collection's methods
 * ({@link LegacySessionItems}) for code written then; use the same methods on `luna.sessions`
 * instead.
 */
export type SessionItems = readonly Session[] & LegacySessionItems;

/**
 * The Collection methods `luna.sessions.items` still carries from before 3.1.3, when it was the
 * Collection. Each is deprecated: use the same method on `luna.sessions`.
 */
export interface LegacySessionItems {
  /** @deprecated `luna.sessions.items` is the array itself. */
  readonly items: readonly Session[];
  /** @deprecated Use `luna.sessions.items`. */
  readonly value: readonly Session[];
  /** @deprecated Use `luna.sessions.byId()`. */
  byId(id: string): Session | undefined;
  /** @deprecated Use `luna.sessions.member()`. */
  member(id: string): Session;
  /** @deprecated Use `luna.sessions.onChange()`. */
  onChange(listener: () => void): Unsubscribe;
  /** @deprecated Use `luna.sessions.onAnyChange()`. */
  onAnyChange(listener: () => void, options?: { props?: ReadonlyArray<PropKey<Session>> }): Unsubscribe;
  /** @deprecated Use `luna.sessions.ready()`, which loads the list. */
  load(): Promise<void>;
  /** @deprecated Use `luna.sessions.reloadList()`. */
  reload(): Promise<void>;
  /** @deprecated Use `luna.sessions.ready()`, which follows the list. */
  watch(options?: { recursive?: boolean }): { ready: Promise<void>; release: Unsubscribe };
  /** @deprecated Use `luna.sessions.membersReady()`. */
  membersReady(): Promise<void>;
}

/** Collection members carried by {@link SessionItems} for code that read `luna.sessions.items` as the Collection. */
const LEGACY_ITEMS_MEMBERS = ['byId', 'member', 'onChange', 'onAnyChange', 'load', 'reload', 'watch', 'membersReady'] as const;

/**
 * The open sessions, and the commands that open and create them. A list like
 * `session.tracks`: `items` is the array, with `byId`, `onChange` and `onAnyChange` beside it.
 *
 * @example
 * await luna.sessions.ready();
 * luna.sessions.onChange(() => (list.textContent = luna.sessions.items.map((s) => s.name.value).join(', ')));
 */
export class Sessions extends Node implements List<Session> {
  /** The open sessions' Collection. */
  private readonly list: Collection<Session>;
  /** {@link items} for the list it was made from, so the array stays the same until the list changes. */
  private itemsCache: { from: readonly Session[]; items: SessionItems } | undefined;
  /**
   * Uid of the focused session, writable; `null` when no session is open (LUNA reports 32
   * zeros then, fact 245).
   */
  readonly focusedUid: WritableProp<string | null>;
  /** The focused Session object, when it is among the open ones. */
  readonly focused: Prop<Session | undefined>;

  private readyPromise: Promise<void> | undefined;
  /** True once {@link ready} has resolved: before it, the list and focus are not read yet. */
  private isReady = false;
  private warnedNotReady = false;

  /** @internal */
  constructor(client: Client) {
    super(client, '/sessions');
    this.list = new Collection<Session>(client, '/sessions', (_path, uid) => new Session(client, uid), { levels: 1, commands: false, flatvalue: true });
    const rawFocus = this.writableProp<string | null>('focused_session');
    this.focusedUid = writable(
      derived<string | null>([rawFocus], () => (rawFocus.value === NO_SESSION_UID ? null : rawFocus.value)),
      (uid) => rawFocus.set(uid),
    );
    this.focused = derived([this.focusedUid, this.list], () => {
      const uid = this.focusedUid.value;
      return uid ? this.list.byId(uid) : undefined;
    });
  }

  /**
   * The open sessions, in LUNA's order. Read after {@link ready}.
   *
   * @example
   * luna.sessions.items.map((s) => s.name.value);
   */
  get items(): SessionItems {
    const from = this.list.items;
    if (this.itemsCache?.from === from) return this.itemsCache.items;
    const items = [...from] as Session[] & Record<string, unknown>;
    const list = this.list;
    const extra: PropertyDescriptorMap = {
      items: { get: () => list.items },
      value: { get: () => list.items },
    };
    for (const name of LEGACY_ITEMS_MEMBERS) {
      const fn = list[name] as (...args: unknown[]) => unknown;
      extra[name] = { value: (...args: unknown[]) => fn.apply(list, args) };
    }
    Object.defineProperties(items, extra);
    Object.freeze(items);
    const result = items as unknown as SessionItems;
    this.itemsCache = { from, items: result };
    return result;
  }

  /** The open sessions, as {@link items}: what makes `luna.sessions` a `Luna.List`. */
  get value(): readonly Session[] {
    return this.list.items;
  }

  /**
   * The open session with uid `id`, or `undefined`.
   *
   * @example
   * const s = luna.sessions.byId(uid);
   */
  byId(id: string): Session | undefined {
    return this.list.byId(id);
  }

  /** The Session for uid `id`, made now if LUNA has not listed it yet (see `Collection.member`). */
  member(id: string): Session {
    return this.list.member(id);
  }

  /**
   * Called when a session opens or closes.
   *
   * @example
   * luna.sessions.onChange(() => render(luna.sessions.items));
   */
  onChange(listener: () => void): Unsubscribe {
    return this.list.onChange(listener);
  }

  /**
   * Called when a session opens or closes, or when any of the named props of an open session
   * changes (see `Collection.onAnyChange`).
   *
   * @example
   * luna.sessions.onAnyChange(() => render(luna.sessions.items), { props: ['name'] });
   */
  onAnyChange(listener: () => void, options: { props?: ReadonlyArray<PropKey<Session>> } = {}): Unsubscribe {
    return this.list.onAnyChange(listener, options);
  }

  /** Resolves once every open session's own properties have been read. */
  membersReady(): Promise<void> {
    return this.list.membersReady();
  }

  /** Read the list of open sessions again, ignoring what {@link ready} read. */
  reloadList(): Promise<void> {
    return this.list.reload();
  }

  /**
   * Subscribe to `/sessions` and load the list, with each open session's own properties
   * (name, `sessionPackageUid`, `loaded`) but not its contents. Idempotent. A session opened
   * later has its properties read as it appears (`await luna.settled()` waits for that).
   */
  ready(): Promise<void> {
    if (!this.readyPromise) {
      const watch = this.client.store.watch('/sessions', { load: { flatvalue: true, commands: false } });
      const ready = watch.ready.then(async () => {
        this.list.refresh();
        await Promise.all(this.list.items.map((s) => this.readHeader(s)));
        this.list.onChange(() => {
          for (const s of this.list.items) void this.readHeader(s);
          this.refreshFocus();
        });
        this.isReady = true;
      });
      // A failed read (a timeout while LUNA loads a big session) is tried again by the next call.
      this.readyPromise = forgetOnFailure(ready, (failed) => {
        if (this.readyPromise !== failed) return;
        watch.release();
        this.readyPromise = undefined;
      });
    }
    return this.readyPromise;
  }

  /**
   * LUNA does not push `focused_session` when a session is loaded over the focused one (fact
   * 245), so `focusedUid` would keep naming the closed session and `focused` would read
   * `undefined`. When the list changes and `focusedUid` is not in it, read it again.
   */
  private refreshFocus(): void {
    const uid = this.focusedUid.value;
    if (!uid || this.list.byId(uid)) return;
    void this.client.store.load(`${this.path}/focused_session`).catch(() => undefined);
  }

  private readonly headers = new WeakSet<Session>();

  /** Read a session's own properties once, so `sessionPackageUid` is known without `ready()`. */
  private readHeader(session: Session): Promise<void> {
    if (this.headers.has(session) || session.sessionPackageUid.value !== undefined) return Promise.resolve();
    this.headers.add(session);
    return this.client.store.load(session.path, { children: false, commands: false, flatvalue: true }).then(
      () => undefined,
      () => { this.headers.delete(session); },
    );
  }

  /**
   * The open session whose package is `packageUid`, or `undefined`. Dashes and case are
   * ignored, so a uid from `workspace.recent()` or `query()` matches however it was written.
   * Call after `ready()`.
   *
   * @example
   * await luna.sessions.ready();
   * const open = luna.sessions.byPackageUid(row.uid);
   * if (open) await luna.sessions.focusedUid.set(open.uid);
   * else await luna.sessions.open(row.uid);
   */
  byPackageUid(packageUid: string): Session | undefined {
    const want = normalizePackageUid(packageUid);
    if (!want) return undefined;
    return this.list.items.find((s) => normalizePackageUid(s.sessionPackageUid.value) === want);
  }

  /**
   * Switch to the session of a package if it is open, else open it: the "open this" of a
   * recent-sessions list.
   *
   * @example
   * row.onclick = () => void luna.sessions.openOrFocus(entry.uid);
   */
  async openOrFocus(packageUid: string, timeoutMs?: number): Promise<Session> {
    await this.ready();
    const open = this.byPackageUid(packageUid);
    if (!open) return this.open(packageUid, timeoutMs);
    if (this.focusedUid.value !== open.uid) await this.focusedUid.set(open.uid);
    return open;
  }

  /**
   * The focused session or, failing that, the first open one; `undefined` when no session is
   * open. Call it after `await luna.sessions.ready()`: before that the list is not read, so it
   * reads `undefined` even with a session open, and warns once through `connect()`'s `log`. `focused`
   * and `items` read empty before `ready()` too, without a warning. `await luna.session()`
   * does both steps and rejects with `Luna.NoSessionOpen` when none is open.
   *
   * @example
   * await luna.sessions.ready();
   * const session = luna.sessions.current();
   * if (!session) console.log('no session open');
   */
  current(): Session | undefined {
    const session = this.focused.value ?? this.list.items[0];
    if (!session && !this.isReady && !this.warnedNotReady) {
      this.warnedNotReady = true;
      this.client.log('warn', 'luna.sessions.current() was called before luna.sessions.ready() resolved, so it reads undefined even if a session is open. Call await luna.sessions.ready() first, or use await luna.session().');
    }
    return session;
  }

  /**
   * Create a new session, load it and wait until the engine reports it loaded.
   *
   * @example
   * const s = await luna.sessions.create({ name: 'Demo' });
   *
   * // An Add On's own session, found again by a fixed package uid (fact 237):
   * const sessionPackageUid = '7d3c0f9e2b8a4c61a5e4f0b9c2d1e3a7';
   * const row = (await luna.workspace.query()).find((r) => r.uid === sessionPackageUid);
   * const own = row?.online
   *   ? await luna.sessions.open(sessionPackageUid)
   *   : await luna.sessions.create({ name: 'My Add On', sessionPackageUid });
   */
  async create(options: CreateSessionOptions): Promise<Session> {
    const payload: Record<string, unknown> = { name: options.name };
    if (options.directoryPath !== undefined) payload['directory_path'] = options.directoryPath;
    if (options.sessionPackageUid !== undefined) payload['session_package_uid'] = options.sessionPackageUid.replaceAll('-', '');
    if (options.sessionType !== undefined) payload['session_type'] = options.sessionType;
    if (options.standaloneId !== undefined) payload['standalone_id'] = options.standaloneId;
    const reply = (await this.post('new_session', payload)) as { session_uid?: string } | null;
    const uid = reply?.session_uid;
    if (!uid) throw new Error('new_session did not return a session_uid');
    return this.loadSession(uid, options.timeoutMs);
  }

  /**
   * @hidden Delete a session package: LUNA closes its open sessions, moves its folder to the
   * trash and drops it from the workspace (fact 278). LUNA refuses one that is playing.
   *
   * @example
   * await luna.sessions.deletePackage('7d3c0f9e2b8a4c61a5e4f0b9c2d1e3a7');
   */
  async deletePackage(sessionPackageUid: string): Promise<void> {
    await this.post('delete_session', { session_package_uid: sessionPackageUid.replaceAll('-', '') });
  }

  /** Open an existing session package by its uid (see `/workspace/sessions`). */
  async open(sessionPackageUid: string, timeoutMs?: number): Promise<Session> {
    const reply = (await this.post('open_session', { session_package_uid: sessionPackageUid.replaceAll('-', '') })) as { session_uid?: string } | null;
    const uid = reply?.session_uid;
    if (!uid) throw new Error('open_session did not return a session_uid');
    return this.loadSession(uid, timeoutMs);
  }

  /**
   * Create a session copied from a session template (see `workspace.templates()`), load it
   * and wait until the engine reports it loaded. The new session is its own package; the
   * template is never changed.
   *
   * @example
   * const [template] = await luna.workspace.templates();
   * const session = await luna.sessions.createFromTemplate({ templatePackageUid: template.uid, name: 'My Song' });
   * session.sessionPackageUid.value;   // the copy's own package, to reopen later with sessions.open()
   */
  async createFromTemplate(options: CreateFromTemplateOptions): Promise<Session> {
    const templateUid = options.templatePackageUid.replaceAll('-', '');
    if (!templateUid) throw new Error('createFromTemplate needs a templatePackageUid');
    const payload: Record<string, unknown> = { name: options.name, session_uid: newSessionUid(), session_package_uid: templateUid, read_only: false };
    // The command names the destination folder `path`, not new_session's `directory_path`.
    if (options.directoryPath !== undefined) payload['path'] = options.directoryPath;
    const reply = (await this.post('new_session_from_template', payload)) as { session_uid?: string } | null;
    return this.loadSession(reply?.session_uid || (payload['session_uid'] as string), options.timeoutMs);
  }

  /** Close a session by uid. */
  close(uid: string): Promise<unknown> {
    return this.post('close_session', { session_uid: uid });
  }

  /** `load_session` then wait for `/sessions/<uid>/loaded` to become true (fact 15). */
  async loadSession(uid: string, timeoutMs = 15_000): Promise<Session> {
    await this.post('load_session', { session_uid: uid });
    await this.ready();
    // Re-read the list so the collection owns the Session instance we hand back.
    await this.client.store.load('/sessions', { flatvalue: true, commands: false });
    const session = this.list.byId(uid) ?? new Session(this.client, uid);
    await session.ready();
    if (session.loaded.value !== true) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          unsub();
          reject(new RequestTimeout('load_session', session.path, timeoutMs));
        }, timeoutMs);
        const unsub = session.loaded.onChange(() => {
          if (session.loaded.value === true) {
            clearTimeout(timer);
            unsub();
            resolve();
          }
        });
        // The push can be missed; poll once as a fallback.
        void this.client.store.load(`${session.path}/loaded`).catch(() => undefined);
      });
    }
    return session;
  }
}
