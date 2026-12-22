/**
 * An insert slot on a track or bus: `<channel>/effects/<slot>`.
 *
 * Slots are fixed: `console`, `reserved_0`, `effect_0`..`effect_7`, `sidechain_filter` (plus
 * `record_fx_*` on some channels). An empty slot has `pluginId === null`.
 *
 * Bypass is not the `enabled` property (the engine ignores writes to it). The IN/OUT state is
 * the plugin control named by `bypassControl`, with `bypassControlActiveLow` polarity: when it
 * is true a nonzero value means IN, otherwise (false or unreported) zero means IN. It is
 * written through the context command `set_inserts_in_out` so undo, touch and mix groups are
 * handled by the engine. {@link Effect.in} and {@link Effect.setIn} wrap that. Some plugins
 * (Apple AUs among them) have no bypass control: LUNA ignores IN/OUT for them (fact 255), so
 * `setIn` rejects with `Luna.Unsupported` there. {@link Effect.bypassed} and
 * {@link Effect.setBypassed} work on every loaded plugin, using power where IN/OUT is missing.
 *
 * @example
 * const slot = track.effects.byId('effect_0')!;
 * await slot.setPlugin('com.uaudio.uadx.1176');
 * await slot.waitForPlugin();
 * slot.pluginName.value;                          // '1176 ...'
 * await slot.setBypassed(true);                   // bypass (IN/OUT, or power where there is none)
 * slot.controls.items.map((c) => c.name.value);   // plugin parameters
 * slot.meters.get('gain_reduction').value;        // a plugin meter, as the plugin reports it
 * await slot.openEditor();                        // the plugin's window in LUNA
 */
import type { Client } from '../client/client';
import { derived, type Prop } from '../store/prop';
import { RequestTimeout, UAError, Unsupported } from '../wire/errors';
import { settle } from './settle';
import type { Control } from './control';
import { Controls } from './controls';
import { Meters } from './meters';
import { Node } from './node';
import type { Plugin, PluginQueryOptions, PluginRow } from './plugins';
import type { Event } from '../wire/port';

/** How long a load's parameters are followed at most, whoever waits for them. */
const PARAMS_FOLLOW_MS = 30_000;

/** A plugin load whose parameters the slot is following (fact 287). */
interface ParamsLoad {
  readonly pluginId: string;
  /** Resolve once the load has failed, or has loaded with every parameter it added initialized. */
  wait(timeoutMs: number): Promise<void>;
  cancel(): void;
}

/**
 * An insert slot's name, as LUNA writes it in `insert_type` and in the effect's path.
 * `'instrument'` is an instrument track's instrument slot (`effects/instrument`), ahead of the
 * `effect_N` inserts. {@link isRecordFxSlot} and {@link insertSlotForAlias} help with the rest.
 */
export type InsertSlot = 'console' | 'instrument' | 'reserved_0' | `effect_${number}` | `record_fx_${number}` | 'sidechain_filter' | (string & {});

/** Options for {@link Effect.setPlugin} and {@link Channel.insert}. */
export interface SetPluginOptions {
  /** The plugin's name, stored with the slot. Default: its name in `luna.plugins`, as LUNA's own loads store it (fact 265). */
  pluginName?: string;
  /** A label for the effect; LUNA replaces it with the preset's own name when `presetUid` is given (fact 99). */
  presetName?: string;
  /** A preset uid from `luna.presets.find()` to load in the same undo step (fact 99). */
  presetUid?: string;
  /** Wait until the plugin has loaded or failed. Default `true`, and `false` inside a batch transaction. */
  wait?: boolean;
  /** How long to wait, in ms. Default 10 000. */
  timeoutMs?: number;
}

/** The engine reports a missing plugin with this error string. */
export const PLUGIN_ERROR_MISSING = 'mixer.missing_plug-in';

