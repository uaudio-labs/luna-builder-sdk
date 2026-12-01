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
 * handled by the engine. {@link Effect.in} and {@link Effect.setIn} wrap that.
 *
 * @example
 * const slot = track.effects.byId('effect_0')!;
 * await slot.setPlugin('com.uaudio.uadx.1176');
 * await slot.waitForPlugin();
 * slot.pluginName.value;                          // '1176 ...'
 * await slot.setIn(false);                        // bypass
 * slot.controls.items.map((c) => c.name.value);   // plugin parameters
 * await slot.openEditor();                        // the plugin's window in LUNA
 */
import type { Client } from '../client/client';
import { derived, type Prop } from '../store/prop';
import { RequestTimeout, UAError } from '../wire/errors';
import { settle } from './settle';
import type { Control } from './control';
import { Controls } from './controls';
import { Node } from './node';
import type { PluginQueryOptions, PluginRow } from './plugins';

/**
 * An insert slot's name, as LUNA writes it in `insert_type` and in the effect's path.
 * `'instrument'` is an instrument track's instrument slot (`effects/instrument`), ahead of the
 * `effect_N` inserts. {@link isRecordFxSlot} and {@link insertSlotForAlias} help with the rest.
 */
export type InsertSlot = 'console' | 'instrument' | 'reserved_0' | `effect_${number}` | `record_fx_${number}` | 'sidechain_filter' | (string & {});

/** Options for {@link Effect.setPlugin} and {@link Channel.insert}. */
export interface SetPluginOptions {
  /** The plugin's name, stored with the slot. */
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
  }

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
   * loaded. `set_inserts` answers `null` whether or not the plugin exists (fact 86), so the
   * slot is the proof: an unknown or unusable plugin rejects with the slot's
   * `plugin_error` as the code (for example `mixer.missing_plug-in`). Pass `wait: false`
   * to resolve on the reply alone.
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
   * // Several slots as one undo step: insert inside the batch, wait after the commit.
   * await session.transaction('Add EQs', async () => {
   *   for (const s of slots) await s.setPlugin('uaudio_qi');
   * });
   * await Promise.all(slots.map((s) => s.waitForPlugin(10_000, 'uaudio_qi')));
   */
  async setPlugin(pluginId: string, options: SetPluginOptions = {}): Promise<unknown> {
    const batch = this.client.openTransactions.get(this.sessionUid) === 'batch';
    if (batch && options.wait === true) throw new UAError('unavailable', `setPlugin(): cannot wait for ${pluginId} inside a batch transaction, which holds the slot's pushes until the commit; call slot.waitForPlugin() after it`, { path: this.path });
    const insert: Record<string, unknown> = { insert_type: this.id, plugin_id: pluginId };
    if (options.pluginName !== undefined) insert['plugin_name'] = options.pluginName;
    if (options.presetName !== undefined) insert['preset_name'] = options.presetName;
    if (options.presetUid !== undefined) insert['preset_uid'] = options.presetUid;
    const reply = await this.wire.post(`/sessions/${this.sessionUid}/set_inserts`, { session_uid: this.sessionUid, channel_uid: this.channelUid, inserts: [insert] });
    if (options.wait === false || batch) return reply;
    await this.waitForPlugin(options.timeoutMs, pluginId);
    const error = this.pluginError.value;
    if (error) throw new UAError(error, `${pluginId} did not load into ${this.id}: ${error}`, { path: this.path });
    return reply;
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
    return this.wire.post(`/sessions/${this.sessionUid}/set_inserts`, { session_uid: this.sessionUid, channel_uid: this.channelUid, inserts: [{ insert_type: this.id, plugin_id: '' }] });
  }

  /**
   * Resolve once the slot holds a loaded plugin (it has an instance id) or reports a
   * `plugin_error` (fact 86). With `pluginId`, wait for that plugin rather than whatever
   * the slot held before. Rejects with {@link RequestTimeout} after `timeoutMs`.
   *
   * @example
   * await slot.waitForPlugin();
   * if (slot.pluginError.value) show(slot.pluginError.value);
   */
  waitForPlugin(timeoutMs = 10_000, pluginId?: string): Promise<void> {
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

  /** Set IN (true) or bypass (false) through the engine's undoable, group-aware path. */
  setIn(on: boolean, contextType = 'main'): Promise<unknown> {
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
