/**
 * What tracks and buses share: a strip with outputs, controls and effects.
 * `/sessions/<uid>/tracks/<id>` and `/sessions/<uid>/buses/<id>`.
 */
import type { Client } from '../client/client';
import { automationModeOrdinal, type AutomationModeName } from './automation';
import type { Prop, WritableProp } from '../store/prop';
import { Collection } from './collection';
import type { Control } from './control';
import { Controls } from './controls';
import { Effect, type SetPluginOptions } from './effect';
import type { Meter } from './meter';
import { Node } from './node';
import { Output } from './output';
import type { PresetRow } from './presets';
import { settle } from './settle';

export type AutomationMode = 'off' | 'read' | 'write' | 'touch' | 'latch';
export type StemFormat = 'mono' | 'stereo' | (string & {});

/** Options for {@link Channel.insert}: a slot, and the plugin options of {@link Effect.setPlugin}. */
export interface InsertOptions extends SetPluginOptions {
  /** The slot to load into, such as `effect_2`. Default: the first empty effect slot. */
  slot?: string;
}

/** Options for {@link Channel.duplicate}. */
export interface DuplicateOptions {
  /** Copy clips and automation too. Default true; false copies routing, plugins and I/O only. */
  includeContent?: boolean;
  /** The track or bus (or its uid) to put the copy right after. Default: right after this one. */
  after?: Channel | string;
  /** How long to wait for the copy to be listed. */
  timeoutMs?: number;
}

export abstract class Channel extends Node {
  readonly uid: Prop<string>;
  readonly name: WritableProp<string>;
  readonly order: Prop<number>;
  /** ARGB packed integer as the engine stores it. */
  readonly color: WritableProp<number>;
  readonly comments: WritableProp<string>;
  readonly stemFormat: Prop<StemFormat>;
  readonly automationMode: Prop<AutomationMode>;
  readonly folderUid: Prop<string | null>;
  readonly frozen: Prop<boolean>;
  readonly enabled: Prop<boolean>;
  /** Strip-level controls (`solo`, trims, preamp). */
  readonly controls: Controls;
  readonly outputs: Collection<Output>;
  /** The `main` output, always present. */
  readonly main: Output;
  /** All insert slots, including `console` and `sidechain_filter`. See {@link effectSlots}. */
  readonly effects: Collection<Effect>;
  /**
   * The uid of the track preset (or, on a track, instrument plugin preset) the channel was made
   * from or last had applied, or null (facts 132, 169).
   */
  readonly presetUid: Prop<string | null>;
  /** That preset's name, or null. */
  readonly presetName: Prop<string | null>;
  /**
   * True once the name was set as the user's own (LUNA's rename, or {@link rename}): a track
   * preset loaded later keeps it (facts 165, 269). `name.set` leaves it as it is.
   */
  readonly nameModified: Prop<boolean>;

  /** @internal */
  constructor(
    client: Client,
    path: string,
    /** Uid of the owning session, for session-level commands that name this channel. */
    readonly sessionUid: string,
  ) {
    super(client, path);
    this.uid = this.prop<string>('uid');
    this.name = this.writableProp<string>('name');
    this.order = this.prop<number>('order');
    this.color = this.writableProp<number>('color');
    this.comments = this.writableProp<string>('comments');
    this.stemFormat = this.prop<StemFormat>('stem_format');
    this.automationMode = this.prop<AutomationMode>('automation_mode');
    this.folderUid = this.prop<string | null>('folder_uid');
    this.frozen = this.prop<boolean>('frozen');
    this.enabled = this.prop<boolean>('enabled');
    this.controls = new Controls(client, `${path}/controls`);
    // levels 3 reaches each output's `assignment_objects/<uid>` names, the handles routing needs (fact 83).
    this.outputs = new Collection<Output>(client, `${path}/outputs`, (p) => new Output(client, p), { levels: 3, commands: false, flatvalue: true });
    this.main = new Output(client, `${path}/outputs/main`);
    this.effects = new Collection<Effect>(client, `${path}/effects`, (p) => new Effect(client, p, sessionUid, this.id), { levels: 2, commands: false, flatvalue: true });
    this.presetUid = this.prop<string | null>('preset_uid');
    this.presetName = this.prop<string | null>('preset_name');
    this.nameModified = this.prop<boolean>('name_modified');
  }

