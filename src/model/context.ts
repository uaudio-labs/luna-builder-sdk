/**
 * An edit context: `/sessions/<uid>/contexts/<id>`. `main` is the arrangement window; `editor`
 * and `alt_<n>` exist for other windows. Selection and zoom are plain property writes; a fixed
 * set of edit operations lives under `commands/`.
 *
 * Many session commands default their range and tracks to this context's selection when the
 * fields are omitted, so setting the selection first is the usual pattern.
 *
 * @example
 * const ctx = session.context;               // 'main'
 * await ctx.select({ startTick: 0, stopTick: Luna.WHOLE_NOTE * 4, trackUids: [track.id] });
 * await ctx.run('duplicate');
 * await ctx.nudge(Luna.SIXTEENTH_NOTE);
 */
import type { Client } from '../client/client';
import { derived, writable, type Prop, type WritableProp } from '../store/prop';
import { UAError, Unsupported } from '../wire/errors';
import { midiOperationPayload, type MidiOperation } from './midi-operations';
import { Node } from './node';
import { postControlValues, type ControlValue, type ControlValueRange } from './control-values';

export type ContextType = 'main' | 'editor' | `alt_${number}` | string;

/** One playlist's selected notes as LUNA stores them: `[pitch, start, stop, rowid]` in absolute ticks. */
export interface SelectedNotes {
  readonly playlist_uid: string;
  readonly notes: ReadonlyArray<readonly [number, number, number, number]>;
}

/** The six selection properties as LUNA holds them, for {@link Context.restore}. */
export interface SelectionSnapshot {
  readonly focus: unknown;
  readonly selection_start: unknown;
  readonly selection_stop: unknown;
  readonly selection_notes: unknown;
  readonly selection_playlists: unknown;
  readonly selection_tracks: unknown;
}

const SELECTION_PROPS = ['focus', 'selection_start', 'selection_stop', 'selection_notes', 'selection_playlists', 'selection_tracks'] as const;

/** Decode LUNA's `selection_notes` (an array, or `null`, or garbage) into frozen rows. */
export function selectedNotes(value: unknown): readonly SelectedNotes[] {
  if (!Array.isArray(value)) return Object.freeze([]);
  const out: SelectedNotes[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const e = entry as { playlist_uid?: unknown; notes?: unknown };
    if (typeof e.playlist_uid !== 'string' || !Array.isArray(e.notes)) continue;
    const notes = e.notes
      .filter((n): n is [number, number, number, number] => Array.isArray(n) && n.length === 4 && n.every((v) => typeof v === 'number'))
      .map((n) => Object.freeze([n[0], n[1], n[2], n[3]] as const));
    out.push(Object.freeze({ playlist_uid: e.playlist_uid, notes: Object.freeze(notes) }));
  }
  return Object.freeze(out);
}

/**
 * A grid size as `context.grid` holds it (fact 273). `'ruler'` follows LUNA's zoom.
 */
export type GridValue = 'bar' | 'beat' | 'ruler' | '1_2' | '1_4' | '1_8' | '1_16' | '1_32' | '1_64';

/** A grid modifier as `context.gridModifier` holds it (fact 273). */
export type GridModifier = 'normal' | 'dotted' | 'triplet' | 'swing';