export class Effect extends Node {
  readonly uid: Prop<string>;
  readonly insertType: Prop<InsertSlot>;
  /** Plugin id (for example `com.uaudio.uadx.1176`), or `null` when the slot is empty. */
  readonly pluginId: Prop<string | null>;
  /**
   * The plugin's name as stored with the slot. LUNA's own loads store it and so does
   * {@link setPlugin}; a slot loaded by an older SDK or another client can hold `null` or the
   * name of the plugin it held before (fact 265): `luna.plugins.byId(id)?.name` has it then.
   */
  readonly pluginName: Prop<string | null>;
  /** Reported by the engine; not the bypass state. See {@link in}. */
  readonly enabled: Prop<boolean>;
  readonly pluginPower: Prop<boolean>;
  readonly presetName: Prop<string | null>;
  readonly presetUid: Prop<string | null>;
  readonly presetDirty: Prop<boolean>;
  readonly frozen: Prop<boolean>;
  readonly sidechainAllowed: Prop<boolean>;
  readonly sidechainInUse: Prop<boolean>;
  readonly pluginError: Prop<string | null>;
  readonly pluginLicenseError: Prop<string | null>;
  /** Name of the control that carries the IN/OUT state, or `null` if the plugin has none. */
  readonly bypassControl: Prop<string | null>;
  /** Polarity of {@link bypassControl}: true when a nonzero value means IN; false or `null` when zero means IN. */
  readonly bypassControlActiveLow: Prop<boolean | null>;
  /** IN (true) or bypassed (false); `undefined` until known or when the plugin has no bypass control. */
  readonly in: Prop<boolean | undefined>;
  /**
   * Whether the plugin is bypassed, for any loaded plugin: the IN/OUT state ({@link in}) where
   * the plugin has a bypass control, and otherwise its power ({@link pluginPower}), which is
   * how LUNA switches such a plugin off ("Disable All"). `undefined` for an empty slot and
   * until the slot is known. Write it with {@link setBypassed}.
   *
   * @example
   * button.classList.toggle('bypassed', slot.bypassed.value === true);
   * slot.bypassed.onChange(() => button.classList.toggle('bypassed', slot.bypassed.value === true));
   */
  readonly bypassed: Prop<boolean | undefined>;
  /**
   * The plugin instance id, set once the plugin has loaded (fact 86). `plugin_name` is not a
   * load signal: it can stay null for a loaded plugin; the catalog has the name.
   */
  readonly instanceId: Prop<number | null>;
  /** True once a plugin is loaded in this slot without an error. */
  readonly loaded: Prop<boolean>;
  /**
   * True while LUNA has this plugin's editor window open, whoever opened it (fact 126).
   * `undefined` until known and on a LUNA that does not report editor windows. Follows LUNA
   * after `session.ready()`.
   */
  readonly editorOpen: Prop<boolean | undefined>;
  /**
   * Every child of the slot's `controls` folder, including parameters a cleared plugin left
   * behind (fact 86). Prefer {@link params}. Once loaded, the folder is read again whenever
   * the slot's plugin changes (a load, a clear, an undo or redo of either), because LUNA does
   * not push every parameter change those make (fact 250).
   */
  readonly controls: Controls;
  /** Made on the first read of {@link meters}. */
  private metersFolder: Meters | undefined;

  /** @internal */
  constructor(
    client: Client,
    path: string,
    private readonly sessionUid: string,
    private readonly channelUid: string,
  ) {
    super(client, path);
    this.uid = this.prop<string>('uid');
    this.insertType = this.prop<InsertSlot>('insert_type');
    this.pluginId = this.prop<string | null>('plugin_id');
    this.pluginName = this.prop<string | null>('plugin_name');
    this.enabled = this.prop<boolean>('enabled');
    this.pluginPower = this.prop<boolean>('plugin_power');
    this.presetName = this.prop<string | null>('preset_name');
    this.presetUid = this.prop<string | null>('preset_uid');
    this.presetDirty = this.prop<boolean>('preset_uid_dirty');
    this.frozen = this.prop<boolean>('frozen');
    this.sidechainAllowed = this.prop<boolean>('sidechain_allowed');
    this.sidechainInUse = this.prop<boolean>('sidechain_in_use');
    this.pluginError = this.prop<string | null>('plugin_error');
    this.pluginLicenseError = this.prop<string | null>('plugin_license_error');
    this.bypassControl = this.prop<string | null>('bypass_control');
    this.bypassControlActiveLow = this.prop<boolean | null>('bypass_control_active_low');
    this.controls = new Controls(client, `${path}/controls`, () => this.followPlugin());
    this.instanceId = this.prop<number | null>('external_sdk_instance_id');
    this.loaded = derived([this.pluginId, this.instanceId, this.pluginError], () => !this.isEmpty && this.instanceId.value !== null && this.instanceId.value !== undefined && !this.pluginError.value);
    this.editorOpen = derived([client.gui.pluginWindows], () => client.gui.isPluginOpen(this.channelUid, this.id, this.sessionUid));
    const bypassValue = derived([this.bypassControl], () => {
      const name = this.bypassControl.value;
      return name ? this.controls.get(name).value.value : undefined;
    });
    this.in = derived([bypassValue, this.bypassControlActiveLow], () => {
      const name = this.bypassControl.value;
      if (!name) return undefined;
      const v = this.controls.get(name).value.value;
      if (v === undefined) return undefined;
      // LUNA's mixer reads it this way round (fact 29): with `bypass_control_active_low`
      // true a nonzero value is IN; with it false or unreported, zero is IN.
      const nonzero = v !== 0;
      return this.bypassControlActiveLow.value === true ? nonzero : !nonzero;
    });
    this.bypassed = derived([this.in, this.bypassControl, this.pluginPower, this.pluginId, this.loaded], () => {
      if (this.isEmpty) return undefined;
      const name = this.bypassControl.value;
      if (name === undefined) return undefined;
      if (name) return this.in.value === undefined ? undefined : !this.in.value;
      // A loading plugin can report no bypass control yet: only a loaded one has none.
      if (!this.loaded.value) return undefined;
      const power = this.pluginPower.value;
      return power === undefined || power === null ? undefined : !power;
    });
  }

  /** The load whose parameters this slot is following, if any (fact 287). */
  private paramsLoad: ParamsLoad | undefined;

