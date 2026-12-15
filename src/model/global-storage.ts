/**
 * Global storage: small JSON values an Add On keeps on this computer, across sessions,
 * launches and updates of the Add On (facts 232, 267). LUNA keeps them in its preferences,
 * under `/preferences/<context>/<key>`. Reached as `luna.storage.context(name)`.
 *
 * **Shared and unprotected.** A context is only a name: any Add On, and LUNA itself, can read
 * and write any context, including LUNA's own (`next_gen`, `instrument_type`, ...). Pick a
 * name nobody else will, such as your Add On's reverse-DNS id. Keep data other Add Ons must
 * not read in the page's own web storage (`localStorage`, IndexedDB), which belongs to this
 * install of the Add On but should not be counted on to survive an update, and secrets in
 * `luna.secrets`.
 *
 * It is flat, unlike `session.storage`: a context holds keys, each one JSON value that `set`
 * replaces whole. Keep values small: LUNA writes each `set` to disk at once (fact 232).
 *
 * @example
 * const store = luna.storage.context('com.example.my-add-on');
 * await store.set('presets', presets);
 * const saved = await store.get<Preset[]>('presets');
 */
import type { Client } from '../client/client';
import { UAError } from '../wire/errors';

/** A context or key name: not empty, no path separators. */
const NAME = /^[^/]+$/;

/**
 * One context of global storage: keys of JSON values under `/preferences/<name>`. Get one
 * with `luna.storage.context(name)`.
 *
 * @example
 * const store = luna.storage.context('com.example.my-add-on');
 * await store.set('lastTemplate', { uid: template.uid });
 * const last = await store.get<{ uid: string }>('lastTemplate');
 * await store.remove('lastTemplate');
 */
export class GlobalStorageContext {
  /** The context's name, the `/preferences` context the values live in. */
  readonly name: string;
  private readonly initialised = new Set<string>();
  /** The connection the keys in `initialised` were initialised on. */
  private initialisedOn = -1;

  /** @internal */
  constructor(
    protected readonly client: Client,
    name: string,
    what = 'storage.context()',
  ) {
    if (typeof name !== 'string' || !NAME.test(name)) {
      throw new UAError('out_of_range', `${what}: "${String(name)}" is not a context name (not empty, no "/")`);
    }
    this.name = name;
  }

  /**
   * The value stored under `key`, or `undefined` when there is none. LUNA reads a context
   * from disk only when a key in it is initialised (fact 232), so this initialises `key`
   * first; an existing value is kept.
   *
   * @example
   * const last = await store.get<string>('lastPreset');
   */
  async get<T = unknown>(key: string): Promise<T | undefined> {
    await this.init(key);
    const node = (await this.client.raw.get(`/preferences/${this.name}`, { properties: true })) as { properties?: Record<string, { value?: unknown }> } | null;
    const value = node?.properties?.[key]?.value;
    return (value ?? undefined) as T | undefined;
  }

  /**
   * Store `value` (any JSON) under `key`, replacing what was there. LUNA writes it to disk at
   * once (fact 232). `undefined` and `null` clear it, as {@link remove} does.
   *
   * @example
   * await store.set('lastPreset', preset.uid);
   */
  async set(key: string, value: unknown): Promise<void> {
    await this.init(key);
    await this.client.raw.set(`/preferences/${this.name}/${key}`, value === undefined ? null : value);
  }

  /**
   * Clear `key`, so {@link get} answers `undefined`. LUNA has no way to remove a key, so this
   * stores `null` (fact 267).
   *
   * @example
   * await store.remove('lastPreset');
   */
  remove(key: string): Promise<void> {
    return this.set(key, null);
  }

  private async init(key: string): Promise<void> {
    if (typeof key !== 'string' || !NAME.test(key)) throw new UAError('out_of_range', `storage: "${String(key)}" is not a key name (not empty, no "/")`);
    // A LUNA that restarted while the port reconnected has unloaded the context again.
    const connection = this.client.storage.connection;
    if (this.initialisedOn !== connection) {
      this.initialised.clear();
      this.initialisedOn = connection;
    }
    if (this.initialised.has(key)) return;
    // A write to a preference that was never initialised can be dropped without an error.
    await this.client.raw.post('/preferences/init_preference', { context: this.name, preference: key });
    this.initialised.add(key);
  }
}

/**
 * `luna.storage`: global storage, JSON values kept on this computer across sessions, launches
 * and updates of the Add On (facts 232, 267). For data that belongs with a session, use
 * `session.storage`.
 *
 * @example
 * const store = luna.storage.context('com.example.my-add-on');
 * await store.set('theme', 'dark');
 */
export class GlobalStorage {
  private readonly byName = new Map<string, GlobalStorageContext>();
  /**
   * @internal Counts connections: each reconnect may be to a LUNA that restarted, which reads
   * a context from disk again only once a key in it is initialised (fact 232).
   */
  connection = 0;

  /** @internal */
  constructor(private readonly client: Client) {
    // The port's own status, not `client.status`, whose batched pushes can fold a drop and
    // its recovery into no change.
    let was = client.raw.connected;
    client.raw.onStatus((now) => {
      if (now === 'connected' && !was) this.connection++;
      was = now === 'connected';
    });
  }

  /**
   * The context `name`: any name that is not empty and has no `/`. Contexts are shared, so
   * use your Add On's reverse-DNS id, or your id plus a suffix for each kind of data
   * (`com.example.my-add-on.presets`).
   *
   * @example
   * const store = luna.storage.context('com.example.my-add-on');
   * const presets = luna.storage.context('com.example.my-add-on.presets');
   */
  context(name: string): GlobalStorageContext {
    let ctx = this.byName.get(name);
    if (!ctx) {
      ctx = new GlobalStorageContext(this.client, name);
      this.byName.set(name, ctx);
    }
    return ctx;
  }
}