export class Context extends Node {
  readonly contextType: Prop<ContextType>;
  /**
   * Selection range in ticks; `null` when nothing is selected. LUNA reports a cleared selection
   * property as the string `"null"` (fact 246); these props and {@link selectionNotes} read it as `null`.
   */
  readonly selectionStart: WritableProp<number | null>;
  readonly selectionStop: WritableProp<number | null>;
  readonly selectionTracks: WritableProp<string[] | null>;
  readonly selectionPlaylists: WritableProp<string[] | null>;
  /**
   * Selected notes per playlist, in absolute ticks. The selection-based MIDI verbs
   * (`mute_notes`, `clear`, `change_velocity`) act on this, not on a clip (fact 74).
   */
  readonly selectionNotes: WritableProp<SelectedNotes[] | null>;
  /** The focused track, distinct from the selected set. */
  readonly lastSelectedTrack: WritableProp<string | null>;
  readonly collapsedFolders: WritableProp<string[] | null>;
  readonly pinnedTracks: Prop<string[] | null>;
  readonly hiddenTracks: Prop<string[] | null>;
  /** Zoom. */
  readonly pixelsPerTick: WritableProp<number>;
  /**
   * The tick at the left edge of this window's timeline view, with {@link pixelsPerTick} the
   * horizontal scroll (fact 159). Stored with the session, not undoable; `undefined` until
   * something has set it. A page that draws its own timeline can share its scroll through it.
   * LUNA's own timeline neither reads nor writes it: to scroll that, use {@link reveal}.
   *
   * @example
   * const x = (tick: number) => (tick - (ctx.timelineViewStartTick.value ?? 0)) * ctx.pixelsPerTick.value!;
   * await ctx.timelineViewStartTick.set(Luna.WHOLE_NOTE * 8);
   */
  readonly timelineViewStartTick: WritableProp<number>;
  readonly gridEnable: WritableProp<boolean>;
  /**
   * Grid size: one of {@link GridValue}, such as `1_4`, `1_8`, `bar`. `timeline.gridTicks()`
   * lists its lines.
   */
  readonly grid: WritableProp<string>;
  /**
   * How the grid's note value is played (fact 273): `'normal'`, `'dotted'`, `'triplet'` or
   * `'swing'`. LUNA rejects any other value with `uasrv.invalid_value`.
   *
   * @example
   * const cuts = session.musical.timeline.gridTicks(start, stop, ctx.grid.value as Luna.GridValue, ctx.gridModifier.value);
   */
  readonly gridModifier: WritableProp<GridModifier>;
  readonly linkEditAndPlay: WritableProp<boolean>;
  /**
   * LUNA's selection grouping (Control+G): while on (the default), a control moved on a selected
   * track moves the same control on the other selected tracks. LUNA keeps one setting for every
   * window, so writing it on one context changes it on all (fact 247).
   *
   * @example
   * const others = ctx.selectionGrouping.value ? selected.filter((t) => t !== dragged) : [];
   */
  readonly selectionGrouping: WritableProp<boolean>;
  readonly focus: Prop<string>;
  /** The window's saved settings, a JSON string LUNA writes on a delayed save. */
  readonly settings: Prop<string>;
  /**
   * LUNA's waveform zoom for this window: the amplitude multiplier its timeline draws audio
   * with, 1 by default, doubled or halved by Zoom In/Out Waveform and bounded 1/8..256. Pass
   * it with the clip gain to {@link waveformColumns} to draw at LUNA's height. It is read from
   * {@link settings}, which LUNA saves some time after a change rather than at once (fact 94).
   *
   * @example
   * const gain = session.context.waveformZoom.value * 10 ** ((clip.gain.value ?? 0) / 20);
   */
  readonly waveformZoom: Prop<number>;

  /** @internal */
  constructor(
    client: Client,
    path: string,
    readonly sessionUid: string,
  ) {
    super(client, path);
    this.contextType = this.prop<ContextType>('context_type');
    this.selectionStart = this.nullableProp<number>('selection_start');
    this.selectionStop = this.nullableProp<number>('selection_stop');
    this.selectionTracks = this.nullableProp<string[]>('selection_tracks');
    this.selectionPlaylists = this.nullableProp<string[]>('selection_playlists');
    this.selectionNotes = this.nullableProp<SelectedNotes[]>('selection_notes');
    this.lastSelectedTrack = this.writableProp<string | null>('last_selected_track');
    this.collapsedFolders = this.writableProp<string[] | null>('collapsed_folders');
    this.pinnedTracks = this.prop<string[] | null>('pinned_tracks');
    this.hiddenTracks = this.prop<string[] | null>('hidden_tracks');
    this.pixelsPerTick = this.writableProp<number>('pixels_per_tick');
    this.timelineViewStartTick = this.writableProp<number>('timeline_view_start_tick');
    this.gridEnable = this.writableProp<boolean>('grid_enable');
    this.grid = this.writableProp<string>('grid');
    this.gridModifier = this.writableProp<GridModifier>('grid_modifier');
    this.linkEditAndPlay = this.writableProp<boolean>('link_edit_and_play');
    this.selectionGrouping = this.writableProp<boolean>('selection_grouping');
    this.focus = this.prop<string>('focus');
    this.settings = this.prop<string>('settings');
    const settings = this.settings;
    this.waveformZoom = derived([settings], () => waveformZoomFrom(settings.value));
  }