  /**
   * Read the controls again whenever the plugin or its instance changes. An undo of a load
   * leaves the parameters marked initialized for this client, and a redo can rebuild them,
   * without LUNA pushing either (fact 250).
   */
  private followPlugin(): void {
    const instance = derived([this.pluginId, this.instanceId], () => `${this.pluginId.value ?? ''}|${this.instanceId.value ?? ''}`, { distinct: true });
    const off = instance.onChange(() => {
      this.controls.reload().catch(() => undefined);
    });
    this.onDispose(off);
  }

  /**
   * The meters of the plugin in this slot, by the engine's meter id, with their raw values: a
   * plugin meter is the plugin's own number, not LUNA's 0..1 taper (fact 288). Empty for an empty
   * slot. From its first use the list subscribes to the slot's `meters` folder and so follows the
   * slot's plugin (a load, swap, clear, undo or redo), which the session's subscription leaves
   * out (facts 262, 289). To show one meter, follow it as below: only that meter subscribes.
   * `onAnyChange` with `props: ['level']` subscribes every meter the plugin has (see {@link Meters}).
   *
   * @example
   * // One meter, across a swap, clear or re-insert: rebind when the list changes.
   * await slot.meters.load();
   * let meter: Luna.Meter | undefined;
   * let off: (() => void) | undefined;
   * const bind = () => {
   *   if (slot.meters.byId('curnote') === meter) return;
   *   off?.();
   *   meter = slot.meters.byId('curnote');
   *   off = meter?.onChange(draw);
   *   draw();
   * };
   * const stop = slot.meters.onChange(bind);
   * bind();
   * function draw() { label.textContent = String(meter?.value ?? ''); }
   * // later: stop(); off?.();
   */
  get meters(): Meters {
    if (!this.metersFolder) {
      // Made on first use, as Clip.controls: most slots never show a meter. One made after the
      // slot was released is released at once, so it subscribes to nothing.
      this.metersFolder = new Meters(this.client, `${this.path}/meters`);
      if (this.disposed) this.metersFolder.dispose();
    }
    return this.metersFolder;
  }

  get isEmpty(): boolean {
    const id = this.pluginId.value;
    return id === null || id === undefined || id === '';
  }

  /** True for the user-facing `effect_N` slots. */
  get isEffectSlot(): boolean {
    return this.id.startsWith('effect_');
  }

  /** The control carrying the IN/OUT state, if the plugin has one. */
  get bypass(): Control | undefined {
    const name = this.bypassControl.value;
    return name ? this.controls.get(name) : undefined;
  }

  /**
   * The plugin's live parameters, in engine order: the `controls` that are `initialized`.
   * A cleared slot keeps its old parameters as ghosts (fact 86); they are left out here.
   * Writes are touch-bracketed like any control, which makes them undoable (fact 85).
   *
   * @example
   * await slot.controls.load();
   * for (const p of slot.params) console.log(p.name.value, p.display.value);
   */
  get params(): Control[] {
    return this.controls.items.filter((c) => c.initialized.value === true);
  }

