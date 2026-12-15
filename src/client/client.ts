/**
 * What {@link connect} returns: one engine connection with its Store and (from Phase 2) the
 * domain objects. `raw` is the only escape hatch to paths; prefer a typed member when one exists.
 */
import { consoleLog, type LogFn, type Port, type PortStatus, type Unsubscribe } from '../wire/port';
import { NoSessionOpen, RequestTimeout, Unsupported } from '../wire/errors';
import { Cell, type Prop } from '../store/prop';
import { Store } from '../store/store';
import type { Session } from '../model/session';
import { Sessions } from '../model/sessions';
import { Plugins } from '../model/plugins';
import { Assistant, Presets } from '../model/presets';
import { Workspace } from '../model/workspace';
import { GlobalStorage } from '../model/global-storage';
import { Devices, Drivers, Jobs, MidiDevices, Preferences, Renders, type AudioInput } from '../model/system';
import { Gui } from '../model/gui';
import { ActiveAudioEngine } from '../model/devices';
import { AutoGain } from '../model/auto-gain';
import { ErrorNotices } from '../model/error-notices';
import { Secrets } from './secrets';
import type { WasmEngine } from '../engine/loader';
import { showDevTools } from './devtools';
import { zipSession, type ZipSessionOptions, type SessionZip } from '../engine/session-zip';
import { WasmPort } from '../wire/wasm-port';
import { MockPort, type MockEngine } from '../wire/mock-port';

/** @hidden */
export type Engine = 'luna' | 'wasm' | 'mock';

export class Client {
  /** The transport. Escape hatch: `luna.raw.get('/sessions')`. */
  readonly raw: Port;
  /** The path-keyed mirror the domain objects read from. */
  readonly store: Store;
  /** @internal Where the SDK's own warnings go: `connect()`'s `log`, else the console. */
  log: LogFn = consoleLog;
  /** Which engine this client is talking to: `'luna'` or `'mock'`. */
  readonly engine: Engine;
  /** Connection status as a {@link Prop}. */
  readonly status: Prop<PortStatus>;
  /** Open sessions and the commands that create or open them. */
  readonly sessions: Sessions;
  /** The plugin catalog (`/plugins`). Call `load()` once before reading. */
  readonly plugins: Plugins;
  /** The preset library (`/presets`): query, tag groups, recommendations, live selection. */
  readonly presets: Presets;
  /** Whether UA Assistant is connected to LUNA (`/assistant`); preset recommendations need it. */
  readonly assistant: Assistant;
  /** Session packages on disk and the workspace query. */
  readonly workspace: Workspace;
  readonly drivers: Drivers;
  readonly devices: Devices;
  /** The MIDI devices LUNA sees (`/devices/<LUNA>/midi`), `All` and `None` included. */
  readonly midiDevices: MidiDevices;
  /** The audio engine LUNA is running: on or off, its kind, the drivers it uses (fact 190). */
  readonly activeAudioEngine: ActiveAudioEngine;
  /** LUNA's Auto Gain service (`/auto_gain`, fact 191). Check `available()` first. */
  readonly autoGain: AutoGain;
  /**
   * LUNA's error notices (fact 235), read-only. Follows LUNA once watched.
   *
   * @example
   * await luna.errors.watch().ready;
   * luna.errors.sorted.map((e) => `${e.level.value}: ${e.title.value}`);
   */
  readonly errors: ErrorNotices;
  readonly preferences: Preferences;
  /**
   * Global storage: small JSON values kept on this computer across sessions, launches and
   * updates of the Add On (facts 232, 267). Shared: any Add On can read any context.
   *
   * @example
   * const store = luna.storage.context('com.example.my-add-on');
   * await store.set('presets', presets);
   */
  readonly storage: GlobalStorage;
  readonly renders: Renders;
  readonly jobs: Jobs;
  /** LUNA's host surface (dialogs, pages, Add Ons). Only present inside LUNA. */
  readonly gui: Gui;
  /** API keys and tokens in the OS credential store, scoped to this Add On (page memory outside LUNA). */
  readonly secrets: Secrets;