  /** A writable prop that reads LUNA's string `"null"` as `null` (fact 246). */
  private nullableProp<T>(name: string): WritableProp<T | null> {
    const raw = this.writableProp<T | null>(name);
    const view = derived<T | null>([raw], () => ((raw.value as unknown) === 'null' ? null : raw.value));
    return writable(view, (v) => raw.set(v));
  }

  /**
   * Set range, tracks, playlists and/or focus in one go; omitted parts are left alone. `focus`
   * is what LUNA's selection commands act on: `timeline` for clips (fact 117). Selecting tracks
   * does not make one LUNA's focused channel (`session.focusedChannel`), as a click in LUNA
   * does: set {@link lastSelectedTrack} too for that (fact 282).
   *
   * @example
   * await ctx.select({ startTick: 0, stopTick: Luna.WHOLE_NOTE, playlistUids: [lane.id], focus: 'timeline' });
   */
  async select(options: { startTick?: number; stopTick?: number; trackUids?: string[]; playlistUids?: string[]; focus?: string }): Promise<void> {
    const writes: Promise<void>[] = [];
    if (options.focus !== undefined) writes.push(this.client.store.set(this.path, 'focus', options.focus));
    if (options.startTick !== undefined) writes.push(this.selectionStart.set(options.startTick));
    if (options.stopTick !== undefined) writes.push(this.selectionStop.set(options.stopTick));
    if (options.trackUids !== undefined) writes.push(this.selectionTracks.set(options.trackUids));
    if (options.playlistUids !== undefined) writes.push(this.client.store.set(this.path, 'selection_playlists', options.playlistUids));
    await Promise.all(writes);
    // One read behind the writes before resolving: on 3.0 a command posted straight after a
    // selection write (a bounce) still sees the previous selection, and a read-back is enough
    // to order them (fact 87). The reply is not applied, so it cannot undo the optimistic write.
    if (writes.length) await this.wire.get(this.path, { children: false, commands: false, flatvalue: true, propfilter: ['focus', 'selection_start', 'selection_stop', 'selection_tracks', 'selection_playlists'] });
  }

  /**
   * Scroll this window's timeline in LUNA so `tick` is in view, the way LUNA follows a jog
   * wheel (fact 253): when the tick is off screen, or within about 40 pixels of the edge it is
   * moving towards, the view scrolls to put it in the middle; otherwise nothing moves. The zoom
   * and the selection are left alone. LUNA scrolls only as far as the timeline reaches: past the
   * last clip, marker or other content it stops at the end.
   *
   * `direction` says which edge counts as "near": `'forward'` (the default) for a tick the
   * user is moving towards on the right, `'back'` for one on the left. It resolves once LUNA
   * has taken the command; the scroll follows on LUNA's next UI pass. Nothing scrolls while the
   * window shows another page or LUNA is playing with auto-scroll on. With no LUNA UI (a
   * headless or wasm engine) it rejects with `Luna.Unsupported`.
   *
   * @example
   * // Jump to a marker and bring it into view.
   * await session.transport.setPlayStart(marker.location.value!);
   * await session.context.reveal(marker.location.value!);
   */
  async reveal(tick: number, options: { direction?: 'forward' | 'back' } = {}): Promise<void> {
    if (typeof tick !== 'number' || !Number.isFinite(tick) || tick < 0) {
      throw new UAError('out_of_range', `reveal(): tick must be a number of ticks, 0 or more, not ${String(tick)}`, { path: this.path });
    }
    const direction = options.direction ?? 'forward';
    if (direction !== 'forward' && direction !== 'back') {
      throw new UAError('out_of_range', `reveal(): direction must be 'forward' or 'back', not ${String(direction)}`, { path: this.path });
    }
    if (!(await this.client.gui.available())) throw new Unsupported("reveal(): scrolling LUNA's timeline needs LUNA's UI, and this engine has no /gui");
    const contextType = this.path.slice(this.path.lastIndexOf('/') + 1);
    await this.client.gui.execute('scroll_timeline_to', { location: Math.round(tick), next: direction === 'forward', context_type: contextType });
  }