  /**
   * Load a plugin into this slot (replacing any current one) and resolve once it has
   * loaded and its parameters are published: {@link params} lists them all (fact 287). `set_inserts` answers `null` whether or not the plugin exists (fact 86), so the
   * slot is the proof: an unknown or unusable plugin rejects with the slot's
   * `plugin_error` as the code (for example `mixer.missing_plug-in`, or
   * `mixer.audio_unit_channel_format_mismatch` for a stereo-only plugin on a mono track), and
   * the slot is cleared again, so it is left empty rather than holding a plugin that did not
   * load. The outcome waited for is this load's own: a slot that held another plugin, or an
   * earlier failure, does not decide it (fact 265). Pass `wait: false` to resolve on the reply
   * alone; the slot is then not checked or cleared.
   *
   * The plugin's name from `luna.plugins` is stored with the slot, as LUNA's own loads store it
   * (`pluginName` overrides it). The `instrument` slot takes only instruments: any other
   * plugin LUNA lists rejects with `invalid_slot` before anything is sent.
   *
   * Inside a batch {@link Session.transaction} it resolves on the reply: LUNA holds the slot's
   * pushes until the commit (fact 74), so waiting there could only time out. Wait after the
   * commit with {@link waitForPlugin}, or use {@link Session.insertPlugins}, which does. `wait:
   * true` inside a batch rejects with `unavailable` before anything is sent.
   *
   * A preset can ride in the same call: `presetUid` (from {@link Presets.find}) makes LUNA
   * load that preset onto the effect — state and identity, which is what the preset browser
   * keys on — while `presetName` alone only labels the effect (fact 99).
   *
   * @example
   * await slot.setPlugin('com.uaudio.uadx.1176');
   * slot.loaded.value; // true
   * const preset = await luna.presets.find('uaudio_qi', '4-Band EQ');
   * await slot.setPlugin('uaudio_qi', { presetName: preset?.name, presetUid: preset?.uid });
   *
   * @example
   * // Fall back to another plugin when the first cannot load here.
   * try {
   *   await slot.setPlugin('com.appl.au.aufx_mrev');
   * } catch (err) {
   *   await slot.setPlugin('com.appl.au.aufx_rvb2');
   * }
   *
   * @example
   * // Several slots as one undo step: insert inside the batch, wait after the commit.
   * await session.transaction('Add EQs', async () => {
   *   for (const s of slots) await s.setPlugin('uaudio_qi');
   * });
   * await Promise.all(slots.map((s) => s.waitForPlugin(10_000, 'uaudio_qi')));
   */
  async setPlugin(pluginId: string, options: SetPluginOptions = {}): Promise<unknown> {
    const batch = this.client.openTransactions.get(this.sessionUid) === 'batch';
    if (batch && options.wait === true) throw new UAError('unavailable', `setPlugin(): cannot wait for ${pluginId} inside a batch transaction, which holds the slot's pushes until the commit; call slot.waitForPlugin() after it`, { path: this.path });
    const catalog = pluginId ? await this.catalogEntry(pluginId) : undefined;
    if (catalog && this.id === 'instrument') await this.refuseNonInstrument(pluginId, catalog);
    const insert: Record<string, unknown> = { insert_type: this.id, plugin_id: pluginId };
    const pluginName = options.pluginName ?? catalog?.name.value;
    if (pluginName !== undefined && pluginName !== null && pluginName !== '') insert['plugin_name'] = pluginName;
    if (options.presetName !== undefined) insert['preset_name'] = options.presetName;
    if (options.presetUid !== undefined) insert['preset_uid'] = options.presetUid;
    const waiting = options.wait !== false && !batch;
    // Know what the slot holds before sending, so the outcome of this load can be told apart
    // from the one before it.
    if (waiting && this.pluginId.value === undefined) await this.client.store.load(this.path, { children: false, commands: false, flatvalue: true }).catch(() => undefined);
    const outcome = waiting && this.pluginId.value !== pluginId ? this.watchLoad(pluginId) : undefined;
    // Follow the parameters this load adds, waiting or not, so a later waitForPlugin() (after
    // a batch's commit) can wait for them too. Re-sending the plugin already there loads nothing.
    const params = pluginId && this.pluginId.value !== pluginId ? this.followParams(pluginId) : undefined;
    let reply: unknown;
    try {
      reply = await this.wire.post(`/sessions/${this.sessionUid}/set_inserts`, { session_uid: this.sessionUid, channel_uid: this.channelUid, inserts: [insert] });
    } catch (err) {
      outcome?.cancel();
      params?.cancel();
      throw err;
    }
    if (!waiting) return reply;
    let error: string | null;
    if (outcome) {
      const started = Date.now();
      error = await outcome.result(options.timeoutMs ?? 10_000);
      if (!error && params) await params.wait(Math.max(0, (options.timeoutMs ?? 10_000) - (Date.now() - started)));
    } else {
      // The same plugin again: LUNA leaves the slot as it is, so its state is the answer.
      await this.waitForPlugin(options.timeoutMs, pluginId);
      error = this.pluginError.value ?? null;
    }
    if (error) {
      // Leave the slot empty rather than holding a plugin that did not load.
      await this.clear().catch(() => undefined);
      throw new UAError(error, `${pluginId} did not load into ${this.id}: ${error}`, { path: this.path });
    }
    return reply;
  }

  /** The catalog entry for `pluginId`, loading the catalog once; `undefined` if LUNA does not list it. */
  private async catalogEntry(pluginId: string): Promise<Plugin | undefined> {
    await this.client.plugins.load().catch(() => undefined);
    return this.client.plugins.byId(pluginId);
  }

  /**
   * Reject a plugin LUNA's plugins browser would not offer for the instrument slot: LUNA's
   * `set_inserts` loads an effect there without complaint (fact 265). A plugin whose manifest
   * says `instrument` passes at once; others are checked against `/plugins/query`. A plugin
   * that is not installed, or a LUNA without the query, is left to LUNA.
   */
  private async refuseNonInstrument(pluginId: string, catalog: Plugin): Promise<void> {
    if (catalog.installed.value === false) return;
    if ((catalog.manifest.value?.effect_type ?? '').split(',').includes('instrument')) return;
    let rows: PluginRow[];
    try {
      rows = await this.client.plugins.query({ insertType: 'instrument' });
    } catch {
      return;
    }
    if (rows.some((r) => r.pluginId === pluginId)) return;
    throw new UAError('invalid_slot', `setPlugin(): ${pluginId} is not an instrument, and the instrument slot takes only instruments`, { path: this.path });
  }