  /**
   * @internal Transactions this client has open, by session uid. Every {@link Session} for a
   * uid shares it, so a slot or a track can tell it is inside a batch (fact 74).
   */
  readonly openTransactions = new Map<string, 'batch' | 'continuous'>();
  private readonly statusCell: Cell<PortStatus>;
  private readonly statusUnsub: Unsubscribe;

  /** @internal Use {@link connect}. */
  constructor(port: Port, engine: Engine, store = new Store(port)) {
    registry.push(this);
    this.raw = port;
    this.store = store;
    this.engine = engine;
    this.statusCell = new Cell<PortStatus>(store.scheduler, port.connected ? 'connected' : 'disconnected');
    this.status = this.statusCell;
    this.statusUnsub = port.onStatus((s) => this.statusCell.update(s));
    this.sessions = new Sessions(this);
    this.plugins = new Plugins(this);
    this.assistant = new Assistant(this);
    this.presets = new Presets(this);
    this.workspace = new Workspace(this);
    this.drivers = new Drivers(this);
    this.devices = new Devices(this);
    this.midiDevices = new MidiDevices(this);
    this.activeAudioEngine = new ActiveAudioEngine(this);
    this.autoGain = new AutoGain(this);
    this.errors = new ErrorNotices(this);
    this.preferences = new Preferences(this);
    this.storage = new GlobalStorage(this);
    this.renders = new Renders(this);
    this.jobs = new Jobs(this);
    this.gui = new Gui(this);
    this.secrets = new Secrets();
  }