  /** The selected notes, decoded. Empty when nothing is selected. */
  get notes(): readonly SelectedNotes[] {
    return selectedNotes(this.selectionNotes.value);
  }

  /**
   * The six selection properties as LUNA holds them now. A wrapper that has to move the
   * user's selection to do its work takes one of these first and {@link restore}s it after,
   * so the page never disturbs what the user had selected.
   *
   * @example
   * const saved = ctx.snapshot();
   * try { await ctx.selectNotes(playlistUid, rows); await ctx.run('mute_notes'); }
   * finally { await ctx.restore(saved); }
   */
  snapshot(): SelectionSnapshot {
    const read = (p: string): unknown => this.client.store.cell<unknown>(this.path, p).value;
    return Object.freeze({
      focus: read('focus'),
      selection_start: read('selection_start'),
      selection_stop: read('selection_stop'),
      selection_notes: read('selection_notes'),
      selection_playlists: read('selection_playlists'),
      selection_tracks: read('selection_tracks'),
    });
  }

  /** Write a snapshot back. No undo entry; LUNA echoes each property. */
  async restore(snapshot: SelectionSnapshot): Promise<void> {
    const record = snapshot as unknown as Record<string, unknown>;
    if (!SELECTION_PROPS.some((p) => record[p] !== undefined)) {
      throw new UAError('out_of_range', `restore(): expected a snapshot() value (keys ${SELECTION_PROPS.join(', ')})`, { path: this.path });
    }
    for (const p of SELECTION_PROPS) {
      const value = record[p];
      if (value === undefined) continue;
      await this.client.store.set(this.path, p, value);
    }
  }

  /**
   * Select exactly these notes on one playlist, with the range and focus to match. Ticks are
   * absolute, as LUNA stores them: `[pitch, start, stop, rowid]`.
   */
  async selectNotes(playlistUid: string, notes: ReadonlyArray<readonly [number, number, number, number]>): Promise<void> {
    await this.client.store.set(this.path, 'focus', 'notes');
    await this.client.store.set(this.path, 'selection_playlists', [playlistUid]);
    if (notes.length) {
      await this.client.store.set(this.path, 'selection_start', Math.min(...notes.map((n) => n[1])));
      await this.client.store.set(this.path, 'selection_stop', Math.max(...notes.map((n) => n[2])));
    }
    await this.client.store.set(this.path, 'selection_notes', [{ playlist_uid: playlistUid, notes: notes.map((n) => [...n]) }]);
  }

  /** Re-read the six selection properties (they also arrive as events). */
  refreshSelection(): Promise<unknown> {
    return this.client.store.load(this.path, { children: false, commands: false, propfilter: [...SELECTION_PROPS] });
  }

  /** Run one of the context's edit commands (`copy`, `paste`, `duplicate`, `select_all`, ...). */
  /** A context's commands live under its `commands` node. */
  protected override commandPath(command: string): string {
    return `${this.path}/commands/${command}`;
  }

  run(command: string, payload: Record<string, unknown> = {}): Promise<unknown> {
    return this.wire.post(`${this.path}/commands/${command}`, { session_uid: this.sessionUid, ...payload });
  }