  /**
   * Follow the slot through the load of `pluginId` and resolve with its outcome: `null` once
   * it has a new instance, or the `plugin_error` the mixer reports for it. Only what arrives
   * after the slot shows `pluginId` counts. LUNA's mixer pushes `plugin_error` on every
   * attempt, even when it repeats the error already there, while the previous instance id and
   * error stay on the slot until then (fact 265). A new instance id seen in a read also counts,
   * for a slot nobody subscribed to. Rejects with {@link RequestTimeout}, or with the slot's
   * error if it shows `pluginId` with one by then.
   */
  private watchLoad(pluginId: string): { result(timeoutMs: number): Promise<string | null>; cancel(): void } {
    const before = this.instanceId.value ?? null;
    const errorBefore = this.pluginError.value ?? null;
    let ours = false;
    let outcome: { error: string | null } | undefined;
    let wake: (() => void) | undefined;
    const settleWith = (error: string | null): void => {
      if (outcome) return;
      outcome = { error };
      wake?.();
    };
    const consider = (name: string, value: unknown): void => {
      if (name === 'plugin_id') {
        ours = value === pluginId;
        return;
      }
      if (!ours) return;
      if (name === 'plugin_error' && typeof value === 'string' && value !== '') settleWith(value);
      else if (name === 'external_sdk_instance_id' && value !== null && value !== undefined && value !== before) settleWith(null);
    };
    const offEvent = this.client.store.onEvent((e: Event) => {
      if (e.operation) return;
      if (e.path.startsWith(`${this.path}/`)) {
        const name = e.path.slice(this.path.length + 1);
        if (!name.includes('/')) consider(name, e.data);
      } else if (e.path === this.path && e.data !== null && typeof e.data === 'object') {
        const data = e.data as Record<string, unknown>;
        for (const k of ['plugin_id', 'plugin_error', 'external_sdk_instance_id']) if (k in data) consider(k, data[k]);
      }
    });
    // Stored values: a new instance is ours whether or not its push was seen, and so is an
    // error on a slot that had none.
    const check = (): void => {
      if (this.pluginId.value !== pluginId) return;
      const instance = this.instanceId.value ?? null;
      const error = this.pluginError.value ?? null;
      if (instance !== null && instance !== before && !error) settleWith(null);
      else if (error && errorBefore === null) settleWith(error);
    };
    const offs = [offEvent, this.pluginId.onChange(check), this.instanceId.onChange(check), this.pluginError.onChange(check)];
    const cancel = (): void => {
      for (const off of offs) off();
    };
    return {
      cancel,
      result: (timeoutMs: number) =>
        new Promise<string | null>((resolve, reject) => {
          const finish = (): void => {
            clearTimeout(timer);
            cancel();
            resolve(outcome!.error);
          };
          const timer = setTimeout(() => {
            cancel();
            if (this.pluginId.value === pluginId && this.pluginError.value) resolve(this.pluginError.value);
            else reject(new RequestTimeout('set_inserts', this.path, timeoutMs));
          }, timeoutMs);
          if (outcome) {
            finish();
            return;
          }
          wake = finish;
          check();
          // A push may have been missed or held back; read the slot once in case it already landed.
          void this.client.store.load(this.path, { children: false, commands: false, flatvalue: true }).then(check, () => {});
        }),
    };
  }

  /**
   * The installed plugins LUNA would put in this slot, sorted by name: what LUNA's plugins
   * browser offers here (fact 127). An instrument slot lists instruments, an effect slot
   * effects that run in this channel's format. Narrow with search text, categories and
   * favorites. A LUNA without the query rejects with `Luna.Unsupported`.
   *
   * @example
   * const choices = await slot.validPlugins({ search: 'comp', categories: ['Compressors & Limiters'] });
   * await slot.setPlugin(choices[0].pluginId);
   */
  validPlugins(options: Omit<PluginQueryOptions, 'insertType' | 'sessionUid' | 'channelUid'> = {}): Promise<PluginRow[]> {
    this.assertLive();
    return this.client.plugins.query({ ...options, insertType: this.id, sessionUid: this.sessionUid, channelUid: this.channelUid });
  }

  /** Remove the plugin from this slot. */
  clear(): Promise<unknown> {
    this.paramsLoad?.cancel();
    return this.wire.post(`/sessions/${this.sessionUid}/set_inserts`, { session_uid: this.sessionUid, channel_uid: this.channelUid, inserts: [{ insert_type: this.id, plugin_id: '' }] });
  }