  /**
   * The focused session (or the first open one), subscribed and loaded.
   *
   * With no session open it rejects at once with {@link NoSessionOpen}, unless `wait` is set:
   * then it waits for the user to open or create one. Loading is bounded by `timeoutMs`
   * (default 15 000 ms; with `wait`, no limit unless given), after which it rejects with
   * `RequestTimeout` rather than hanging.
   *
   * @example
   * const session = await luna.session();
   * console.log(session.name.value, session.tracks.items.length);
   *
   * // A page that opens before any session does:
   * const s = await luna.session({ wait: true });
   */
  async session(options: { wait?: boolean; timeoutMs?: number } = {}): Promise<Session> {
    const timeoutMs = options.timeoutMs ?? (options.wait ? Infinity : 15_000);
    const deadline = Date.now() + timeoutMs;
    const bounded = <T>(work: Promise<T>, what: string): Promise<T> => {
      const left = deadline - Date.now();
      if (!Number.isFinite(left)) return work;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new RequestTimeout(what, '/sessions', timeoutMs)), Math.max(0, left));
        work.then(
          (v) => { clearTimeout(timer); resolve(v); },
          (e: unknown) => { clearTimeout(timer); reject(e); },
        );
      });
    };
    await bounded(this.sessions.ready(), 'session');
    let current = this.sessions.current();
    if (!current) {
      if (!options.wait) throw new NoSessionOpen();
      current = await bounded(
        new Promise<Session>((resolve) => {
          const check = (): void => {
            const found = this.sessions.current();
            if (!found) return;
            stopItems();
            stopFocus();
            resolve(found);
          };
          const stopItems = this.sessions.onChange(check);
          const stopFocus = this.sessions.focused.onChange(check);
          check();
        }),
        'session',
      );
    }
    await bounded(current.ready(), 'session');
    return current;
  }

  /**
   * The device inputs a track can record from (`/devices/<device>/inputs`, fact 76). Assign
   * one with `track.inputNodeUid.set(input.uid)`, or pass it to `session.record()`.
   *
   * Read on each call and not cached: devices come and go, and `inUse` changes as tracks are
   * armed. To follow those changes, watch `device.inputs` on each of `luna.devices` instead
   * (fact 185); `input.snapshot()` gives the same record.
   *
   * @example
   * const inputs = await luna.audioInputs();
   * for (const i of inputs) console.log(i.name, i.stemFormat, i.inUse ? '(in use)' : '');
   * await track.inputNodeUid.set(inputs[0]!.uid);
   */
  async audioInputs(): Promise<AudioInput[]> {
    const devices = (await this.raw.get('/devices', { children: true, properties: false, commands: false })) as unknown;
    const out: AudioInput[] = [];
    for (const device of childNames(devices)) {
      const inputs = (await this.raw
        .get(`/devices/${device}/inputs`, { children: true, levels: 2, commands: false, propfilter: ['name', 'stem_format', 'device_id', 'in_use'] })
        .catch(() => undefined)) as unknown;
      for (const child of childEntries(inputs)) {
        out.push(
          Object.freeze({
            uid: child.name,
            name: typeof child.properties['name'] === 'string' ? (child.properties['name'] as string) : child.name,
            stemFormat: typeof child.properties['stem_format'] === 'string' ? (child.properties['stem_format'] as string) : 'mono',
            deviceId: typeof child.properties['device_id'] === 'string' ? (child.properties['device_id'] as string) : device,
            inUse: child.properties['in_use'] === true,
          }),
        );
      }
    }
    return out;
  }

  get connected(): boolean {
    return this.raw.connected;
  }

  /**
   * The in-memory engine when `engine === 'mock'`, for driving the page as a second client
   * would: `luna.mock.setValue(path, 'name', 'Lead')`.
   */
  get mock(): MockEngine | undefined {
    return this.raw instanceof MockPort ? this.raw.engine : undefined;
  }

  /**
   * The in-page wasm engine (audio, persistence, health) when `engine === 'wasm'`.
   *
   * @hidden
   */
  get wasm(): WasmEngine | undefined {
    return this.raw instanceof WasmPort ? this.raw.engine : undefined;
  }

  /**
   * Open the dev tools: a floating panel with a Console (raw requests, the engine's output)
   * and Files (the engine's file system). For an Add On that offers them from its own debug
   * menu; on `?debug=1` the SDK also adds a button that opens them (`devToolsButton`).
   * Loads the panel's script from beside the engine on first use. Rejects with
   * `Luna.Unsupported` off the wasm engine.
   *
   * @example
   * if (luna.engine === 'wasm' && new URLSearchParams(location.search).get('debug') === '1') {
   *   menu.add('Dev tools…', () => void luna.showDevTools());
   * }
   *
   * @hidden
   */
  async showDevTools(): Promise<void> {
    const engine = this.wasm;
    if (!engine) throw new Unsupported('the dev tools need the wasm engine');
    await showDevTools(engine);
  }

  /**
   * Pack an open session into a ZIP the user can keep: its `.luna` package folder. On the
   * wasm engine the session lives only in the
   * browser, so this is how a user takes it away (fact 257). The engine writes the session's
   * database out first, so the ZIP is current. Resolves with the ZIP in memory; call its
   * `save()` to download it.
   *
   * Rejects with `Luna.Unsupported` off the wasm engine (LUNA saves its own sessions) or on an
   * engine too old to zip one, and with a `Luna.Error` coded `too_large` (more than
   * `maxBytes`), `incomplete` (a file could not be read) or the engine's own error.
   *
   * `save()` must run inside a click: zip ahead of time, or check
   * `navigator.userActivation.isActive` after zipping and ask for a second click when the
   * first no longer counts.
   *
   * @example
   * downloadButton.hidden = luna.engine !== 'wasm';
   * downloadButton.onclick = async () => {
   *   const zip = await luna.zipSession(session);
   *   zip.save();
   * };
   *
   * @hidden
   */
  async zipSession(session: Session, options: ZipSessionOptions = {}): Promise<SessionZip> {
    const engine = this.wasm;
    if (!engine) throw new Unsupported('zipping a session needs the wasm engine');
    return zipSession(engine.module.UADownload, {
      uid: session.uid,
      name: session.name.value,
      packageUid: session.sessionPackageUid.value,
    }, options);
  }

  /**
   * Deliver every pending change notification now, and resolve once they have run. Handy in
   * tests: after `await engine.settled()` the prop *values* are already current, but
   * `onChange` listeners are coalesced to the next frame — this flushes them immediately, so
   * `await engine.settled(); await luna.settled();` is deterministic without waiting for a
   * requestAnimationFrame or timer.
   *
   * It also waits for reads in flight, such as the properties of a member the engine just
   * added (the collection holds that member's `onChange` until they land), so a new clip or
   * track has its values when this resolves.
   */
  async settled(): Promise<void> {
    // A flush can start a read (a collection fetching a member it just learned of), and a read
    // that lands queues more notifications, so alternate until both are quiet.
    for (let round = 0; round < 8; round++) {
      this.store.scheduler.flush();
      await this.store.scheduler.settled();
      if (!this.store.pendingReads) return;
      await this.store.readsSettled();
    }
  }

  /** Disconnect and release everything. */
  async close(): Promise<void> {
    const at = registry.indexOf(this);
    if (at >= 0) registry.splice(at, 1);
    this.statusUnsub();
    await this.store.close();
    await this.raw.close();
    this.statusCell.update('closed');
  }
}