  /**
   * Apply a track preset to this track or bus in one undo step, as LUNA's PRESETS > Assign
   * does (facts 132, 169). It replaces the plugins, sends and mixer settings; on a track, an
   * instrument plugin's preset replaces the instrument only. The channel takes the preset's
   * name unless {@link nameModified} is true. {@link presetUid} follows.
   *
   * @example
   * const [row] = await luna.presets.query({ deviceTypeId: 'track' });
   * await channel.loadPreset(row);
   */
  abstract loadPreset(preset: string | Pick<PresetRow, 'uid'>): Promise<void>;

  /**
   * Delete this track or bus. See {@link Track.delete} and {@link Bus.delete}.
   *
   * @example
   * await channel.delete();
   */
  abstract delete(): Promise<void>;

  /**
   * Duplicate this track or bus in one undo step and resolve to the copy, a {@link Track} or a
   * {@link Bus} like this one, once the session lists it with its properties loaded (fact 166).
   * LUNA copies clips and automation unless `includeContent` is false (then routing, plugins
   * and I/O only). The copy goes right after the track or bus `after` names, else right after
   * this one. (LUNA's field is `before_uid`, but it places the copy after that channel.) The
   * SDK names the new uid up front (`destination_track_uid`), so nothing is found by name.
   *
   * @throws {UAError} `invalid_value` for the master bus, which LUNA does not duplicate
   * (fact 269).
   * @example
   * const copy = await channel.duplicate({ includeContent: false, after: other });
   * copy.name.value; // LUNA's name for the copy
   */
  abstract duplicate(options?: DuplicateOptions): Promise<Channel>;

  /** @internal Post `duplicate_tracks` for this channel and resolve once `list` holds the copy. */
  protected async duplicateInto<T extends Channel>(list: Collection<T>, what: string, options: DuplicateOptions): Promise<T> {
    this.assertLive();
    const uid = newChannelUid();
    const payload: Record<string, unknown> = { session_uid: this.sessionUid, track_uid: [this.id], destination_track_uid: [uid] };
    if (options.includeContent !== undefined) payload['include_content'] = options.includeContent;
    if (options.after !== undefined) payload['before_uid'] = typeof options.after === 'string' ? options.after : options.after.id;
    await this.wire.post(`/sessions/${this.sessionUid}/duplicate_tracks`, payload);
    await settle(() => list.byId(uid) !== undefined, what, {
      path: list.path,
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      refresh: () => list.reload(),
      flush: () => this.client.store.scheduler.flush(),
    });
    await list.membersReady();
    await this.client.settled();
    return list.byId(uid)!;
  }

  /**
   * Rename the track or bus as LUNA's own rename does: the name is marked as the user's
   * ({@link nameModified}), so a track preset loaded later keeps it (facts 165, 269).
   * `name.set` renames without that mark, and the next {@link loadPreset} replaces the name.
   * Optimistic like `name.set`; {@link nameModified} follows on LUNA's push.
   *
   * @example
   * await channel.rename('Lead Vocal');
   * await channel.loadPreset(preset); // still 'Lead Vocal'
   */
  async rename(name: string): Promise<void> {
    this.assertLive();
    // A track takes the mark as request parameter `name_modified=true` on the name write
    // (fact 165); a bus ignores that parameter, and Bus writes the mark itself (fact 269).
    await this.client.store.set(this.path, 'name', name, name, { name_modified: 'true' });
    // LUNA can answer before it delivers an earlier push of the old name (just after the
    // channel was made, say), which would put the old name back; re-read until LUNA shows the
    // new one.
    await settle(() => this.name.value === name, 'rename', {
      path: this.path,
      disposed: () => this.disposed,
      refresh: () => this.client.store.load(this.path, { children: false, commands: false, flatvalue: true, propfilter: ['name', 'name_modified'] }),
      flush: () => this.client.store.scheduler.flush(),
    });
  }

  /** The user-facing `effect_0`..`effect_N` slots in order. */
  get effectSlots(): Effect[] {
    return this.effects.items.filter((e) => e.isEffectSlot).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  }

  /** Effect slots that hold a plugin. */
  get loadedEffects(): Effect[] {
    return this.effectSlots.filter((e) => !e.isEmpty);
  }