  /**
   * Follow the parameters of a load about to be sent: the control nodes the engine adds to
   * this slot from now on. The engine adds them uninitialized and initializes them one by one
   * after it reports the instance id (fact 287), so the load is ready once it has a new
   * instance id and every control it added is `initialized`, or once it reports a
   * `plugin_error`. Parameters left from an earlier plugin (fact 86) are not added, so they
   * are not waited for; a load that adds none is ready on its instance id. Replaces a load
   * still being followed, and stops by itself after `PARAMS_FOLLOW_MS`.
   */
  private followParams(pluginId: string): ParamsLoad {
    this.paramsLoad?.cancel();
    const slotPrefix = `${this.path}/`;
    const controlsPrefix = `${this.path}/controls/`;
    const instanceBefore = this.instanceId.value ?? null;
    const added = new Map<string, boolean>();   // control id -> initialized
    const waiters = new Set<() => void>();
    let failed = false;
    let finished = false;
    let scheduled = false;
    const initializedIn = (data: unknown): boolean => {
      if (!data || typeof data !== 'object') return false;
      const props = ((data as { properties?: unknown }).properties ?? data) as Record<string, unknown>;
      return props['initialized'] === true;
    };
    const ready = (): boolean => {
      if (failed) return true;
      if (this.pluginId.value !== pluginId) return false;
      const instance = this.instanceId.value ?? null;
      if (instance === null || instance === instanceBefore) return false;
      for (const initialized of added.values()) if (!initialized) return false;
      return true;
    };
    const finish = (): void => {
      if (finished) return;
      finished = true;
      clearTimeout(lifetime);
      for (const off of offs) off();
      if (this.paramsLoad === load) this.paramsLoad = undefined;
      for (const wake of waiters) wake();
      waiters.clear();
    };
    const check = (): void => {
      if (finished || scheduled) return;
      scheduled = true;
      // Let the pushes of the same turn land first: the last parameter can arrive with the
      // instance id.
      setTimeout(() => {
        scheduled = false;
        if (!finished && ready()) finish();
      }, 0);
    };
    const offEvent = this.client.store.onEvent((e: Event) => {
      if (!e.path.startsWith(slotPrefix)) return;
      if (e.path.startsWith(controlsPrefix)) {
        const rest = e.path.slice(controlsPrefix.length);
        const slash = rest.indexOf('/');
        if (slash < 0) {
          if (e.operation === 'added') added.set(rest, initializedIn(e.data));
          else if (e.operation === 'removed') added.delete(rest);
        } else if (!e.operation && rest.slice(slash + 1) === 'initialized') {
          const id = rest.slice(0, slash);
          if (added.has(id)) added.set(id, e.data === true);
        }
      } else if (!e.operation && e.path === `${slotPrefix}plugin_error` && typeof e.data === 'string' && e.data !== '') {
        failed = true;
      }
      check();
    });
    // Hold the controls' pushes for the load even where nothing else watches the slot.
    const watch = this.client.store.watch(`${this.path}/controls`, { recursive: true, load: false });
    const offs = [offEvent, watch.release, this.pluginId.onChange(check), this.instanceId.onChange(check), this.onDispose(finish)];
    const lifetime = setTimeout(finish, PARAMS_FOLLOW_MS);
    const load: ParamsLoad = {
      pluginId,
      wait: (timeoutMs) =>
        finished
          ? Promise.resolve()
          : new Promise<void>((resolve, reject) => {
              const wake = (): void => {
                clearTimeout(timer);
                resolve();
              };
              const timer = setTimeout(() => {
                waiters.delete(wake);
                reject(new RequestTimeout('set_inserts', this.path, timeoutMs));
              }, timeoutMs);
              waiters.add(wake);
              check();
            }),
      cancel: finish,
    };
    this.paramsLoad = load;
    return load;
  }

  /**
   * Resolve once the slot holds a loaded plugin (it has an instance id) or reports a
   * `plugin_error` (fact 86). For a load this client sent ({@link setPlugin}, waiting or not),
   * it also waits for the plugin's parameters, which the engine publishes after the instance id
   * (fact 287): {@link params} lists them all once this resolves. With `pluginId`, wait for that
   * plugin rather than whatever the slot held before. Rejects with {@link RequestTimeout} after
   * `timeoutMs`.
   *
   * @example
   * await slot.waitForPlugin();
   * if (slot.pluginError.value) show(slot.pluginError.value);
   */
  async waitForPlugin(timeoutMs = 10_000, pluginId?: string): Promise<void> {
    const started = Date.now();
    await this.waitForLoad(timeoutMs, pluginId);
    const params = this.paramsLoad;
    if (params && (pluginId === undefined || params.pluginId === pluginId) && this.pluginId.value === params.pluginId) {
      await params.wait(Math.max(0, timeoutMs - (Date.now() - started)));
    }
  }