const registry: Client[] = [];

/**
 * Every {@link Client} this page has made and not closed, in creation order. A tooling hook:
 * `ua-builder probe` waits on `Luna.clients().some((c) => c.connected)` to know an Add On's
 * page has finished connecting before it reads the DOM.
 *
 * @example
 * Luna.clients().some((c) => c.connected); // is anything on this page live?
 */
export function clients(): readonly Client[] {
  return [...registry];
}

/** Child names of a `get` reply, whatever shape the engine used for them. */
function childNames(reply: unknown): string[] {
  return childEntries(reply).map((c) => c.name);
}

interface ChildEntry {
  name: string;
  properties: Record<string, unknown>;
}

/**
 * Children of a `get` reply. The engine answers either `{ children: [{ path/name, ... }] }`
 * or a flat value map; both are normalised to a name plus whatever properties came with it.
 */
function childEntries(reply: unknown): ChildEntry[] {
  if (typeof reply !== 'object' || reply === null) return [];
  const children = (reply as { children?: unknown }).children;
  if (!Array.isArray(children)) return [];
  const out: ChildEntry[] = [];
  for (const child of children) {
    if (typeof child === 'string') {
      out.push({ name: child, properties: {} });
      continue;
    }
    if (typeof child !== 'object' || child === null) continue;
    const record = child as Record<string, unknown>;
    const raw = record['path'] ?? record['name'] ?? record['id'];
    if (typeof raw !== 'string') continue;
    const name = raw.slice(raw.lastIndexOf('/') + 1);
    const properties: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
      if (key !== 'children' && key !== 'commands' && key !== 'path' && key !== 'properties') properties[key] = unwrapValue(value);
    }
    const nested = record['properties'];
    if (Array.isArray(nested)) {
      for (const entry of nested) {
        if (typeof entry === 'object' && entry !== null && typeof (entry as { name?: unknown }).name === 'string') {
          properties[(entry as { name: string }).name] = unwrapValue((entry as { value?: unknown }).value);
        }
      }
    } else if (typeof nested === 'object' && nested !== null) {
      for (const [key, value] of Object.entries(nested as Record<string, unknown>)) properties[key] = unwrapValue(value);
    }
    out.push({ name, properties });
  }
  return out;
}

/** Without `flatvalue` a property arrives as `{ value: X }`. */
function unwrapValue(value: unknown): unknown {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'value' in (value as object) ? (value as { value: unknown }).value : value;
}