  /**
   * Load a plugin into the first empty effect slot (or a named slot) and resolve to the slot,
   * once the plugin has loaded and its parameters are published (see {@link Effect.setPlugin} for `wait`, `timeoutMs` and the
   * preset options). `undefined` when there is no empty slot or no slot of that name.
   *
   * Inside a batch {@link Session.transaction} it resolves on LUNA's reply without waiting,
   * and the slot still reads empty until the commit (fact 74): a second `insert()` on the same
   * channel in that batch would pick the same slot. Name the slots, or use
   * {@link Session.insertPlugins}, which places and waits for several at once.
   *
   * @example
   * const slot = await track.insert('com.uaudio.uadx.1176');
   * await track.insert('uaudio_qi', { slot: 'effect_2', presetUid });
   */
  async insert(pluginId: string, slotOrOptions?: string | InsertOptions): Promise<Effect | undefined> {
    const options: InsertOptions = typeof slotOrOptions === 'string' ? { slot: slotOrOptions } : (slotOrOptions ?? {});
    await this.effects.load();
    const target = options.slot ? this.effects.byId(options.slot) : this.effectSlots.find((e) => e.isEmpty);
    if (!target) return undefined;
    const { slot: _slot, ...plugin } = options;
    await target.setPlugin(pluginId, plugin);
    return target;
  }

  /**
   * Set this track's or bus's automation mode (`off | read | write | touch | latch`) in one
   * undo step. `set_automode_on_tracks` takes track and bus uids alike (fact 167);
   * {@link automationMode} follows on LUNA's push.
   *
   * @example
   * await track.setAutomationMode('touch');
   * await session.master!.setAutomationMode('read');
   */
  setAutomationMode(mode: AutomationModeName): Promise<unknown> {
    return this.wire.post(`/sessions/${this.sessionUid}/set_automode_on_tracks`, { uid: this.sessionUid, tracks: [this.id], automation_mode: automationModeOrdinal(mode) });
  }

  /** Main output gain. */
  get gain(): Control {
    return this.main.gain;
  }
  /** Main output pan. */
  get pan(): Control {
    return this.main.pan;
  }
  /** Main output mute. */
  get mute(): Control {
    return this.main.mute;
  }
  /** Main output level meter. */
  get meter(): Meter {
    return this.main.meter;
  }

  /**
   * Solo, a strip-level control (`controls/solo`), unlike mute, which is on the main output.
   * Every track and bus has one, the master and the cue buses included (fact 268).
   *
   * @example
   * await channel.loadStrip();
   * channel.solo.on;              // a track or a bus alike
   * await channel.solo.toggle();
   */
  get solo(): Control {
    return this.controls.get('solo');
  }

  /**
   * Solo safe (`controls/solo_safe`), which keeps the channel playing while others are soloed,
   * or `undefined` where the channel has none. Every bus has one, and so do audio, instrument
   * and multi-output tracks; LUNA's click and count-in tracks have it on. Video and MIDI matrix
   * tracks have none (fact 268). Known once {@link controls} has loaded ({@link loadStrip}
   * loads it); `undefined` before then.
   *
   * @example
   * await channel.loadStrip();
   * channel.soloSafe?.on;
   */
  get soloSafe(): Control | undefined {
    return this.controls.byId('solo_safe');
  }

  /**
   * Load this strip's properties, its strip-level {@link controls} (solo, solo safe, trims),
   * the main output's controls, and its destinations, so the fader, pan, mute and solo are
   * readable and `main.assigned` and `main.destination` are right when it resolves.
   *
   * Inserts and sends are not loaded: a strip that shows them also needs
   * `await channel.effects.load()` (slots and their plugins) and `await channel.outputs.load()`
   * (the sends and cue outputs, each send's own controls with `send.controls.load()`). They are
   * left out because a mixer of many channels would otherwise read every slot and send of every
   * channel whether it shows them or not.
   *
   * @example
   * await Promise.all(session.channelsInOrder.map((c) => c.loadStrip()));
   * await Promise.all(session.channelsInOrder.map((c) => c.effects.load())); // only if inserts are shown
   */
  async loadStrip(): Promise<void> {
    await Promise.all([this.load({ flatvalue: true, commands: false }), this.controls.load(), this.main.controls.load(), this.main.loadDestinations()]);
  }

  protected override release(): void {
    this.controls.dispose();
    this.outputs.dispose();
    this.main.dispose();
    this.effects.dispose();
  }
}

/** A fresh channel uid as LUNA writes them: 32 lowercase hex digits. */
function newChannelUid(): string {
  return globalThis.crypto.randomUUID().replaceAll('-', '');
}