  /**
   * Widen the selected range to everything on the selected tracks' playlists (clips, notes,
   * automation), keeping the tracks (fact 150). No undo entry.
   *
   * @example
   * await session.selectTimeline({ tracks: [track] });
   * await session.context.selectAll();
   */
  selectAll(): Promise<unknown> {
    return this.run('select_all');
  }
  copy(): Promise<unknown> {
    return this.run('copy');
  }
  cut(): Promise<unknown> {
    return this.run('cut');
  }
  paste(): Promise<unknown> {
    return this.run('paste');
  }
  duplicate(): Promise<unknown> {
    return this.run('duplicate');
  }
  /** Delete the selected content. */
  clear(): Promise<unknown> {
    return this.run('clear');
  }
  /** Move the selection by `ticks` (negative moves earlier). */
  nudge(ticks: number): Promise<unknown> {
    return this.run('nudge', { ticks });
  }
  separateClips(): Promise<unknown> {
    return this.run('separate_clips');
  }
  consolidate(): Promise<unknown> {
    return this.run('consolidate');
  }
  muteClips(): Promise<unknown> {
    return this.run('mute_clips');
  }

  /**
   * Write an absolute value per control over `[start, stop)`, or over this context's selection
   * when the range is left out (`write_control_values`, fact 227). One undo step for all of
   * them. Resolves on LUNA's reply, which comes after the write; the lanes update by push.
   * An unknown control uid rejects with `device.database_error`.
   *
   * @example
   * await session.context.writeControlValues(
   *   [{ control: vocal.gain, value: -12 }, { control: guitar.gain, value: -9 }],
   *   { start: 0, stop: Luna.WHOLE_NOTE * 2 },
   * );
   */
  async writeControlValues(controls: readonly ControlValue[], range: ControlValueRange = {}): Promise<void> {
    await postControlValues(this.client, this.sessionUid, 'write_control_values', controls, range, this.id);
  }

  /**
   * Add a delta per control over `[start, stop)`, or over this context's selection when the
   * range is left out (`trim_control_values`, fact 227). One undo step for all of them.
   * Resolves on LUNA's reply; the lanes update by push.
   *
   * @example
   * await session.context.trimControlValues([{ control: vocal.gain, value: 3 }], { start: 0, stop: Luna.WHOLE_NOTE });
   */
  async trimControlValues(controls: readonly ControlValue[], range: ControlValueRange = {}): Promise<void> {
    await postControlValues(this.client, this.sessionUid, 'trim_control_values', controls, range, this.id);
  }

  /**
   * Apply one of LUNA's MIDI operations to what this context selects (fact 158): the selected
   * notes with focus `notes`, the MIDI on the selected tracks in the range with `timeline`.
   * One undo entry. Resolves when LUNA answers; the edits arrive as MIDI table changes and
   * the selected notes follow. With nothing to act on LUNA changes nothing and answers
   * success. Rejects with `out_of_range` before sending for a value outside LUNA's range.
   *
   * @example
   * await ctx.selectNotes(playlist.id, rows);
   * await ctx.midiOperation({ type: 'transpose', semitones: -12 });
   * await ctx.midiOperation({ type: 'duration', beats: 1 });
   * await ctx.midiOperation({ type: 'invert', around: 'root', scale: { root: 0, mask: 0b101010110101 } });
   */
  async midiOperation(op: MidiOperation): Promise<void> {
    const midi_operation = midiOperationPayload(op);
    await this.run('midi_operation', { midi_operation });
  }
}

/** `auido_waveform_zoom` (LUNA's spelling) from a context's settings JSON; 1 when absent or unreadable. */
function waveformZoomFrom(settings: string | undefined): number {
  if (typeof settings !== 'string' || !settings) return 1;
  try {
    const zoom = (JSON.parse(settings) as { auido_waveform_zoom?: unknown }).auido_waveform_zoom;
    return typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  } catch {
    return 1;
  }
}