  /** {@link waitForPlugin} without the parameters: the instance id or a `plugin_error`. */
  private waitForLoad(timeoutMs: number, pluginId?: string): Promise<void> {
    const done = () => {
      if (pluginId !== undefined && this.pluginId.value !== pluginId) return false;
      return this.loaded.value === true || Boolean(this.pluginError.value);
    };
    if (done()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const offs: (() => void)[] = [];
      const finish = (err?: Error) => {
        clearTimeout(timer);
        for (const off of offs) off();
        if (err) reject(err);
        else resolve();
      };
      const timer = setTimeout(() => finish(new RequestTimeout('set_inserts', this.path, timeoutMs)), timeoutMs);
      const check = () => {
        if (done()) finish();
      };
      offs.push(this.pluginId.onChange(check), this.instanceId.onChange(check), this.pluginError.onChange(check));
      // A push may have been missed or held back; read the slot once in case it already landed.
      void this.client.store.load(this.path, { children: false, commands: false, flatvalue: true }).then(check, () => {});
    });
  }

  /**
   * Set IN (true) or bypass (false) through the engine's undoable, group-aware path.
   *
   * Rejects with `Luna.Unsupported` when the slot's plugin has no bypass control
   * ({@link bypassControl} empty, as on Apple AUs): LUNA would answer success and change
   * nothing (fact 255). Use {@link setBypassed} to bypass any plugin. An empty slot rejects
   * with `empty_slot`. Inside a batch {@link Session.transaction} the slot is not checked, as
   * LUNA holds its pushes until the commit (fact 74).
   *
   * @example
   * if (slot.bypassControl.value) await slot.setIn(false);
   */
  async setIn(on: boolean, contextType = 'main'): Promise<unknown> {
    if (this.client.openTransactions.get(this.sessionUid) !== 'batch') {
      if ((await this.bypassKind('setIn')) === 'power') {
        throw new Unsupported(`setIn(): ${this.pluginId.value} in ${this.id} has no bypass control, so LUNA has no IN/OUT for it; use setBypassed() or setPower()`);
      }
    }
    return this.postInOut(on, contextType);
  }

  /**
   * Bypass (true) or restore (false) the plugin in this slot, whatever kind it is: through
   * IN/OUT ({@link setIn}) where it has a bypass control, and otherwise by powering it off and
   * on ({@link setPower}), as LUNA's "Disable All" does. Either way it is one undo step that
   * follows the channel's mix group. Reads the slot first, so it is safe right after
   * {@link setPlugin}. An empty slot rejects with `empty_slot`; inside a batch transaction it
   * rejects with `unavailable`, since the slot cannot be read there (fact 74).
   *
   * @example
   * bypassButton.onclick = () => slot.setBypassed(slot.bypassed.value !== true);
   */
  async setBypassed(bypassed: boolean, contextType = 'main'): Promise<void> {
    if (this.client.openTransactions.get(this.sessionUid) === 'batch') {
      throw new UAError('unavailable', 'setBypassed(): cannot tell IN/OUT from power inside a batch transaction; use setIn() or setPower()', { path: this.path });
    }
    let kind = await this.bypassKind('setBypassed');
    if (kind === 'unknown') {
      await this.waitForPlugin();
      kind = await this.bypassKind('setBypassed');
    }
    if (kind === 'power') {
      await this.setPower(!bypassed, contextType);
      return;
    }
    await this.postInOut(!bypassed, contextType);
  }

  /**
   * Read the slot, then say how it is bypassed: `in-out` through its bypass control (or when
   * LUNA does not report one either way), `power` when a loaded plugin has none, `unknown`
   * while a plugin with none reported is still loading (it may not have reported it yet,
   * fact 86). Rejects with `empty_slot` for an empty slot.
   */
  private async bypassKind(what: string): Promise<'in-out' | 'power' | 'unknown'> {
    this.assertLive();
    await this.client.store.load(this.path, { children: false, commands: false, flatvalue: true });
    if (this.isEmpty) throw new UAError('empty_slot', `${what}(): ${this.id} has no plugin`, { path: this.path });
    const name = this.bypassControl.value;
    // A LUNA that does not report the property: send IN/OUT, as before it was checked.
    if (name === undefined || name) return 'in-out';
    return this.loaded.value || this.pluginError.value ? 'power' : 'unknown';
  }

  private postInOut(on: boolean, contextType: string): Promise<unknown> {
    return this.wire.post(`/sessions/${this.sessionUid}/contexts/${contextType}/commands/set_inserts_in_out`, {
      session_uid: this.sessionUid,
      channel_uid: this.channelUid,
      inserts: [this.id],
      value: on,
    });
  }

  /**
   * Power the plugin in this slot on or off (`plugin_power`) through the edit context's
   * `set_inserts_power`, as LUNA's insert power switch does: one undo step, fanned out over the
   * channel's mix group, and a frozen slot is left alone (fact 171). Power is not bypass (see
   * {@link setIn}): every loaded plugin has it, instruments included. Resolves once
   * {@link pluginPower} shows it; for a frozen slot, on LUNA's reply.
   *
   * @example
   * await slot.setPower(false);
   * slot.pluginPower.value; // false
   */
  async setPower(on: boolean, contextType = 'main'): Promise<void> {
    await this.wire.post(`/sessions/${this.sessionUid}/contexts/${contextType}/commands/set_inserts_power`, {
      session_uid: this.sessionUid,
      channel_uid: this.channelUid,
      inserts: [this.id],
      value: on,
    });
    if (this.frozen.value === true) return;
    await settle(() => this.pluginPower.value === on, 'set power', {
      path: this.path,
      disposed: () => this.disposed,
      refresh: () => this.client.store.load(this.path, { children: false, commands: false, flatvalue: true }),
      flush: () => this.client.store.scheduler.flush(),
    });
  }

  /**
   * Move the plugin in this slot to `destination`, on this channel or another of the session,
   * with its state, parameters, automation and preset, in one undo step (`move_insert`,
   * fact 173). An occupied `effect_N` destination makes room: LUNA shuffles its neighbours
   * toward the nearest empty slot. Resolves once `destination` shows the plugin.
   *
   * The SDK refuses (code `invalid_slot`) a move between slots of different kinds, such as the
   * `console` slot and an `effect_N` slot: LUNA does not check, and such a move corrupts the
   * channel's chain. It refuses an empty source with `empty_slot`, since LUNA would clear the
   * destination.
   *
   * @example
   * await track.effects.byId('effect_0')!.moveTo(track.effects.byId('effect_3')!);
   */
  moveTo(destination: Effect, options: { timeoutMs?: number } = {}): Promise<void> {
    return this.transfer(destination, false, options.timeoutMs);
  }

  /**
   * Copy the plugin in this slot, with its state, parameters, automation and preset, to
   * `destination`, leaving this slot as it is. See {@link moveTo} for the rules.
   *
   * @example
   * await vocal.effects.byId('effect_0')!.copyTo(backing.effects.byId('effect_0')!);
   */
  copyTo(destination: Effect, options: { timeoutMs?: number } = {}): Promise<void> {
    return this.transfer(destination, true, options.timeoutMs);
  }

  private async transfer(destination: Effect, copy: boolean, timeoutMs: number | undefined): Promise<void> {
    this.assertLive();
    const what = copy ? 'copyTo' : 'moveTo';
    if (destination.sessionUid !== this.sessionUid) throw new UAError('invalid_slot', `${what}(): the destination is in another session`, { path: destination.path });
    if (slotKind(this.id) !== slotKind(destination.id)) throw new UAError('invalid_slot', `${what}(): ${this.id} and ${destination.id} are different kinds of slot`, { path: this.path });
    const read = { children: false, commands: false, flatvalue: true } as const;
    await Promise.all([this.client.store.load(this.path, read), this.client.store.load(destination.path, read)]);
    const pluginId = this.pluginId.value;
    if (!pluginId) throw new UAError('empty_slot', `${what}(): ${this.id} has no plugin`, { path: this.path });
    if (destination.path === this.path) return;
    await this.wire.post('/move_insert', { session_uid: this.sessionUid, source_uid: this.uid.value, destination_uid: destination.uid.value, copy });
    await settle(() => destination.pluginId.value === pluginId, what, {
      path: destination.path,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      disposed: () => destination.disposed,
      refresh: () => this.client.store.load(destination.path, read),
      flush: () => this.client.store.scheduler.flush(),
    });
  }

  /**
   * Open this plugin's editor window in LUNA, as clicking it in LUNA's mixer does, or bring
   * it to the front. Resolves once {@link editorOpen} shows it; LUNA's reply alone proves
   * nothing, as an empty slot or a plugin LUNA will not show opens nothing (fact 126). That
   * rejects with code `no_effect`; an empty slot rejects at once with `empty_slot`. Pass
   * `wait: false` to resolve on the reply alone. Needs `/gui`: a headless engine or an older
   * LUNA rejects with `Luna.Unsupported`.
   *
   * @example
   * nameLabel.onclick = () => slot.openEditor();
   * slot.editorOpen.onChange(() => nameLabel.classList.toggle('open', slot.editorOpen.value === true));
   */
  async openEditor(options: { wait?: boolean; timeoutMs?: number } = {}): Promise<void> {
    if (this.isEmpty) throw new UAError('empty_slot', `openEditor: ${this.id} has no plugin`, { path: this.path });
    await this.client.gui.showPlugin(this.channelUid, this.id, { sessionUid: this.sessionUid });
    if (options.wait !== false) await this.settleEditor(true, 'openEditor', options.timeoutMs);
  }

  /**
   * Close this plugin's editor window in LUNA, if it is open. Resolves once
   * {@link editorOpen} is false; see {@link openEditor}.
   *
   * @example
   * if (slot.editorOpen.value) await slot.closeEditor();
   */
  async closeEditor(options: { wait?: boolean; timeoutMs?: number } = {}): Promise<void> {
    await this.client.gui.hidePlugin(this.channelUid, this.id, { sessionUid: this.sessionUid });
    if (options.wait !== false) await this.settleEditor(false, 'closeEditor', options.timeoutMs);
  }

  private async settleEditor(open: boolean, what: string, timeoutMs?: number): Promise<void> {
    await this.client.gui.watchPluginWindows();
    // Nothing to wait on where LUNA does not report editor windows.
    if (this.editorOpen.value === undefined) return;
    await settle(() => this.editorOpen.value === open, what, {
      path: this.path,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      disposed: () => this.disposed,
      refresh: () => this.client.store.load('/gui/plugin_windows'),
    });
  }

  /**
   * Load a preset onto the plugin in this slot: its state and its identity, so `presetUid`
   * and `presetName` follow (fact 122). The preset must belong to the slot's plugin; take its
   * uid from {@link Presets.query}, {@link Presets.recommend} or a {@link PresetSelection}.
   * Rejects with code `unavailable` when the slot is empty.
   *
   * @example
   * const [row] = await luna.presets.query({ pluginId: slot.pluginId.value!, search: 'Clean' });
   * await slot.loadPreset(row.uid);
   * slot.presetName.value; // row.name
   */
  async loadPreset(presetUid: string): Promise<void> {
    this.assertLive();
    if (this.pluginId.value === undefined || this.uid.value === undefined) await this.load();
    const pluginId = this.pluginId.value;
    if (!pluginId) throw new UAError('unavailable', `loadPreset(): ${this.id} holds no plugin`, { path: this.path });
    await this.wire.post(`/presets/plugins/${pluginId}/load`, { session_uid: this.sessionUid, uid: this.uid.value, preset_uid: presetUid });
  }

  /** Step through the plugin's presets. */
  nextPreset(): Promise<unknown> {
    return this.post('commands/preset_browser_increment');
  }

  previousPreset(): Promise<unknown> {
    return this.post('commands/preset_browser_decrement');
  }

  protected override release(): void {
    this.controls.dispose();
    this.metersFolder?.dispose();
  }
}

/**
 * The kind of insert slot an id names, as LUNA's own move guard groups them: every
 * `effect_N` is one kind, likewise `record_fx_N`, `midi_N` and `clip_effect_N`; any other
 * slot (`console`, `instrument`, ...) is a kind of its own.
 */
function slotKind(slot: string): string {
  const m = /^(effect|record_fx|midi|clip_effect)_\d+$/.exec(slot);
  return m ? `${m[1]}_N` : slot;
}
