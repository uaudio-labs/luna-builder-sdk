/**
 * An open session: `/sessions/<uid>`.
 *
 * @example
 * const session = await luna.session();          // focused session, loaded
 * session.name.value;
 * session.tracks.items.forEach((t) => console.log(t.name.value));
 * await session.transport.play();
 * await session.transaction('Mute all', async () => {
 *   for (const t of session.tracks.items) await t.mute.real.set(true);
 * });
 * await session.undo();
 */
import type { Client } from '../client/client';
import { derived, type Prop, type WritableProp } from '../store/prop';
import { Disposed, UAError, Unsupported } from '../wire/errors';
import { splitPath, type Unsubscribe } from '../wire/port';
import { lunaUid } from '../wire/uid';
import { AudioSource, sourceFilePath } from './audio-source';
import { SourceUsage } from './source-usage';
import { SessionPackage } from './workspace';
import { Bus, type FolderMode } from './bus';
import type { Channel } from './channel';
import type { Effect, SetPluginOptions } from './effect';
import { followUndo, undoEntriesRecorded } from './undo';
import { currentUndoRowid, UNDO_ORIGIN_UID, UndoEntry } from './undo-history';
import { Collection } from './collection';
import { RecordTakes } from './record';
import { Context } from './context';
import { Lyrics } from './lyrics';
import { Markers } from './markers';
import { Groups } from './groups';
import { SessionStorage } from './storage';
import { Musical } from './musical';
import { Node } from './node';
import { forgetOnFailure } from './once';
import { requireFadeShape, type Clip } from './clip';
import type { FadeShape } from './compiled-clip';
import { Playlist } from './playlist';
import type { PresetRow } from './presets';
import { plannedOrder } from './order';
import { requireTick, settle } from './settle';
import { Render } from './system';
import { Track, type TrackType } from './track';
import { TICKS_PER_BEAT, secondsToTicks } from './ticks';
import { Transport } from './transport';

/**
 * How soloing a track treats the others (fact 157): `'latching'` adds it to what is soloed,
 * `'exclusive'` unsolos the rest (LUNA does that only inside a touch, fact 78).
 */
export type SoloMode = 'latching' | 'exclusive';

const SYSTEM_TRACK_TYPES = new Set<string>(['click', 'count_in']);

/**
 * Session folders that grow with the session (a playlist holds its clips, a track or bus its
 * plugins and their parameters). `ready()` reads them one member at a time.
 */
const SPLIT_FOLDERS: ReadonlySet<string> = new Set(['playlists', 'tracks', 'buses']);

/** Left out of the session subscription `ready()` makes (fact 262). */
const SESSION_EXCLUDED_NAMES = ['meters'] as const;

/** Reads `ready()` keeps in flight at once. */
const READ_CONCURRENCY = 4;

/**
 * No longer used: {@link Session.record} now widens `loop_stop` past the longest take the pass
 * can make, because LUNA stops capturing at `loop_stop` (fact 271). The gate is on the take's
 * end as well as the punch point, so a fixed one-bar margin cut takes short.
 *
 * @deprecated Kept so code that imports it still builds; it will be removed.
 */
export const RECORD_LOOP_MARGIN_TICKS = TICKS_PER_BEAT * 4;

/**
 * Seconds past the longest take that {@link Session.record} leaves before `loop_stop`, for the
 * stop itself to land (fact 271).
 */
const RECORD_STOP_MARGIN_SECONDS = 10;

/** Properties a clip needs before a take can be drawn. */
const CLIP_PROPS = ['uid', 'name', 'start', 'stop', 'source_start', 'source_stop', 'source_uid', 'clip_type', 'gain', 'bypass', 'render_source_uid', 'render_state', 'midi_source_start'];

export interface RecordOptions {
  /** The audio track to record onto, or its uid. */
  track: Track | string;
  /** A device input to route first, from {@link Client.audioInputs}. Left alone when omitted. */
  inputUid?: string;
  /** Where to punch in. The current play start when omitted. */
  startTick?: number;
  /** How long to hold after the punch. Give this, a `signal`, or both. */
  seconds?: number;
  /** Abort the pass early. */
  signal?: AbortSignal;
  /** Cap on the pass, in seconds, with or without `seconds`. Default 600. */
  maxSeconds?: number;
}

export interface UploadOptions {
  /** The file's bytes: a browser `File`/`Blob`, an `ArrayBuffer` or a `Uint8Array`. */
  bytes: Blob | ArrayBuffer | Uint8Array;
  /** File name to store it under. Taken from a `File` when omitted. */
  name?: string;
  /** Bytes per `transfer` post. Clamped to 1 KiB..4 MiB; default 256 KiB. */
  chunkBytes?: number;
  /** Called after each chunk with the bytes sent so far and the total. */
  onProgress?: (sent: number, total: number) => void;
  /** How long to wait for the workspace to list the finished source. Default 30 000 ms. */
  timeoutMs?: number;
}

export interface ImportPathOptions {
  /** Name to store the source under. Default: the file name from `path`. */
  name?: string;
  /** How long to wait for the workspace to list the new source. Default 30 000 ms. */
  timeoutMs?: number;
  /**
   * What the file is. Default `'audio'`, which resolves to an {@link AudioSource}; `'midi'`
   * and `'video'` resolve to an {@link ImportedFile} (fact 163). LUNA checks the content is
   * what the type says and refuses it with `uasrv.invalid_value` otherwise.
   */
  type?: 'audio' | 'midi' | 'video';
}

/**
 * A MIDI or video file copied into a session's package by {@link Session.importPath}. Only the
 * file is added: no track or clip is made (fact 163). A MIDI file is filed in the package's
 * `midi` folder, a video file, with its extension, in `video`.
 */
export interface ImportedFile {
  /** The file's uid in the package. */
  uid: string;
  type: 'midi' | 'video';
  /** The name it was stored under. */
  name: string;
}

export interface BounceOptions {
  /** Channels to bounce, by uid. Tracks and buses both work. */
  channelUids: string[];
  name?: string;
  /** Render in real time instead of offline (offline reports no time remaining). */
  realTime?: boolean;
  recordPoint?: 'pre_effects' | 'post_effects' | 'post_pan';
  /**
   * One absolute output path per channel, in `channelUids` order. Given these, the render
   * writes files instead of adding sources to the session.
   */
  outputPaths?: string[];
  /** Absolute ticks to render; applied as the timeline selection and restored afterwards. */
  range?: { startTick: number; stopTick: number };
}

/** Options for {@link Session.bounceRange}. */
export interface BounceRangeOptions {
  /** The track or bus to render, or its uid. */
  track: string | { readonly id: string };
  /** Absolute ticks to render, start included. */
  startTick: number;
  /** Absolute ticks, after `startTick`. The source is this range long. */
  stopTick: number;
  /** The new source's name. Default `'Bounce'`. */
  name?: string;
  /** Where in the channel to take the audio. Default `'post_pan'`, as {@link Session.bounce}. */
  recordPoint?: BounceOptions['recordPoint'];
  /** Render in real time instead of offline. */
  realTime?: boolean;
  /** How long to wait for the workspace to list the new source after the render ends. Default 30 s. */
  timeoutMs?: number;
}

export interface ExportOptions {
  /** The render's name. LUNA names the file after the session, not this (fact 252). */
  name?: string;
  realTime?: boolean;
  /**
   * @deprecated LUNA's export renders the whole session whatever the selection (fact 252), so
   * `exportMain()` rejects a range with `Luna.Unsupported`. Use {@link Session.bounceMain}.
   */
  range?: { startTick: number; stopTick: number };
}

/** Options for {@link Session.bounceMain}. */
export interface BounceMainOptions {
  /** Absolute path of the WAV file to write. */
  outputPath: string;
  /** Absolute ticks to render. Without it, the timeline selection (LUNA renders the whole session when there is none). */
  range?: { startTick: number; stopTick: number };
  /** The render's name. Default `'Main'`. */
  name?: string;
  /** Render in real time instead of offline. */
  realTime?: boolean;
}

export interface NewTrackOptions {
  /** Default `'Untitled'`. */
  name?: string;
  /** Default `'audio'`. */
  trackType?: Extract<TrackType, 'audio' | 'instrument' | 'midi_matrix' | 'video'>;
  /** Default `'mono'`. */
  stemFormat?: 'mono' | 'stereo' | (string & {});
  /** How many tracks to make. Default 1. */
  count?: number;
  /** Number the name when a track or bus already has it. */
  makeNameUnique?: boolean;
  /** Place the new tracks in this folder track. */
  folderUid?: string;
  /**
   * The uid for the new track, so an Add On can find the track again in a session it made
   * earlier. A uuid: 32 hex digits, plain or dashed (8-4-4-4-12), in either case. LUNA keeps it
   * lowercase without dashes, and so does the track's `id`, so write the constant in that form
   * to look it up with `session.tracks.byId()` (fact 283).
   *
   * Refused before `new_track` is sent: with `count` above 1 (`out_of_range`), as is a uid that
   * is not a uuid or is the nil uuid; and with `uid_in_use` when a track or bus of the session
   * already has it (the SDK asks LUNA, not only its own lists), when a track made earlier in the
   * same batch {@link Session.transaction} has it, or while another `newTrack` call is making a
   * track with it.
   */
  uid?: string;
}

/**
 * What a clip's length follows when the tempo changes (LUNA's `length_follows`): `'ticks'`
 * keeps its musical length, `'time'` its length in seconds. Left out, the clip follows its
 * track.
 */
export type LengthFollows = 'ticks' | 'time';

/** LUNA's time-stretch algorithm for an audio clip (`alg_type`), passed verbatim. */
export type AlgType = 'polyphonic' | 'monophonic' | 'efficient' | 'soloist' | 'varispeed' | 'razor_blade' | 'ua_stretch' | 'clip_effect';

export interface InsertClipOptions {
  /** The track whose active playlist gets the clip. Give this or `playlistUid`. */
  trackUid?: string;
  /** The playlist (lane) that gets the clip. */
  playlistUid?: string;
  /** The source file. Required, except with `copyOf`, which defaults it to that clip's. */
  sourceUid?: string;
  /** Timeline start, in ticks. */
  startTick: number;
  /** Timeline stop, in ticks; after `startTick`. */
  stopTick: number;
  /**
   * Offset into the source, in nanoseconds. Default 0; with `copyOf`, that clip's.
   */
  sourceStartNs?: number;
  /**
   * End in the source, in nanoseconds, after `sourceStartNs`. Required for an audio or video
   * clip (with `copyOf`, defaults to that clip's): without it LUNA makes a clip that plays but
   * never draws its waveform (fact 264), so the SDK rejects the call with `out_of_range`. The
   * whole file is `sourceStartNs: 0, sourceStopNs: source.length.value`. A MIDI clip ignores it.
   */
  sourceStopNs?: number;
  /** With `copyOf`, defaults to that clip's name. */
  name?: string;
  /** Default `'audio'`. */
  clipType?: 'audio' | 'video' | 'midi';
  /** Layer for overlapping clips; higher plays on top. Default: above every clip it overlaps. */
  layer?: number;
  /** What the clip's length follows on a tempo change. Default: its track's setting. */
  lengthFollows?: LengthFollows;
  /** Time-stretch algorithm for an audio clip. Default: its track's. */
  algType?: AlgType;
  /**
   * Copy this clip (LUNA's `clip_uid`): the new clip takes its gain, fades, warps, MIDI and
   * settings, placed at `startTick`-`stopTick`.
   */
  copyOf?: Clip;
}

export interface NewTrackFromPresetOptions {
  /** The new track's name. Default: the preset's name. A multi-track preset's tracks keep their own. */
  name?: string;
  /** Number the name when a track or bus already has it, as LUNA's browser does. Default true. */
  makeNameUnique?: boolean;
  /** Place the new tracks before this track. Default: after the last one. */
  beforeUid?: string;
  /** Place the new tracks in this folder track. */
  folderUid?: string;
  /** The stem format of the audio track an effect plugin's preset makes. Default mono. */
  stemFormat?: 'mono' | 'stereo' | (string & {});
}

export interface NewBusOptions {
  /** Default `'Bus'`. */
  name?: string;
  /** Default `'stereo'`. */
  stemFormat?: 'mono' | 'stereo' | (string & {});
}

export interface NewFolderOptions {
  /** Default `'Folder'`. */
  name?: string;
  /**
   * Default `'summing'`: the tracks inside play through the folder, as a bus. `'container'`
   * only groups them; they keep routing to the nearest summing folder above, else the master.
   */
  mode?: Exclude<FolderMode, 'none'>;
  /** Default `'stereo'`. */
  stemFormat?: 'mono' | 'stereo' | (string & {});
  /** Place the new folder inside this folder. Default: the session root. */
  folderUid?: string;
}

export interface MoveToFolderOptions {
  /**
   * Place the moved items just after this track or bus, as {@link Session.reorder} does: LUNA
   * then keeps each folder's contents together, so it decides their place among the items
   * already in the destination. Usually a track or bus in the destination, or the folder
   * itself for first in it. Default (or `null`): first in the destination.
   */
  after?: Channel | string | null;
}

export interface ReorderOptions {
  /**
   * Place the items just after this track or bus. Default (or `null`): first. Nothing changes
   * folder, so the place is among the item's siblings: see {@link Session.reorder}.
   */
  after?: Channel | string | null;
}

/** One plugin for {@link Session.insertPlugins}. */
export interface PluginInsert extends Omit<SetPluginOptions, 'wait' | 'timeoutMs'> {
  /** The track or bus to insert on. */
  channel: Channel;
  /** The plugin to load. */
  pluginId: string;
  /** The slot, such as `effect_2`. Default: the channel's first empty effect slot not taken by an earlier entry. */
  slot?: string;
}

/** Options for {@link Session.insertPlugins}. */
export interface InsertPluginsOptions {
  /** The undo entry's name. Default `'Insert plug-ins'`. */
  name?: string;
  /** How long to wait for each plugin after the commit, in ms. Default 10 000. */
  timeoutMs?: number;
}

export interface TransactionOptions {
  /**
   * A live gesture (a drag, a slider, a preview being regenerated) instead of a batch. Each
   * command first undoes the one before it, so only the last command's effect is kept and
   * recorded; write every step relative to where things were when the transaction began,
   * never as a change from the previous step. Pushes arrive per command (fact 115).
   */
  continuous?: boolean;
}

/**
 * Which kind of {@link Session.transaction} is open: `'batch'` holds every command for one
 * undo step and holds pushes until the commit; `'continuous'` keeps only the last command.
 */
export type TransactionMode = 'batch' | 'continuous';

export class Session extends Node {
  readonly uid: string;
  readonly name: WritableProp<string>;
  readonly loaded: Prop<boolean>;
  readonly readOnly: Prop<boolean>;
  readonly sessionPackageUid: Prop<string>;
  readonly sessionPackagePath: Prop<string>;
  readonly canUndo: Prop<boolean>;
  readonly canRedo: Prop<boolean>;
  /**
   * The uid of the current undo entry, the one the next undo would undo: it moves to a new
   * entry when an edit is recorded, and back and forth on every undo or redo. `null` with no
   * entry to undo. A touched control write's entry is recorded about 100 ms after the write
   * resolves (fact 251). Read-only: LUNA refuses a write (fact 281); use {@link undoTo}.
   */
  readonly undoUid: Prop<string | null>;
  /**
   * The undo history, origin first in rowid order: the applied entries and those an undo
   * left to redo, each with its {@link UndoEntry.state} (fact 281). Entries from every client
   * appear. `await session.undoHistory.load()` before the first read.
   *
   * @example
   * await session.undoHistory.load();
   * session.undoHistory.items.map((e) => `${e.state.value === 'current' ? '>' : ' '} ${e.name.value}`);
   */
  get undoHistory(): Collection<UndoEntry> {
    this.undoCollection ??= new Collection<UndoEntry>(this.client, `${this.path}/undo_queues`, (p) => new UndoEntry(this.client, p, this.currentUndoRowid), { levels: 2, commands: false, flatvalue: true });
    return this.undoCollection;
  }
  private undoCollection: Collection<UndoEntry> | undefined;
  private readonly currentUndoRowid: Prop<number>;
  readonly changeCount: Prop<number>;
  /**
   * The session's solo mode, writable (fact 157). LUNA refuses any value but the two
   * {@link SoloMode}s. Not undoable.
   *
   * @example await session.soloMode.set('exclusive');
   */
  readonly soloMode: WritableProp<SoloMode>;
  readonly tempoEstablished: Prop<boolean>;
  readonly commandStatus: Prop<string | null>;
  readonly commandPercentComplete: Prop<number>;

  readonly transport: Transport;
  readonly tracks: Collection<Track>;
  readonly buses: Collection<Bus>;
  /** All playlists (take lanes) in the session; each names its track. */
  readonly playlists: Collection<Playlist>;
  /** Tempo map, time and key signatures, and tick/bar/seconds conversion. */
  readonly musical: Musical;
  readonly markers: Markers;
  /** The session's lyrics, ruler and transcribed (fact 152). */
  readonly lyrics: Lyrics;
  /** Mix, edit, plugin and send groups (facts 215-218). Not loaded by `ready()`: `await session.groups.load()`. */
  readonly groups: Groups;
  /** Data Add Ons keep with this session, by reverse-DNS context (fact 129). */
  readonly storage: SessionStorage;
  /** Edit contexts (`main`, `editor`, `alt_<n>`). */
  readonly contexts: Collection<Context>;
  /** The `main` edit context: selection, zoom and the context edit commands. */
  readonly context: Context;
  /**
   * Takes being recorded right now, on every armed track, before they become clips: each with
   * its growing `stop`, its audio file's waveform, or its MIDI so far (fact 149).
   */
  readonly recordTakes: RecordTakes;
  /**
   * The track the user is working on: the main context's `lastSelectedTrack`, else the first
   * selected track, else the first visible track. `undefined` only when the session has no
   * visible track. Notifies when the answer moves to a different track, not on every
   * selection write. The last fallback follows tracks being added and removed, not a reorder.
   * For an action that must touch only the channel the user picked, use {@link focusedChannel}.
   *
   * @example
   * const draw = () => (label.textContent = session.focusedTrack.value?.name.value ?? 'No track');
   * session.focusedTrack.onChange(draw);
   * draw();
   */
  readonly focusedTrack: Prop<Track>;
  /**
   * LUNA's focused channel, the one its Focus channel strip shows: the main context's
   * `lastSelectedTrack` resolved to a {@link Track} or a {@link Bus}. `undefined` when nothing
   * has been focused or the channel is gone. Unlike {@link focusedTrack} it covers buses and
   * never falls back to another channel, so it suits an action that should touch only the
   * channel the user picked. LUNA keeps the focus when the selection is cleared (fact 248):
   * check `context.selectionTracks` too if the channel must still be selected.
   *
   * @example
   * const muteFocused = async () => {
   *   const channel = session.focusedChannel.value;
   *   if (!channel) return; // nothing focused: do nothing rather than guess
   *   await channel.mute.toggle(); // or channel.mute.real.set(true) for an explicit state
   * };
   * session.focusedChannel.onChange(() => (button.disabled = !session.focusedChannel.value));
   */
  readonly focusedChannel: Prop<Track | Bus>;
  private sourcesCollection: Collection<AudioSource> | undefined;
  private sourcesRelease: Unsubscribe | undefined;

  private watchRelease: Unsubscribe | undefined;
  private readyPromise: Promise<void> | undefined;

  /** @internal */
  constructor(client: Client, uid: string) {
    super(client, `/sessions/${uid}`);
    this.uid = uid;
    this.name = this.writableProp<string>('name');
    this.loaded = this.prop<boolean>('loaded');
    this.readOnly = this.prop<boolean>('read_only');
    this.sessionPackageUid = this.prop<string>('session_package_uid');
    this.sessionPackagePath = this.prop<string>('session_package_path');
    this.canUndo = this.prop<boolean>('can_undo');
    this.canRedo = this.prop<boolean>('can_redo');
    this.undoUid = this.prop<string | null>('undo_uid');
    this.currentUndoRowid = currentUndoRowid(() => this.undoHistory, this.undoUid);
    this.changeCount = this.prop<number>('change_count');
    this.soloMode = this.writableProp<SoloMode>('solo_mode');
    this.tempoEstablished = this.prop<boolean>('tempo_established');
    this.commandStatus = this.prop<string | null>('command_status');
    this.commandPercentComplete = this.prop<number>('command_percent_complete');
    this.transport = new Transport(client, this.path, () => this.musical);
    this.tracks = new Collection<Track>(client, `${this.path}/tracks`, (p) => new Track(client, p, uid), { levels: 2, commands: false, flatvalue: true });
    this.buses = new Collection<Bus>(client, `${this.path}/buses`, (p) => new Bus(client, p, uid), { levels: 2, commands: false, flatvalue: true });
    this.playlists = new Collection<Playlist>(client, `${this.path}/playlists`, (p) => new Playlist(client, p, uid, () => this.transactionMode, () => this.musical), { levels: 2, commands: false, flatvalue: true });
    this.musical = new Musical(client, this.path, uid, (name, fn) => this.transaction(name, fn));
    this.markers = new Markers(client, this.path, uid, () => this.musical.timeline);
    this.lyrics = new Lyrics(client, this.path);
    this.groups = new Groups(client, this.path, uid);
    this.storage = new SessionStorage(client, this.path);
    this.contexts = new Collection<Context>(client, `${this.path}/contexts`, (p) => new Context(client, p, uid), { levels: 2, commands: false, flatvalue: true });
    this.context = new Context(client, `${this.path}/contexts/main`, uid);
    this.recordTakes = new RecordTakes(client, this.path);
    const focusedId = derived([this.context.lastSelectedTrack, this.context.selectionTracks, this.tracks], () => this.focusedTrackId(), { distinct: true });
    this.focusedTrack = derived([focusedId], () => {
      const id = focusedId.value;
      return id === undefined ? undefined : this.tracks.byId(id);
    });
    const channelId = derived([this.context.lastSelectedTrack, this.tracks, this.buses], () => this.focusedChannelId(), { distinct: true });
    this.focusedChannel = derived([channelId], () => {
      const id = channelId.value;
      return id === undefined ? undefined : (this.tracks.byId(id) ?? this.buses.byId(id));
    });
  }

  /** The uid behind {@link focusedChannel}: `lastSelectedTrack` while it names a track or bus. */
  private focusedChannelId(): string | undefined {
    const id = this.context.lastSelectedTrack.value;
    if (typeof id !== 'string') return undefined;
    return this.tracks.byId(id) !== undefined || this.buses.byId(id) !== undefined ? id : undefined;
  }

  /** The uid behind {@link focusedTrack}; a uid that names no track (a bus, a deleted track) is skipped. */
  private focusedTrackId(): string | undefined {
    const isTrack = (id: unknown): id is string => typeof id === 'string' && this.tracks.byId(id) !== undefined;
    const last = this.context.lastSelectedTrack.value;
    if (isTrack(last)) return last;
    const selected = this.context.selectionTracks.value;
    const first = Array.isArray(selected) ? selected.find(isTrack) : undefined;
    return first ?? this.visibleTracks[0]?.id;
  }

  /**
   * Subscribe to the whole session and load its properties, tracks and buses.
   * Idempotent; resolves when the initial state is in the cells.
   */
  ready(): Promise<void> {
    this.readyPromise ??= this.startReady();
    return this.readyPromise;
  }

  private startReady(): Promise<void> {
    // Subscribe to the whole subtree, but read it in pieces: LUNA builds a read's reply on its
    // main thread, so one recursive read of a big session froze LUNA for seconds (about
    // 0.15 ms per clip, HBH-36849). Pieces let LUNA's UI run between them.
    // Without meters: LUNA pushes every meter's level many times a second, and a page that
    // shows none would get them all (HBH-36852). `Meter.onChange` subscribes its own meter.
    const watch = this.client.store.watch(this.path, { recursive: true, excludedNames: SESSION_EXCLUDED_NAMES, load: false });
    this.watchRelease = watch.release;
    // Open plugin editors live in /gui, outside the session subtree (effect.editorOpen, fact 126).
    const ready = this.loadTree()
      .then(() => Promise.all([this.tracks.load(), this.buses.load(), this.playlists.load(), this.musical.ready(), this.markers.load(), this.contexts.load(), this.recordTakes.load(), this.client.gui.watchPluginWindows()]))
      .then(() => undefined);
    // A failed read (a timeout while LUNA is busy loading, say) must not answer every later
    // call: as a failed first load of a watch does, drop the subscription, so the next call
    // subscribes and reads again.
    return forgetOnFailure(ready, (failed) => {
      if (this.readyPromise !== failed) return;
      watch.release();
      if (this.watchRelease === watch.release) this.watchRelease = undefined;
      this.readyPromise = undefined;
    });
  }

  /**
   * Read the whole session subtree as {@link ready} needs it, a piece at a time: the session
   * node with its folder names, then each folder, with the folders that grow with the
   * session ({@link SPLIT_FOLDERS}) read one member at a time. At most
   * {@link READ_CONCURRENCY} reads are in flight, so LUNA's main thread is free between them.
   */
  private async loadTree(): Promise<void> {
    const store = this.client.store;
    const opts = { flatvalue: true, commands: false } as const;
    await store.load(this.path, { ...opts, levels: 1 });
    const folders = store.children(this.path).value ?? [];
    // Each folder's own read comes before its members' reads: a member read sent later is newer,
    // so the folder's bare listing of a member never overwrites what the member read brought.
    const memberReads: string[] = [];
    await inPool(folders, READ_CONCURRENCY, async (folder) => {
      const path = `${this.path}/${folder}`;
      if (!SPLIT_FOLDERS.has(folder)) {
        await store.load(path, { ...opts, recursive: true });
        return;
      }
      await store.load(path, { ...opts, levels: 1 });
      for (const name of store.children(path).value ?? []) memberReads.push(`${path}/${name}`);
    });
    await inPool(memberReads, READ_CONCURRENCY, async (path) => {
      await store.load(path, { ...opts, recursive: true });
      // Removed since its folder was listed: the read brought back an empty node, not a member.
      const { node, name } = splitPath(path);
      if (!(store.children(node).value ?? []).includes(name)) store.forget(path);
    });
  }

  /**
   * Source audio files of this session, under `/workspace/sessions/<package uid>/audio`.
   * `undefined` until the session's package uid is known (after `ready()`).
   */
  get sources(): Collection<AudioSource> | undefined {
    const pkg = this.sessionPackageUid.value;
    if (!pkg) return undefined;
    if (!this.sourcesCollection || !this.sourcesCollection.path.includes(pkg)) {
      this.sourcesCollection?.dispose();
      this.sourcesRelease?.();
      this.sourcesCollection = new Collection<AudioSource>(this.client, `/workspace/sessions/${pkg}/audio`, (p) => new AudioSource(this.client, p), { levels: 2, commands: false, flatvalue: true });
      // The workspace folder is outside the session subtree, so the session's own recursive
      // watch does not cover it and nothing would arrive (fact 34). Subscribe here, so an
      // import, a recorded take or a time-stretch render appears without a reload.
      this.sourcesRelease = this.sourcesCollection.watch().release;
    }
    return this.sourcesCollection;
  }

  /**
   * The session's source files, loaded and ready: waits for `ready()` (which brings the
   * package uid), loads the folder and every member's properties, and keeps following it.
   *
   * @example
   * const sources = await session.loadSources();
   * sources.items.map((s) => s.displayName.value);
   * sources.onAnyChange(() => render(sources.items), { props: ['name', 'length'] });
   */
  async loadSources(): Promise<Collection<AudioSource>> {
    await this.ready();
    const sources = this.sources;
    if (!sources) throw new UAError('unavailable', 'loadSources(): LUNA did not report the session package uid', { path: this.path });
    await sources.load();
    await sources.membersReady();
    // Let the collection announce its first load now, so a listener added next starts quiet.
    await this.client.settled();
    return sources;
  }

  /**
   * A source file's absolute path on disk, from the session's package path (fact 239):
   * `<package>/audio/<uid>.wav`, or `<package>/renders/clips/<uid>.wav` for a rendering.
   * Synchronous, so a `dragstart` handler can use it. `undefined` before `ready()`.
   *
   * @example
   * const path = session.sourcePath(source);
   * if (path) await luna.gui.revealPath(path);
   */
  sourcePath(source: AudioSource | string): string | undefined {
    const pkg = this.sessionPackagePath.value;
    if (!pkg) return undefined;
    const member = typeof source === 'string' ? this.sources?.byId(source) : source;
    const uid = typeof source === 'string' ? source : source.id;
    return sourceFilePath(pkg, uid, member?.isRender ?? false);
  }

  /**
   * The session's own package in the workspace (name, folder, favourite, comments), loaded,
   * without loading every package (`workspace.packages`).
   *
   * @example
   * const pkg = await session.package();
   * pkg.name; pkg.directoryPath.value; await pkg.favorite.set(true);
   */
  async package(): Promise<SessionPackage> {
    await this.ready();
    const uid = this.sessionPackageUid.value;
    if (!uid) throw new UAError('unavailable', 'package(): LUNA did not report the session package uid', { path: this.path });
    if (this.packageNode?.id !== uid) {
      this.packageNode?.dispose();
      this.packageNode = new SessionPackage(this.client, `/workspace/sessions/${uid}`);
    }
    await this.packageNode.load({ children: false, commands: false, flatvalue: true });
    return this.packageNode;
  }

  private packageNode: SessionPackage | undefined;

  /**
   * Which tracks and clips use each source file, live: it follows clips being added, deleted,
   * rendered or pointed at another file, and tracks switching playlists. Loads every
   * playlist's clips first. Call `dispose()` on it when done.
   *
   * @example
   * const usage = await session.sourceUsage();
   * usage.byId(source.id)?.trackUids.map((t) => session.tracks.byId(t)?.name.value);
   * usage.isUsed(source.id);
   * usage.onChange(() => render());
   */
  sourceUsage(): Promise<SourceUsage> {
    return new SourceUsage(this).start();
  }

  /** The active playlist of a track, once playlists are loaded. */
  playlistFor(track: Track): Playlist | undefined {
    const uid = track.playlistUid.value;
    return uid ? this.playlists.byId(uid) : undefined;
  }

  /**
   * Point LUNA's edit selection at tracks on the timeline, as clicking in LUNA's timeline does:
   * the tracks, their active playlists and focus `timeline`, and the range when given (the
   * current one is kept otherwise). Then `context.cut()`, `copy()`, `paste()`, `clear()` and
   * `duplicate()` act on that range of those tracks, and paste lands at the range start
   * (fact 150). No undo entry. Use it before an edit command when the user has not just
   * selected in LUNA's own timeline: LUNA's selection may name other tracks, or the mixer.
   *
   * @example
   * await session.selectTimeline({ tracks: [track], startTick: bar(5), stopTick: bar(9) });
   * await session.context.copy();
   * await session.selectTimeline({ tracks: [other], startTick: bar(17) });
   * await session.context.paste();
   */
  async selectTimeline(options: { tracks: readonly (Track | string)[]; startTick?: number; stopTick?: number }): Promise<void> {
    const ids = options.tracks.map((t) => (typeof t === 'string' ? t : t.id));
    const playlists: string[] = [];
    for (const id of ids) {
      const track = this.tracks.byId(id);
      const lane = track && this.playlistFor(track);
      if (lane) playlists.push(lane.id);
    }
    await this.context.select({
      trackUids: ids,
      playlistUids: playlists,
      focus: 'timeline',
      ...(options.startTick !== undefined ? { startTick: options.startTick } : {}),
      ...(options.stopTick !== undefined ? { stopTick: options.stopTick } : {}),
    });
  }

  /** The master bus, once buses are loaded. */
  get master(): Bus | undefined {
    return this.buses.items.find((b) => b.isMaster);
  }

  /**
   * LUNA's click (metronome) track, once tracks are loaded: the system track with
   * `trackType` `'click'`. `undefined` before then. Its outputs are the click's main and
   * cue sends.
   *
   * @example
   * await session.tracks.load();
   * const click = session.clickTrack;
   * label.textContent = click ? `${click.name.value}: ${click.outputs.items.length} outputs` : 'No click track';
   */
  get clickTrack(): Track | undefined {
    return this.tracks.items.find((t) => t.trackType.value === 'click');
  }

  /**
   * LUNA's count-in track, once tracks are loaded: the system track with `trackType`
   * `'count_in'`. `undefined` before then.
   *
   * @example
   * await session.tracks.load();
   * label.textContent = session.countInTrack?.name.value ?? '';
   */
  get countInTrack(): Track | undefined {
    return this.tracks.items.find((t) => t.trackType.value === 'count_in');
  }

  /**
   * Every track and bus in LUNA's order (fact 137): one `order` runs 1..N across both, each
   * folder followed at once by everything inside it. This includes LUNA's system tracks
   * (click, count-in) and buses (master, cues); filter on `trackType` and `busType` for what
   * a page shows. {@link tracksInOrder} is the same order with the buses left out.
   *
   * @example
   * // LUNA's track list as an indented outline.
   * const depth = (ch) => (ch?.folderUid.value ? 1 + depth(session.buses.byId(ch.folderUid.value)) : 0);
   * for (const ch of session.channelsInOrder) console.log('  '.repeat(depth(ch)) + ch.name.value);
   */
  get channelsInOrder(): Array<Track | Bus> {
    return [...this.tracks.items, ...this.buses.items].sort((a, b) => (a.order.value ?? 0) - (b.order.value ?? 0));
  }

  /** Tracks sorted by their `order` key; buses and folders, which share it, are left out (fact 137). */
  get tracksInOrder(): Track[] {
    return [...this.tracks.items].sort((a, b) => (a.order.value ?? 0) - (b.order.value ?? 0));
  }

  /**
   * Tracks a user sees: `tracksInOrder` without LUNA's system `click` and `count_in` tracks
   * (fact 28).
   */
  get visibleTracks(): Track[] {
    return this.tracksInOrder.filter((t) => !SYSTEM_TRACK_TYPES.has(t.trackType.value ?? ''));
  }

  // ---------------------------------------------------------------------------------------
  // Commands
  // ---------------------------------------------------------------------------------------

  /**
   * Create tracks in one undo step, and resolve to them once they are listed in
   * {@link tracks} with their properties loaded: one {@link Track}, or `count` of them. LUNA
   * answers the new uids (fact 135), so nothing has to be found by name.
   *
   * Inside a batch {@link transaction} LUNA holds the new tracks back until the commit (facts
   * 74, 135), so this resolves at once to tracks whose `id` is set and whose props read
   * `undefined` until then. They are the objects `session.tracks` lists after the commit.
   *
   * With `uid` the track gets that uid (fact 283). {@link NewTrackOptions.uid} lists the uids
   * the SDK refuses before sending: LUNA would make a second channel under a bus's uid, and a
   * refusal inside a batch would undo the whole batch. If LUNA still makes the track under
   * another uid, this rejects `invalid_response`, and that track stays in the session.
   *
   * @throws {UAError} `out_of_range` or `uid_in_use` for a `uid` refused as
   *   {@link NewTrackOptions.uid} says; `invalid_response` when LUNA makes the track under
   *   another uid; `device.database_error` from LUNA when another client made a track with the
   *   uid first.
   * @example
   * const [bass] = await session.newTrack({ name: 'Bass', stemFormat: 'mono' });
   * bass.name.value; // 'Bass'
   *
   * @example
   * // A track and its clip as one undo entry.
   * await session.transaction('Add loop', async () => {
   *   const [track] = await session.newTrack({ name: 'Loop', stemFormat: 'stereo' });
   *   await session.insertClip({ trackUid: track.id, sourceUid, startTick: 0, stopTick: Luna.WHOLE_NOTE, sourceStopNs: 2e9 });
   * });
   *
   * @example
   * // One track the Add On finds again whenever it opens the session.
   * const BACKING_UID = '6f1c2a9e0b7d4e3f8a5c1d2e3f4a5b6c';
   * await session.ready(); // byId() reads the loaded track list
   * const backing = session.tracks.byId(BACKING_UID) ?? (await session.newTrack({ name: 'Backing', stemFormat: 'stereo', uid: BACKING_UID }))[0];
   */
  async newTrack(options: NewTrackOptions = {}): Promise<Track[]> {
    // Before ready(): on a closed session it would subscribe to the whole session again.
    this.assertLive();
    const where = { path: `${this.path}/new_track` };
    // Read the options once, before anything is awaited: the caller may change the object meanwhile.
    const { name, trackType, stemFormat, count, makeNameUnique, folderUid, uid } = options;
    const payload: Record<string, unknown> = { uid: this.uid, name: name ?? 'Untitled', track_type: trackType ?? 'audio', stem_format: stemFormat ?? 'mono' };
    if (count !== undefined) payload['count'] = count;
    if (makeNameUnique !== undefined) payload['make_name_unique'] = makeNameUnique;
    if (folderUid !== undefined) payload['folder_uid'] = folderUid;
    const wanted = uid === undefined ? undefined : lunaUid(uid);
    if (wanted !== undefined) {
      if (!wanted) throw new UAError('out_of_range', `newTrack(): uid ${JSON.stringify(uid)} is not a uuid (32 hex digits, not all zero)`, where);
      if ((count ?? 1) > 1) throw new UAError('out_of_range', `newTrack(): a uid names one track, not count ${count}`, where);
      payload['track_uid'] = wanted;
      // The in-use check reads the listed tracks and buses, so they must be loaded.
      await this.ready();
      // The lists can be behind LUNA (right after a batch commit whose pushes have not landed,
      // or after a reconnect), so ask LUNA too, without changing what the SDK lists.
      const [isTrack, isBus] = await Promise.all([this.hasNode(`tracks/${wanted}`), this.hasNode(`buses/${wanted}`)]);
      if (isTrack || isBus || this.tracks.byId(wanted) || this.buses.byId(wanted) || this.batchTrackUids.has(wanted) || this.trackUidsInFlight.has(wanted)) throw new UAError('uid_in_use', `newTrack(): a track or bus of the session already has uid ${wanted}`, where);
      // Taken in the same turn as the check, so a call made meanwhile with the uid is refused.
      this.trackUidsInFlight.add(wanted);
    }
    try {
      const uids = replyUids(await this.post('new_track', payload));
      if (uids.length === 0) throw new UAError('invalid_response', 'new_track answered without a track uid', where);
      // LUNA makes a track under its own uid when it cannot use the one asked for (fact 283).
      if (wanted && uids[0] !== wanted) throw new UAError('invalid_response', `new_track made track ${String(uids[0])}, not uid ${wanted}; that track stays in the session`, where);
      return await this.resolveTracks(uids);
    } finally {
      if (wanted) this.trackUidsInFlight.delete(wanted);
    }
  }

  /**
   * Uids of the tracks made in the open batch transaction (by `newTrack`, from a preset or from
   * inputs), which LUNA lists only at the commit.
   */
  private readonly batchTrackUids = new Set<string>();

  /**
   * Uids of `newTrack` calls between their in-use check and their end, when the track is
   * listed (or, in a batch, in {@link batchTrackUids}) or the call failed.
   */
  private readonly trackUidsInFlight = new Set<string>();

  /**
   * True when LUNA has a node at `<session>/<relative>` now, read past the store. A missing one
   * answers `{}` (fact 10), or `uasrv.invalid_object` on wasm engines from before November 2026;
   * a track or bus answers its properties. No `propfilter`: a filter naming a property the node
   * lacks would make a node that is there answer `{}` too.
   */
  private async hasNode(relative: string): Promise<boolean> {
    const reply = await this.wire.get(`${this.path}/${relative}`, { children: false, commands: false, flatvalue: true }).catch((err: unknown) => {
      if (err instanceof UAError && err.code === 'uasrv.invalid_object') return {};
      throw err;
    });
    return typeof reply === 'object' && reply !== null && Object.keys(reply).length > 0;
  }

  /** The tracks `new_track` made: listed and loaded, or handles inside a batch. */
  private async resolveTracks(uids: readonly string[]): Promise<Track[]> {
    if (this.transactionMode === 'batch') {
      for (const uid of uids) this.batchTrackUids.add(uid);
      return uids.map((uid) => this.tracks.member(uid));
    }
    await settle(() => uids.every((uid) => this.tracks.byId(uid) !== undefined || this.buses.byId(uid) !== undefined), 'new tracks', {
      path: `${this.path}/tracks`,
      refresh: () => Promise.all([this.tracks.reload(), this.buses.reload()]).then(() => undefined),
      flush: () => this.client.store.scheduler.flush(),
    });
    // Listed is not loaded: wait for the new members' properties and their change notices.
    await this.tracks.membersReady();
    await this.client.settled();
    return uids.map((uid) => this.tracks.byId(uid)).filter((t): t is Track => t !== undefined);
  }

  /**
   * Create an aux bus (`new_track` with `track_type: "bus"`, fact 83) in one undo step, and
   * resolve to the {@link Bus} once it is listed in {@link buses} with its properties loaded.
   *
   * @example
   * const reverb = await session.newBus({ name: 'Reverb' });
   * await track.outputs.byId('send_0').assign(reverb);
   */
  async newBus(options: NewBusOptions = {}): Promise<Bus> {
    return this.createBus({ uid: this.uid, name: options.name ?? 'Bus', track_type: 'bus', stem_format: options.stemFormat ?? 'stereo' }, 'new bus');
  }

  /** Post `new_track` for a bus and resolve to it, listed and loaded. */
  private async createBus(payload: Record<string, unknown>, what: string): Promise<Bus> {
    const reply = (await this.post('new_track', payload)) as { uid?: string } | null;
    const uid = reply?.uid;
    if (typeof uid !== 'string' || !uid) throw new UAError('invalid_response', 'new_track answered without a bus uid', { path: `${this.path}/new_track` });
    await settle(() => this.buses.byId(uid) !== undefined, what, {
      path: `${this.path}/buses`,
      refresh: () => this.buses.reload(),
      flush: () => this.client.store.scheduler.flush(),
    });
    // An `added` push lists the bus before its properties arrive (fact 7); the collection
    // fetches them, and until then name, busType and stemFormat read undefined.
    await this.buses.membersReady();
    return this.buses.byId(uid)!;
  }

  /**
   * Create a folder track in one undo step, and resolve to it once it is listed in
   * {@link buses} with its properties loaded (fact 136). A folder is an aux bus whose
   * {@link Bus.folderMode} is not `'none'`, so it is a {@link Bus} with `isFolder` true. It goes
   * last in the session, or first inside `folderUid` (fact 137). Put
   * tracks in it with `newTrack({ folderUid })` or {@link moveToFolder}; list them with
   * {@link folderContents}.
   *
   * @throws {UAError} `device.database_error` when `folderUid` is not a folder.
   * @example
   * const drums = await session.newFolder({ name: 'Drums' });
   * const [kick, snare] = await session.newTrack({ name: 'Drum', count: 2, makeNameUnique: true, folderUid: drums.id });
   *
   * @example
   * // A folder that only groups, inside another folder.
   * const perc = await session.newFolder({ name: 'Perc', mode: 'container', folderUid: drums.id });
   */
  async newFolder(options: NewFolderOptions = {}): Promise<Bus> {
    const mode = options.mode ?? 'summing';
    if (mode !== 'summing' && mode !== 'container') throw new UAError('out_of_range', `newFolder(): unknown mode ${String(mode)}`, { path: `${this.path}/new_track` });
    const payload: Record<string, unknown> = { uid: this.uid, name: options.name ?? 'Folder', track_type: 'bus', stem_format: options.stemFormat ?? 'stereo', folder_mode: mode };
    if (options.folderUid !== undefined) payload['folder_uid'] = options.folderUid;
    const bus = await this.createBus(payload, 'new folder');
    // `folder_mode` is set after the bus row is made (fact 136), and its push can reach the
    // new member before the member's own read does, so wait for both.
    await settle(() => bus.name.value !== undefined && bus.folderMode.value === mode && (options.folderUid === undefined || bus.folderUid.value === options.folderUid), 'new folder', {
      path: bus.path,
      refresh: () => this.client.store.load(bus.path, { children: false, commands: false, flatvalue: true }),
      flush: () => this.client.store.scheduler.flush(),
    });
    return bus;
  }

  /**
   * The folder tracks, in no particular order: the buses whose folder mode is not `'none'`.
   * Use {@link folderContents} for the hierarchy.
   *
   * @example
   * for (const folder of session.folders) console.log(folder.name.value, folder.folderMode.value);
   */
  get folders(): Bus[] {
    return this.buses.items.filter((b) => b.isFolder);
  }

  /**
   * The tracks and buses directly inside `folder`, or at the session root for `null`, sorted
   * by their `order`. Their own `folderUid` names the folder. At the root this includes
   * LUNA's system tracks and buses (click, count-in, master, cues).
   *
   * @example
   * const walk = (folder, depth = 0) => {
   *   for (const ch of session.folderContents(folder)) {
   *     console.log('  '.repeat(depth) + ch.name.value);
   *     if (ch instanceof Luna.Bus && ch.isFolder) walk(ch, depth + 1);
   *   }
   * };
   * walk(null);
   */
  folderContents(folder: Bus | string | null): Array<Track | Bus> {
    const id = folder === null ? null : typeof folder === 'string' ? folder : folder.id;
    const inside = (c: Track | Bus) => (c.folderUid.value ?? null) === id;
    return [...this.tracks.items.filter(inside), ...this.buses.items.filter(inside)].sort((a, b) => (a.order.value ?? 0) - (b.order.value ?? 0));
  }

  /**
   * Move tracks and buses (folders too, with everything inside them) into `folder`, or to
   * the session root with `null`, in one undo step (LUNA's `move_to_folder`, fact 136), and
   * resolve once each one's {@link Channel.folderUid} shows it. They go first in the folder, or
   * after `options.after` (fact 137); {@link reorder} moves them within it. LUNA reroutes the main output
   * of everything moved to the nearest summing folder it is now in, else the master.
   *
   * @throws {UAError} `uasrv.invalid_value` when `folder` is not a folder, or would end up
   * inside itself.
   * @example
   * const vocals = await session.newFolder({ name: 'Vocals' });
   * await session.moveToFolder([lead, harmony], vocals);
   * await session.moveToFolder([harmony], null); // back to the root
   */
  async moveToFolder(items: ReadonlyArray<Channel | string>, folder: Bus | string | null, options: MoveToFolderOptions = {}): Promise<void> {
    const ids = items.map((i) => (typeof i === 'string' ? i : i.id));
    if (ids.length === 0) return;
    const folderUid = folder === null ? null : typeof folder === 'string' ? folder : folder.id;
    const anchor = options.after === undefined || options.after === null ? null : typeof options.after === 'string' ? options.after : options.after.id;
    const payload: Record<string, unknown> = { session_uid: this.uid, after_uids: ids };
    if (folderUid) payload['folder_uid'] = folderUid;
    if (anchor !== null) payload['before_uid'] = anchor;
    // LUNA re-parents only the items with no moved folder above them; the rest ride along
    // inside their folder (fact 136). Plan the order it will write from that (fact 137).
    const parentOf = new Map(this.channelsInOrder.map((c) => [c.id, c.folderUid.value ?? null] as const));
    const topLevel = ids.filter((id) => {
      for (let f = parentOf.get(id) ?? null; f; f = parentOf.get(f) ?? null) if (ids.includes(f)) return false;
      return true;
    });
    const known = topLevel.every((id) => parentOf.has(id)) && (anchor === null || parentOf.has(anchor));
    const rows = this.channelsInOrder.map((c) => ({ id: c.id, folderUid: topLevel.includes(c.id) ? folderUid : (c.folderUid.value ?? null) }));
    const expected = plannedOrder(rows, topLevel, anchor).join();
    await this.post('tracks/move_to_folder', payload);
    // A batch transaction holds the change back until its commit.
    if (this.transactionMode === 'batch') return;
    const channels = () => topLevel.map((id) => this.tracks.byId(id) ?? this.buses.byId(id));
    const placed = () => channels().every((c) => c === undefined || (c.folderUid.value ?? null) === folderUid);
    // An item this session does not list yet can only be checked by its folder.
    await settle(() => placed() && (!known || this.channelsInOrder.map((c) => c.id).join() === expected), 'move to folder', {
      path: `${this.path}/tracks`,
      refresh: () => Promise.all([this.tracks.reload(), this.buses.reload()]).then(() => undefined),
      flush: () => this.client.store.scheduler.flush(),
    });
  }

  /**
   * Move tracks and buses to just after `after`, or first, in one undo step (LUNA's
   * `change_order`, fact 137), and resolve once {@link channelsInOrder} shows the new order.
   * The items keep their order among themselves as given, and a folder moves with everything
   * inside it.
   *
   * Nothing changes folder: LUNA keeps each folder's contents together right after it, so an
   * anchor inside another folder only decides where the item lands among its own siblings.
   * Use {@link moveToFolder} to change folder. LUNA answers the same whether or not anything
   * moved, so an id this session does not list rejects here rather than doing nothing.
   *
   * @throws {UAError} `out_of_range` for a track or bus (or anchor) the session does not list.
   * @example
   * // Put the bass just after the drums, then the vocal first.
   * await session.reorder([bass], { after: drums });
   * await session.reorder([vocal]);
   */
  async reorder(items: ReadonlyArray<Channel | string>, options: ReorderOptions = {}): Promise<void> {
    const ids = items.map((i) => (typeof i === 'string' ? i : i.id));
    if (ids.length === 0) return;
    const anchor = options.after === undefined || options.after === null ? null : typeof options.after === 'string' ? options.after : options.after.id;
    const listed = (id: string) => this.tracks.byId(id) !== undefined || this.buses.byId(id) !== undefined;
    for (const id of anchor === null ? ids : [...ids, anchor]) {
      if (!listed(id)) throw new UAError('out_of_range', `reorder(): no track or bus ${id} in this session`, { path: `${this.path}/tracks/change_order` });
    }
    const current = () => this.channelsInOrder.map((c) => ({ id: c.id, folderUid: c.folderUid.value ?? null }));
    const expected = plannedOrder(current(), ids, anchor).join();
    const payload: Record<string, unknown> = { session_uid: this.uid, after_uids: ids };
    if (anchor !== null) payload['before_uid'] = anchor; // LUNA's name for the item to follow
    await this.post('tracks/change_order', payload);
    if (this.transactionMode === 'batch') return;
    await settle(() => current().map((r) => r.id).join() === expected, 'reorder', {
      path: `${this.path}/tracks`,
      refresh: () => Promise.all([this.tracks.reload(), this.buses.reload()]).then(() => undefined),
      flush: () => this.client.store.scheduler.flush(),
    });
  }

  /**
   * Make a track from a preset in one undo step (fact 132), as LUNA's New Track From Preset
   * does, and resolve to the new tracks once they are listed in {@link tracks} with their
   * properties loaded. The preset is a row from {@link Presets.trackSelection} or
   * `luna.presets.query({ deviceTypeId: 'track', includeInstrumentPresets: true })`:
   *
   * - a track preset makes its tracks with its plugins and settings: one named `name`, or
   *   for a multi-track preset several, keeping the names saved in it; a master bus preset
   *   loads onto the master bus and makes none, so `[]`;
   * - an instrument plugin's preset makes a stereo instrument track with the plugin on it,
   *   on that preset; an effect plugin's preset an audio track with the plugin.
   *
   * LUNA selects the new tracks. Rejects with `device.database_error` for an unknown preset.
   *
   * @example
   * const sel = luna.presets.trackSelection({ category: 'Instrument' });
   * await sel.ready();
   * const [track] = await session.newTrackFromPreset(sel.presets.items[0]);
   * track.name.value; // the preset's name
   */
  async newTrackFromPreset(preset: Pick<PresetRow, 'uid' | 'name'>, options: NewTrackFromPresetOptions = {}): Promise<Track[]> {
    const payload: Record<string, unknown> = { uid: this.uid, name: options.name ?? preset.name, preset_uid: preset.uid, count: 1, make_name_unique: options.makeNameUnique ?? true };
    if (options.beforeUid !== undefined) payload['before_uid'] = options.beforeUid;
    if (options.folderUid !== undefined) payload['folder_uid'] = options.folderUid;
    if (options.stemFormat !== undefined) payload['stem_format'] = options.stemFormat;
    // One track answers `{ uid }`, several an array of them, none (a master bus preset) nothing.
    const uids = replyUids(await this.post('new_track', payload));
    if (uids.length === 0) return [];
    return this.resolveTracks(uids);
  }

  /**
   * Undo the last `count` steps, and resolve once LUNA has pushed what the undo restored, so
   * the model reads the restored values. LUNA answers `undo` before it pushes them, and records
   * a one-shot control write's own undo entry about 100 ms after the write resolves (fact 251):
   * an undo straight after such a write from this client first waits for that entry, so it
   * undoes the write and not the step before it. Each wait is capped at 2 s.
   *
   * @example
   * await track.gain.real.set(-6);
   * await session.undo();
   * track.gain.real.value; // 0 again
   */
  undo(count = 1): Promise<unknown> {
    return this.undoOrRedo('undo', count);
  }

  /**
   * Redo the last `count` undone steps, resolving once LUNA has pushed what changed, as
   * {@link undo} does.
   *
   * @example
   * await session.undo();
   * await session.redo();
   */
  redo(count = 1): Promise<unknown> {
    return this.undoOrRedo('redo', count);
  }

  /**
   * Undo or redo until `uid` is the current entry, in one `undo` or `redo` command, as clicking
   * a line of LUNA's undo history does (fact 281). Loads {@link undoHistory} if needed. Resolves
   * once {@link undoUid} is `uid` and LUNA has pushed what changed; nothing is sent when it
   * already is. Rejects with `not_found` for a uid not in the history, and with `undo_stopped`
   * (naming the entry LUNA stopped on) when LUNA ends elsewhere.
   *
   * @example
   * await session.undoHistory.load();
   * const steps = session.undoHistory.items;
   * await session.undoTo(steps[steps.length - 3]!.id);   // two steps back, in one command
   */
  async undoTo(uid: string): Promise<void> {
    await this.ready();
    const history = this.undoHistory;
    await history.load();
    await history.membersReady();
    await undoEntriesRecorded(this.client, this.uid);
    const where = { path: `${this.path}/undo_queues` };
    const target = history.byId(uid);
    if (!target || target.rowid.value === undefined) throw new UAError('not_found', `undoTo(): no undo entry ${uid} in this session`, where);
    if (this.undoUid.value === undefined) throw new UAError('unavailable', "undoTo(): LUNA has not reported the session's undo_uid", { path: this.path });
    const at = (u: string | null | undefined) => history.byId(u ?? UNDO_ORIGIN_UID);
    const current = at(this.undoUid.value)?.rowid.value;
    if (current === undefined) throw new UAError('not_found', `undoTo(): the current undo entry ${String(this.undoUid.value)} is not in the history`, where);
    const goal = target.rowid.value;
    if (goal === current) return;
    const lo = Math.min(goal, current);
    const hi = Math.max(goal, current);
    const steps = history.items.filter((e) => (e.rowid.value ?? -1) > lo && (e.rowid.value ?? -1) <= hi).length;
    // LUNA answers `{ uid }` of the entry it ended on (fact 281): judge by that, not by how far
    // the `undo_uid` pushes have got, which arrive one per step.
    const reply = (await this.undoOrRedo(goal < current ? 'undo' : 'redo', steps)) as { uid?: string } | null | undefined;
    const landed = reply?.uid;
    if (landed !== uid && !(landed === undefined && (this.undoUid.value ?? UNDO_ORIGIN_UID) === uid)) {
      const name = landed === undefined ? undefined : at(landed)?.name.value;
      throw new UAError('undo_stopped', `undoTo(): LUNA stopped on ${name ? `"${name}" (${landed})` : String(landed ?? this.undoUid.value)}, not ${uid}`, { path: this.path });
    }
    await settle(() => (this.undoUid.value ?? UNDO_ORIGIN_UID) === uid, 'undoTo()', { path: this.path, disposed: () => this.disposed });
  }

  private async undoOrRedo(command: 'undo' | 'redo', count: number): Promise<unknown> {
    await undoEntriesRecorded(this.client, this.uid);
    // Nothing to follow when the session's undo state is not followed, or inside a transaction.
    const follow = this.undoUid.value !== undefined && !this.transactionMode;
    const pushes = follow ? followUndo(this.client.store, this.path) : undefined;
    try {
      const reply = await this.post(command, { session_uid: this.uid, count });
      // LUNA answers `{ uid }` when it undid something and `null` when there was nothing (fact 251).
      if (pushes && reply !== null && reply !== undefined) {
        await pushes.settled();
        await this.client.settled();
      }
      return reply;
    } finally {
      pushes?.stop();
    }
  }

  /** Save (commit) the session. */
  save(options: { label?: string; comments?: string } = {}): Promise<unknown> {
    const payload: Record<string, unknown> = { session_uid: this.uid };
    if (options.label !== undefined) payload['label'] = options.label;
    if (options.comments !== undefined) payload['comments'] = options.comments;
    return this.post('save_session', payload);
  }

  /**
   * Run `fn` as one undoable step. Aborts (discarding pending changes) if `fn` throws.
   * Called while a transaction is already open, `fn` runs inside that one: wrappers that batch
   * their own steps (`Output.retarget`) then join the caller's undo entry instead of nesting.
   *
   * A batch (the default) holds LUNA's pushes until the commit, so the model shows the edits
   * only once this resolves. With `continuous`, every command replaces the one before it
   * (see {@link TransactionOptions.continuous}).
   *
   * @example
   * await session.transaction('Rename all', async () => {
   *   for (const t of session.tracks.items) await t.name.set(`${t.name.value} (mix)`);
   * });
   *
   * @example
   * // Rewrite a clip's notes as one undo step: delete the old ones, write the new ones.
   * await session.transaction('Humanize', async () => {
   *   const old = clip.midi.notes.items;
   *   await clip.midi.deleteNotes(old);
   *   await clip.addNotes(old.map((n) => ({ pitch: n.pitch, tick: Math.max(0, n.startTick + Math.round((Math.random() - 0.5) * 40)), lengthTicks: n.stopTick! - n.startTick, velocity: n.velocity })));
   * });
   * await clip.midi.refresh();
   */
  async transaction<T>(name: string, fn: () => Promise<T>, options: TransactionOptions = {}): Promise<T> {
    if (this.transactionMode) return fn();
    const continuous = options.continuous ?? false;
    // Without sends_undo_notifications, the undo that replaces each continuous step is silent:
    // rows it deletes stay in LUNA's served tables, for every client (fact 115).
    const payload: Record<string, unknown> = { session_uid: this.uid, name, is_continuous: continuous };
    if (continuous) payload['sends_undo_notifications'] = true;
    await this.post('begin_transaction', payload);
    const open = this.client.openTransactions;
    open.set(this.uid, continuous ? 'continuous' : 'batch');
    // LUNA keeps a transaction open after the client that began it goes away (fact 249), and
    // the session's other edits then fail. A page that unloads mid-transaction aborts it.
    const page = globalThis as { addEventListener?: (type: string, l: () => void) => void; removeEventListener?: (type: string, l: () => void) => void };
    const onPageHide = () => {
      if (open.get(this.uid) === undefined) return;
      open.delete(this.uid);
      this.post('abort_transaction', { session_uid: this.uid }).catch(() => undefined);
    };
    page.addEventListener?.('pagehide', onPageHide);
    this.batchTrackUids.clear();
    try {
      const result = await fn();
      open.delete(this.uid);
      await this.post('commit_transaction', { session_uid: this.uid });
      return result;
    } catch (err) {
      open.delete(this.uid);
      this.discardBatchTracks();
      await this.post('abort_transaction', { session_uid: this.uid }).catch(() => undefined);
      throw err;
    } finally {
      this.batchTrackUids.clear();
      page.removeEventListener?.('pagehide', onPageHide);
    }
  }

  /**
   * Dispose the handles `newTrack` and the other creators gave out in the batch being aborted,
   * which LUNA will never list: a track made again under one of their uids is a new object.
   */
  private discardBatchTracks(): void {
    for (const uid of this.batchTrackUids) this.tracks.discard(uid);
    this.batchTrackUids.clear();
  }

  /**
   * Abort the session's open transaction, to recover from one a client left open: LUNA keeps
   * a transaction open after the page that began it reloads or disconnects (fact 249), and
   * edits such as `set_inserts` then answer `uasrv.invalid_object`. Resolves `true` when one
   * was open and is now aborted, `false` when none was. LUNA aborts the session's newest
   * transaction whichever client began it, so this can end another client's batch: use it to
   * recover, not to end your own {@link transaction} (throw from its function instead).
   *
   * @example
   * try {
   *   await slot.setPlugin('com.uaudio.uadx.1176');
   * } catch (err) {
   *   if (err.code === 'uasrv.invalid_object' && (await session.abortTransaction())) await slot.setPlugin('com.uaudio.uadx.1176');
   *   else throw err;
   * }
   */
  async abortTransaction(): Promise<boolean> {
    this.client.openTransactions.delete(this.uid);
    this.discardBatchTracks();
    try {
      await this.post('abort_transaction', { session_uid: this.uid });
      return true;
    } catch (err) {
      if (err instanceof UAError && err.code === 'uasrv.invalid_object') return false;
      throw err;
    }
  }

  /**
   * Load plugins on several tracks or buses as one undo step, and resolve to their slots once
   * every one has loaded. The inserts go out inside a batch transaction, and the wait comes
   * after the commit, since LUNA holds the slots' pushes until then (fact 74). Each entry
   * takes its channel's first empty effect slot that an earlier entry has not taken, or the
   * slot it names. Nothing is sent when a channel has no free slot (`unavailable`) or two
   * entries name the same slot (`invalid_slot`). A plugin that fails to load rejects with its
   * `plugin_error` as the code (for example `mixer.missing_plug-in`) after the commit; the
   * others stay loaded. Inside a transaction of your own, the inserts join it and this
   * resolves without waiting: wait after your commit with {@link Effect.waitForPlugin}.
   *
   * @example
   * const slots = await session.insertPlugins(
   *   session.tracks.items.map((track) => ({ channel: track, pluginId: 'uaudio_neve_1073' })),
   *   { name: 'Neve on every track' },
   * );
   * await Promise.all(slots.map((s) => s.controls.load()));
   * slots[0].params.map((p) => p.name.value);
   */
  async insertPlugins(inserts: readonly PluginInsert[], options: InsertPluginsOptions = {}): Promise<Effect[]> {
    const taken = new Set<Effect>();
    const plan: { slot: Effect; insert: PluginInsert }[] = [];
    for (const insert of inserts) {
      await insert.channel.effects.load();
      const { channel } = insert;
      const slot = insert.slot ? channel.effects.byId(insert.slot) : channel.effectSlots.find((e) => e.isEmpty && !taken.has(e));
      const where = channel.name.value ?? channel.id;
      if (!slot) throw new UAError('unavailable', `insertPlugins(): ${where} has ${insert.slot ? `no slot ${insert.slot}` : 'no empty effect slot'}`, { path: channel.path });
      if (taken.has(slot)) throw new UAError('invalid_slot', `insertPlugins(): two entries load into ${where} ${slot.id}`, { path: slot.path });
      taken.add(slot);
      plan.push({ slot, insert });
    }
    const joined = this.transactionMode !== undefined;
    await this.transaction(options.name ?? 'Insert plug-ins', async () => {
      for (const { slot, insert } of plan) {
        const { channel: _channel, pluginId, slot: _slot, ...preset } = insert;
        await slot.setPlugin(pluginId, { ...preset, wait: false });
      }
    });
    const slots = plan.map((p) => p.slot);
    if (joined) return slots;
    await Promise.all(plan.map(({ slot, insert }) => slot.waitForPlugin(options.timeoutMs, insert.pluginId)));
    const failed = plan.find(({ slot }) => slot.pluginError.value);
    if (failed) {
      const error = failed.slot.pluginError.value!;
      throw new UAError(error, `insertPlugins(): ${failed.insert.pluginId} did not load into ${failed.slot.id}: ${error}`, { path: failed.slot.path });
    }
    return slots;
  }

  /** True while a {@link transaction} is open, of either kind. */
  get batching(): boolean {
    return this.transactionMode !== undefined;
  }

  /** The kind of {@link transaction} open now, or `undefined` outside one. */
  get transactionMode(): TransactionMode | undefined {
    return this.client.openTransactions.get(this.uid);
  }

  /**
   * Insert a clip onto a track's active playlist, or onto a given playlist, in one undo step,
   * and resolve to the new {@link Clip} once its playlist lists it with its properties
   * loaded. LUNA answers the clip's uid. Timeline position is in ticks; source offsets are
   * nanoseconds (fact 16).
   *
   * `sourceUid` is required for every clip type, MIDI included: LUNA answers
   * `uasrv.invalid_property` without one (fact 112). An audio or video clip also needs the part
   * of its source it plays: `sourceStopNs` (and `sourceStartNs` when not 0), nanoseconds into
   * the file, `source.length.value` for all of it. LUNA would store a missing span as 0..0, a
   * clip that plays but never draws its waveform, so the SDK rejects the call with
   * `out_of_range` before sending it (fact 264). To start a MIDI clip of your own, write
   * its notes with {@link Playlist.createNotes}, which makes the clip. With `copyOf` the new
   * clip is a copy of another (its gain, fades, warps and MIDI), and the source, its offsets
   * and the name default to that clip's (fact 135).
   *
   * Inside a batch {@link transaction} this resolves at once to the clip with its `id` set
   * and its props `undefined` until the commit, as {@link newTrack} does.
   * For a track made in that same batch, give `playlistUid` or make the track before the batch:
   * otherwise the SDK asks LUNA for the clip's playlist with `get_clip_info`, which can hang
   * LUNA 3.1.2 and earlier until it is force quit (fact 258).
   *
   * @example
   * const clip = await session.insertClip({ trackUid: track.id, sourceUid: source.id, startTick: 0, stopTick: Luna.WHOLE_NOTE, sourceStopNs: source.length.value! });
   * clip.start.value; // 0
   *
   * @example
   * // Repeat a slice four bars later, in front of what is there.
   * const again = await session.insertClip({ playlistUid: lane.id, copyOf: slice, startTick: slice.start.value! + 4 * Luna.WHOLE_NOTE, stopTick: slice.stop.value! + 4 * Luna.WHOLE_NOTE });
   */
  async insertClip(options: InsertClipOptions): Promise<Clip> {
    const copy = options.copyOf;
    const sourceUid = options.sourceUid ?? copy?.sourceUid.value;
    const payload: Record<string, unknown> = { session_uid: this.uid, source_uid: sourceUid ?? '', start: options.startTick, stop: options.stopTick };
    if (options.trackUid !== undefined) payload['track_uid'] = options.trackUid;
    if (options.playlistUid !== undefined) payload['playlist_uid'] = options.playlistUid;
    // LUNA's copy overwrites these with what the call sends, 0 or '' when left out (fact 135).
    let sourceStart = options.sourceStartNs ?? copy?.sourceStart.value;
    const sourceStop = options.sourceStopNs ?? copy?.sourceStop.value;
    const name = options.name ?? copy?.name.value;
    // LUNA stores a missing span as 0..0: the clip plays, but its waveform never draws
    // (fact 264). An audio or video clip must say which part of its source it shows. With no
    // source at all LUNA's own refusal (fact 112) says more, so that goes through.
    const kind = copy ? copy.clipType.value : (options.clipType ?? 'audio');
    if (kind !== 'midi' && sourceUid) {
      sourceStart ??= 0;
      const where = { path: `${this.path}/insert_clip` };
      const fix = 'give sourceStopNs (and sourceStartNs if not 0), in nanoseconds: the whole file is sourceStartNs: 0, sourceStopNs: source.length.value';
      if (sourceStop === undefined) throw new UAError('out_of_range', `insertClip(): no source span; ${fix}`, where);
      if (!Number.isFinite(sourceStart) || sourceStart < 0) throw new UAError('out_of_range', `insertClip(): sourceStartNs must be 0 or more; ${fix}`, where);
      if (!Number.isFinite(sourceStop) || sourceStop <= sourceStart) throw new UAError('out_of_range', `insertClip(): sourceStopNs must be after sourceStartNs; ${fix}`, where);
    }
    if (sourceStart !== undefined) payload['source_start'] = sourceStart;
    if (sourceStop !== undefined) payload['source_stop'] = sourceStop;
    if (name !== undefined) payload['name'] = name;
    if (options.clipType !== undefined) payload['clip_type'] = { audio: 0, video: 1, midi: 2 }[options.clipType];
    if (options.layer !== undefined) payload['layer'] = options.layer;
    if (options.lengthFollows !== undefined) payload['length_follows'] = options.lengthFollows;
    if (options.algType !== undefined) payload['alg_type'] = options.algType;
    if (copy) payload['clip_uid'] = copy.id;
    const [uid] = replyUids(await this.post('insert_clip', payload));
    if (!uid) throw new UAError('invalid_response', 'insert_clip answered without a clip uid', { path: `${this.path}/insert_clip` });

    // The playlist: given, the track's active one, or (a track made in this same batch) LUNA's
    // record of the clip, which reads the session database the batch writes to (fact 135). On
    // LUNA 3.1.2 and earlier that call can hang LUNA inside a batch (fact 258).
    let playlistUid = options.playlistUid ?? (options.trackUid !== undefined ? this.tracks.byId(options.trackUid)?.playlistUid.value : undefined);
    if (!playlistUid) {
      const info = (await this.post('get_clip_info', { session_uid: this.uid, clip_uid: uid })) as { playlist_uid?: unknown } | null;
      if (typeof info?.playlist_uid === 'string' && info.playlist_uid) playlistUid = info.playlist_uid;
    }
    if (!playlistUid) throw new UAError('invalid_response', `insert_clip made ${uid}, but its playlist is not known`, { path: `${this.path}/insert_clip` });
    const clips = this.playlists.member(playlistUid).clips;
    if (this.transactionMode === 'batch') return clips.member(uid);
    await clips.load();
    await settle(() => clips.byId(uid) !== undefined, 'insert clip', {
      path: `${this.path}/playlists/${playlistUid}/clips`,
      refresh: () => clips.reload(),
      flush: () => this.client.store.scheduler.flush(),
    });
    await clips.membersReady();
    await this.client.settled();
    return clips.byId(uid)!;
  }

  /** Create a new playlist version on the given tracks, empty or duplicating the current one. */
  newPlaylists(trackUids: string[], options: { duplicate?: boolean } = {}): Promise<unknown> {
    return this.post('new_playlists', { session_uid: this.uid, track_uid: trackUids, context_type: 'main', duplicate: options.duplicate ?? false });
  }

  /**
   * Make a playlist version active on a track, by its version number. LUNA makes the version
   * when the track has none with that number (named `V<version>`), and applies the change to
   * the tracks edit-grouped with it (fact 290). To make one of a track's existing takes
   * active by its uid, without making one, use {@link setActivePlaylist}.
   */
  setPlaylist(trackUid: string, version: number): Promise<unknown> {
    return this.post('set_playlists', { session_uid: this.uid, track_uid: [trackUid], version, context_type: 'main' });
  }

  /**
   * Make one of a track's existing takes active, by the take's playlist uid, in one undo step.
   * No take is made, and no other track changes, edit-grouped or not. Resolves once
   * `track.playlistUid` shows it. A take that is already active resolves without a new undo
   * entry. Inside a batch {@link transaction} it resolves once LUNA has the command, and
   * `track.playlistUid` follows at the commit.
   *
   * The SDK checks that the take is one of this track's, because LUNA does not: given another
   * track's take that the other track is not playing, LUNA moves that take onto this track
   * (fact 290). It checks the session's list of takes, then asks LUNA whose take it is right
   * before it posts, so a take another client moved away is refused even before that move
   * reaches this client. The check and the switch are still two steps: a move that lands
   * between them is undone by the switch, and only LUNA could prevent that. A take or track
   * made earlier in the same batch is not listed until the commit, so it is refused too: make
   * it before the batch.
   *
   * @throws {UAError} `uasrv.invalid_property` when the session lists no such track, when the
   * playlist is not one of this track's takes (unknown, another track's, or not listed yet),
   * when its stem format differs from the track's, or when the track is frozen. The active
   * take stays as it was.
   * @throws {Disposed} when `track` is a handle the engine removed, also once a track has been
   * made again under its uid: look the track up again with `session.tracks.byId()`.
   *
   * @example
   * // List a track's takes, oldest first, and play the first one.
   * await session.playlists.load();
   * await session.playlists.membersReady();
   * const takes = session.playlists.items
   *   .filter((p) => p.trackUid.value === track.id)
   *   .sort((a, b) => (a.version.value ?? 0) - (b.version.value ?? 0));
   * await session.setActivePlaylist(track, takes[0]!);
   * track.playlistUid.value === takes[0]!.id; // true
   */
  async setActivePlaylist(track: Track | string, playlist: Playlist | string): Promise<void> {
    this.assertLive();
    const trackUid = typeof track === 'string' ? track : track.id;
    const playlistUid = typeof playlist === 'string' ? playlist : playlist.id;
    const where = { path: `${this.path}/set_playlists` };
    // A disposed handle's props no longer follow LUNA, so neither the already-playing check nor
    // the settle could trust it: a track deleted and made again under its uid is a new handle.
    if (typeof track !== 'string' && track.disposed) throw new Disposed('Track', track.path);
    await Promise.all([this.tracks.load(), this.playlists.load()]);
    await this.playlists.membersReady();
    const handle = this.tracks.byId(trackUid);
    if (!handle || (typeof track !== 'string' && track !== handle)) {
      throw new UAError('uasrv.invalid_property', `setActivePlaylist(): this session lists no track ${trackUid} (one made in an open batch is listed only at its commit)`, where);
    }
    const take = this.playlists.byId(playlistUid);
    if (take?.trackUid.value !== trackUid) {
      const why = take ? `it is a take of track ${take.trackUid.value ?? '(none)'}` : 'this session lists no such take (one made in an open batch is listed only at its commit)';
      throw new UAError('uasrv.invalid_property', `setActivePlaylist(): ${playlistUid} is not a take of track ${trackUid}: ${why}`, where);
    }
    const trackPath = handle.path;
    // The track's playlist_uid alone, read past the store into it by its own path (fact 21). A
    // `propfilter` read of the track would replace the recursive read the store replays for it
    // after a reconnect, which would then leave the track's controls unread.
    const reread = () => this.client.store.load(`${trackPath}/playlist_uid`);
    const batch = this.transactionMode === 'batch';
    // Already playing: LUNA would record an undo entry that changes nothing (fact 290). Re-read
    // first, since the store may not yet hold the take a newPlaylists just made active. In a
    // batch LUNA's value can be the one before the batch, so the command always goes out.
    if (!batch) {
      await reread();
      if (handle.playlistUid.value === playlistUid) return;
    }
    // Last before the post, whose the take is now, read past the store: another client may have
    // moved it to its own track, and its push may not be in yet. A missing take answers `{}`
    // (fact 10), or `uasrv.invalid_object` on older wasm engines. Only LUNA can make this check
    // and the switch one step (fact 290).
    const owner = await this.wire.get(`${this.path}/playlists/${playlistUid}/track_uid`, { children: false, commands: false, flatvalue: true }).catch((err: unknown) => {
      if (err instanceof UAError && err.code === 'uasrv.invalid_object') return undefined;
      throw err;
    });
    if (owner !== trackUid) {
      const why = typeof owner === 'string' ? `it is now a take of track ${owner}` : 'LUNA lists no such take now';
      throw new UAError('uasrv.invalid_property', `setActivePlaylist(): ${playlistUid} is not a take of track ${trackUid}: ${why}`, where);
    }
    // One track as a string, with no version and no context_type: edit groups are left out
    // and no take is made (fact 290).
    await this.post('set_playlists', { session_uid: this.uid, track_uid: trackUid, playlist_uid: playlistUid });
    if (batch) return;
    await settle(() => handle.playlistUid.value === playlistUid, 'set active playlist', {
      path: trackPath,
      disposed: () => handle.disposed,
      refresh: reread,
      flush: () => this.client.store.scheduler.flush(),
    });
  }

  /** Add a marker at `tick`. Resolves to the reply (`{ rowid }` on current engines). */
  /**
   * Add a marker at `tick` and resolve once it is in {@link markers}. `set_marker` answers
   * `null` whether or not it did anything (fact 71), so the list is the proof.
   *
   * @example
   * await session.addMarker(Luna.WHOLE_NOTE * 8, 'Chorus');
   */
  async addMarker(tick: number, name: string, options: { color?: number; comments?: string } = {}): Promise<unknown> {
    const payload: Record<string, unknown> = { session_uid: this.uid, location: requireTick(tick, 'marker tick'), name };
    if (options.color !== undefined) payload['color'] = options.color;
    if (options.comments !== undefined) payload['comments'] = options.comments;
    const before = new Set(this.markers.items.map((m) => m.id));
    const reply = await this.post('set_marker', payload);
    await settle(() => this.markers.items.some((m) => !before.has(m.id) && m.location.value === tick && m.name.value === name), 'add marker', {
      path: `${this.path}/markers`,
      refresh: () => this.markers.reload(),
      flush: () => this.client.store.scheduler.flush(),
    });
    return reply;
  }

  /**
   * Move or copy the clips in a tick range (or the context selection when omitted) so they
   * start at `toTick`.
   *
   * `playlists` moves them to other tracks: each entry takes the clips of `from` (a playlist
   * or its uid) to `to`. It replaces `trackUids`, which LUNA then ignores (fact 174).
   * `moveAutomation` carries the tracks' automation in the range along; left out, LUNA follows
   * the context's own "automation follows edit" setting.
   *
   * @example
   * // Move bar 1 of the vocal to the double track, at the same time.
   * await session.moveClips(0, {
   *   startTick: 0,
   *   stopTick: Luna.WHOLE_NOTE,
   *   playlists: [{ from: session.playlistFor(vocal)!, to: session.playlistFor(double)! }],
   * });
   */
  moveClips(
    toTick: number,
    options: {
      startTick?: number;
      stopTick?: number;
      trackUids?: string[];
      copy?: boolean;
      contextType?: string;
      playlists?: ReadonlyArray<{ from: Playlist | string; to: Playlist | string }>;
      moveAutomation?: boolean;
    } = {},
  ): Promise<unknown> {
    const payload: Record<string, unknown> = { session_uid: this.uid, context_type: options.contextType ?? 'main', location: toTick };
    if (options.startTick !== undefined) payload['start'] = options.startTick;
    if (options.stopTick !== undefined) payload['stop'] = options.stopTick;
    if (options.trackUids !== undefined) payload['track_uid'] = options.trackUids;
    if (options.copy !== undefined) payload['copy'] = options.copy;
    if (options.moveAutomation !== undefined) payload['move_automation'] = options.moveAutomation;
    if (options.playlists !== undefined && options.playlists.length > 0) {
      const uidOf = (p: Playlist | string) => (typeof p === 'string' ? p : p.id);
      payload['playlists'] = options.playlists.map((e) => ({ source_playlist: uidOf(e.from), destination_playlist: uidOf(e.to) }));
    }
    return this.post('move_clips', payload);
  }

  /**
   * Delete playlist versions in one undo step (`delete_playlists`), and resolve once they
   * have left {@link playlists} (fact 170). A version a track is using can be deleted when
   * the track has another: the track switches to the version before it (after it, for the
   * first). LUNA also applies it to the tracks edit-grouped with them. Deleting nothing
   * deletable (a track's only version) rejects with `uasrv.invalid_value`.
   *
   * @example
   * const old = session.playlists.items.filter((p) => p.trackUid.value === track.id && p.id !== track.playlistUid.value);
   * await session.deletePlaylists(old);
   */
  async deletePlaylists(playlists: ReadonlyArray<Playlist | string>): Promise<void> {
    const uids = playlists.map((p) => (typeof p === 'string' ? p : p.id));
    if (!uids.length) throw new UAError('out_of_range', 'deletePlaylists(): give at least one playlist');
    await this.playlists.load();
    await this.post('delete_playlists', { session_uid: this.uid, context_type: 'main', playlist_uid: uids });
    await this.settlePlaylistsGone(uids, 'delete playlists');
  }

  /**
   * Delete every playlist version the given tracks are not using, keeping the one each plays
   * (`delete_playlists` with `delete_unused`, which lists the versions to keep, fact 170).
   * Resolves once they have left {@link playlists}.
   *
   * @example
   * await session.deleteUnusedPlaylists([vocal, double]);
   */
  async deleteUnusedPlaylists(tracks: ReadonlyArray<Track | string>): Promise<void> {
    await this.playlists.load();
    await this.playlists.membersReady();
    const ids = tracks.map((t) => (typeof t === 'string' ? t : t.id));
    const keep = ids.map((id) => this.tracks.byId(id)?.playlistUid.value).filter((u): u is string => typeof u === 'string' && u !== '');
    if (keep.length !== ids.length) throw new UAError('out_of_range', 'deleteUnusedPlaylists(): give tracks of this session');
    const doomed = this.playlists.items.filter((p) => ids.includes(p.trackUid.value ?? '') && !keep.includes(p.id)).map((p) => p.id);
    if (!doomed.length) return;
    await this.post('delete_playlists', { session_uid: this.uid, context_type: 'main', playlist_uid: keep, delete_unused: true });
    await this.settlePlaylistsGone(doomed, 'delete unused playlists');
  }

  private async settlePlaylistsGone(uids: readonly string[], what: string): Promise<void> {
    await settle(() => uids.every((u) => this.playlists.byId(u) === undefined), what, {
      path: `${this.path}/playlists`,
      refresh: () => this.playlists.reload(),
      flush: () => this.client.store.scheduler.flush(),
    });
  }

  /**
   * Make one audio track per device input, each recording from its input, in one undo step,
   * as LUNA's "create tracks from inputs" does (`new_tracks_from_inputs`, fact 172), and
   * resolve to the new tracks once listed and loaded. Each is named after its input (made
   * unique) and takes the input's stem format unless `stemFormat` says otherwise.
   * `recordEnable` arms them; `autoGain` starts Auto Gain on those that support it.
   *
   * Inputs LUNA does not make tracks for (talkback, monitor, loopback) are skipped. Because
   * LUNA never answers a request with an unknown input or with none left, the SDK refuses
   * those first: `unknown_input` for an input not in `luna.audioInputs()`, `no_inputs` when
   * nothing is left.
   *
   * @example
   * const inputs = await luna.audioInputs();
   * const tracks = await session.newTracksFromInputs({ inputUids: inputs.slice(0, 2).map((i) => i.uid), recordEnable: true });
   */
  async newTracksFromInputs(options: { inputUids: readonly string[]; recordEnable?: boolean; autoGain?: boolean; stemFormat?: 'mono' | 'stereo' }): Promise<Track[]> {
    const known = await this.client.audioInputs();
    for (const uid of options.inputUids) {
      if (!known.some((i) => i.uid === uid)) throw new UAError('unknown_input', `newTracksFromInputs(): no input ${uid}`, { path: `${this.path}/new_tracks_from_inputs` });
    }
    if (!options.inputUids.some((uid) => autoCreatesTrack(known.find((i) => i.uid === uid)!.name))) {
      throw new UAError('no_inputs', 'newTracksFromInputs(): LUNA makes no track for these inputs', { path: `${this.path}/new_tracks_from_inputs` });
    }
    const payload: Record<string, unknown> = { session_uid: this.uid, input_uids: [...options.inputUids] };
    if (options.recordEnable !== undefined) payload['record_enable'] = options.recordEnable;
    if (options.autoGain !== undefined) payload['auto_gain'] = options.autoGain;
    if (options.stemFormat !== undefined) payload['stem_format'] = options.stemFormat;
    const reply = (await this.post('new_tracks_from_inputs', payload)) as { new_tracks?: unknown } | null;
    const uids = Array.isArray(reply?.new_tracks) ? reply.new_tracks.filter((u): u is string => typeof u === 'string') : [];
    return uids.length ? this.resolveTracks(uids) : [];
  }

  /**
   * Set the shape and/or curvature of fades, given as `seg.fadeIn.value` / `seg.fadeOut.value`
   * from {@link Playlist.compiledClips} (pass both halves of a crossfade). LUNA's
   * `change_fade_curvature`, one undo step; it also reaches the matching fades of tracks in the
   * same edit group. `curvature` is -1 to 1, 0 being the shape's own curve; `reset` puts back
   * `log` with curvature 0 (fact 117).
   *
   * @example
   * const seg = lane.compiledClips.ofClip(clip.id)[0];
   * await session.setFadeCurve([seg.fadeIn.value], { shape: 'equal_power', curvature: 0.3 });
   */
  async setFadeCurve(fades: ReadonlyArray<{ readonly uid: string } | undefined>, options: { shape?: FadeShape; curvature?: number; reset?: boolean }): Promise<void> {
    const uids = fades.map((f) => f?.uid).filter((u): u is string => typeof u === 'string' && u.length > 0);
    if (!uids.length) throw new UAError('out_of_range', 'setFadeCurve(): give at least one fade');
    const shape = requireFadeShape(options.shape, 'setFadeCurve()');
    const payload: Record<string, unknown> = { session_uid: this.uid, fades: uids };
    if (options.reset) payload['default'] = true;
    if (shape) payload['fade_shape'] = shape;
    if (options.curvature !== undefined) {
      if (!Number.isFinite(options.curvature) || options.curvature < -1 || options.curvature > 1) throw new UAError('out_of_range', 'setFadeCurve(): curvature must be between -1 and 1');
      // LUNA moves every fade by (curvature - initial[0]) from its own initial value; equal
      // initial values make that an absolute setting for all of them.
      payload['fade_curvature'] = options.curvature;
      payload['initial_curvature_values'] = uids.map(() => 0);
    }
    if (!options.reset && !shape && options.curvature === undefined) throw new UAError('out_of_range', 'setFadeCurve(): give shape, curvature or reset');
    await this.wire.post(`${this.path}/contexts/main/commands/change_fade_curvature`, payload);
  }

  /**
   * Delete tracks by uid in one undo step, and resolve once they have left {@link tracks}.
   *
   * @example
   * await session.deleteTracks([scratch.id]);
   */
  async deleteTracks(trackUids: string[]): Promise<unknown> {
    const reply = await this.post('delete_tracks', { session_uid: this.uid, track_uid: trackUids });
    await settle(() => trackUids.every((id) => this.tracks.byId(id) === undefined && this.buses.byId(id) === undefined), 'delete tracks', {
      path: `${this.path}/tracks`,
      refresh: () => Promise.all([this.tracks.reload(), this.buses.reload()]),
      flush: () => this.client.store.scheduler.flush(),
    });
    return reply;
  }

  /**
   * Upload a file the engine cannot read from disk - a browser `File`, or any bytes - into
   * this session's package as a new audio source, and resolve to it once the workspace
   * lists it (fact 42).
   *
   * This is the **File route**, and the one that works everywhere: in LUNA and in a browser,
   * with no `/gui`. Get the `File` from `<input type="file">` or an HTML
   * `drop` event; the page can decode and audition the same `File` too. When the page only
   * needs the file in the session and has an engine-readable path (from
   * `luna.gui.chooseFiles()` or `Luna.onPathDrop()`), {@link importPath} is the faster path
   * route: nothing is copied through the page.
   *
   * The bytes go up base64-encoded in `chunkBytes` pieces through the engine's
   * `begin`/`transfer`/`end` phases, with `onProgress` after each chunk. A failed transfer
   * is cancelled, so a half-written file is not left behind. No clip is made: pass the
   * returned source's `id` to {@link insertClip} for that. LUNA files identical bytes only
   * once: uploading a file already in the session resolves to that source (fact 42). Use
   * {@link importFile} instead
   * when LUNA can already read the path itself.
   *
   * In LUNA 3.1.0.4589 and earlier `<input type="file">` opens nothing (fact 104), so offer an
   * HTML drop zone as well: `zone.ondrop = (e) => { e.preventDefault(); load(e.dataTransfer.files[0]); }`
   * with `zone.ondragover = (e) => e.preventDefault()`.
   *
   * @example
   * const source = await session.uploadFile({
   *   bytes: fileInput.files[0],
   *   onProgress: (sent, total) => (bar.value = sent / total),
   * });
   * await session.insertClip({ trackUid: track.id, sourceUid: source.id, startTick: 0, stopTick: 4 * Luna.TICKS_PER_BEAT, sourceStopNs: source.length.value! });
   */
  async uploadFile(options: UploadOptions): Promise<AudioSource> {
    await this.ready();
    const sources = this.sources;
    if (!sources) throw new UAError('unavailable', 'uploadFile(): the session package uid is not known yet', { path: this.path });
    const pkg = this.sessionPackageUid.value;
    const name = options.name ?? fileName(options.bytes);
    if (!name) throw new UAError('out_of_range', 'uploadFile(): give a name, or bytes that carry one', { path: this.path });
    const data = await toBytes(options.bytes);
    if (!data.length) throw new UAError('out_of_range', 'uploadFile(): the file is empty', { path: this.path });
    const chunk = Math.max(1024, Math.min(options.chunkBytes ?? 256 * 1024, 4 * 1024 * 1024));
    const body = { session_package_uid: pkg, type: 'audio' };
    const importId = Math.floor(Math.random() * 0x7fffffff);
    const post = (payload: Record<string, unknown>): Promise<unknown> => this.wire.post('/workspace/import_file', { ...body, import_id: importId, ...payload });

    const begun = (await post({ phase: 'begin', name })) as { uid?: string } | null;
    const uid = begun?.uid;
    if (typeof uid !== 'string') throw new UAError('invalid_response', 'uploadFile(): import_file begin answered without a uid', { path: '/workspace/import_file' });
    let ended: { uid?: unknown } | null;
    try {
      for (let offset = 0; offset < data.length; offset += chunk) {
        await post({ phase: 'transfer', uid, file_data: base64(data.subarray(offset, offset + chunk)) });
        options.onProgress?.(Math.min(data.length, offset + chunk), data.length);
      }
      ended = (await post({ phase: 'end', uid, name })) as { uid?: unknown } | null;
    } catch (err) {
      await post({ phase: 'cancel', uid, name }).catch(() => undefined);
      throw err;
    }
    // Bytes already in the session are not filed again: `end` names the existing source.
    const filed = typeof ended?.uid === 'string' && ended.uid ? ended.uid : uid;
    return this.listedSource(filed, options.timeoutMs ?? 30_000);
  }

  /** Wait for `uid` to appear in the workspace audio folder, re-reading it while waiting. */
  private async listedSource(uid: string, timeoutMs: number): Promise<AudioSource> {
    const sources = this.sources;
    if (!sources) throw new UAError('unavailable', 'the session package uid went away during an import', { path: this.path });
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = sources.byId(uid);
      if (found) return found;
      if (Date.now() > deadline) throw new UAError('no_effect', `the workspace did not list source ${uid} within ${timeoutMs} ms`, { path: sources.path });
      // Collection.load() is once-only, so re-read the folder itself and resync the members.
      await this.client.store.load(sources.path, { levels: 2, commands: false, flatvalue: true });
      if (sources.refresh().some((s) => s.id === uid)) continue;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  /**
   * Copy a file the engine can read from disk into this session's package as a new audio
   * source, and resolve to it once the workspace lists it (fact 42, `local_copy`). No clip
   * is made: pass the source's `id` to {@link insertClip}.
   *
   * This is the **path route**, an optimization: the engine reads `path` itself, so the bytes
   * never pass through the page. Take the path from `luna.gui.chooseFiles()` or
   * `Luna.onPathDrop()`. It needs no `/gui`, but the engine must see the file: a native
   * engine on the same machine. A path the engine cannot open rejects
   * with LUNA's `device.database_error`. For a browser `File`, use {@link uploadFile}.
   *
   * With `type: 'midi'` or `'video'` the file is copied into the package's `midi` or
   * `video` folder instead, and the call resolves to an {@link ImportedFile} as soon as LUNA
   * answers (fact 163). Nothing plays it yet: LUNA's own import (`importFile`) also makes the
   * track and clip.
   *
   * @example
   * const [path] = await luna.gui.chooseFiles({ filters: ['*.wav'] });
   * if (path) {
   *   const source = await session.importPath(path);
   *   await session.insertClip({ trackUid: track.id, sourceUid: source.id, startTick: 0, stopTick: 4 * Luna.TICKS_PER_BEAT, sourceStopNs: source.length.value! });
   * }
   * const midi = await session.importPath('/Users/me/groove.mid', { type: 'midi' });   // { uid, type: 'midi', name }
   */
  importPath(path: string, options?: ImportPathOptions & { type?: 'audio' }): Promise<AudioSource>;
  importPath(path: string, options: ImportPathOptions & { type: 'midi' | 'video' }): Promise<ImportedFile>;
  async importPath(path: string, options: ImportPathOptions = {}): Promise<AudioSource | ImportedFile> {
    const type = options.type ?? 'audio';
    if (type !== 'audio' && type !== 'midi' && type !== 'video') throw new UAError('out_of_range', `importPath(): type must be 'audio', 'midi' or 'video'`, { path: this.path });
    await this.ready();
    const sources = this.sources;
    if (!sources) throw new UAError('unavailable', 'importPath(): the session package uid is not known yet', { path: this.path });
    const name = options.name ?? path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
    if (!name) throw new UAError('out_of_range', `importPath(): no file name in ${JSON.stringify(path)}`, { path: this.path });
    const reply = (await this.wire.post('/workspace/import_file', {
      session_package_uid: this.sessionPackageUid.value,
      type,
      import_id: Math.floor(Math.random() * 0x7fffffff),
      phase: 'local_copy',
      path,
      name,
    })) as { uid?: unknown } | null;
    const uid = reply?.uid;
    if (typeof uid !== 'string') throw new UAError('invalid_response', 'importPath(): import_file local_copy answered without a uid', { path: '/workspace/import_file' });
    if (type !== 'audio') return { uid, type, name };
    return this.listedSource(uid, options.timeoutMs ?? 30_000);
  }

  /**
   * LUNA's own import: the File > Import action. Imports an audio, MIDI or video file at
   * the selection start, onto `trackUid` or a new track, making a clip as LUNA does.
   *
   * A **path route** command run by LUNA's UI, so it needs `/gui`: without it (a headless
   * engine) it rejects with `Luna.Unsupported` (fact 103). To add a source without a
   * clip, or without `/gui`, use {@link importPath}; for a browser `File`, {@link uploadFile}.
   *
   * @example
   * const [path] = await luna.gui.chooseFiles({ filters: ['*.wav', '*.mid'] });
   * if (path) await session.importFile(path, track.id);
   */
  async importFile(path: string, trackUid?: string): Promise<unknown> {
    if (!(await this.client.gui.available())) throw new Unsupported('importFile(): LUNA imports through its UI, and this engine has no /gui. Use session.importPath(), or session.uploadFile() for a File.');
    const payload: Record<string, unknown> = { path };
    if (trackUid !== undefined) payload['track_uid'] = trackUid;
    return this.post('import_files', payload);
  }

  /**
   * Bounce channels through LUNA's render engine (fact 44). Resolves once the render is
   * running, so the caller can watch `render.progress` and `await render.done()`.
   *
   * Without `outputPaths` the finished audio is added to the session as sources, one per
   * channel, under the returned `fileUids`; with them it is written to those paths instead.
   *
   * @example
   * const { render } = await session.bounce({ channelUids: [vocal.id], range: { startTick: 0, stopTick: 8 * Luna.TICKS_PER_BEAT } });
   * await render.done();
   */
  async bounce(options: BounceOptions): Promise<{ render: Render; fileUids: string[] }> {
    if (!options.channelUids.length) throw new UAError('out_of_range', 'bounce(): give at least one channel', { path: this.path });
    if (options.outputPaths && options.outputPaths.length !== options.channelUids.length) {
      throw new UAError('out_of_range', `bounce(): ${options.outputPaths.length} outputPaths for ${options.channelUids.length} channels`, { path: this.path });
    }
    const tracks: Record<string, string> = {};
    const buses: Record<string, string> = {};
    const files: Record<string, string> = {};
    const fileUids: string[] = [];
    options.channelUids.forEach((uid, i) => {
      const fileUid = newUid();
      fileUids.push(fileUid);
      if (this.tracks.byId(uid)) tracks[uid] = fileUid;
      else if (this.buses.byId(uid)) buses[uid] = fileUid;
      else throw new UAError('not_found', `bounce(): no channel ${uid} in this session`, { path: this.path });
      if (options.outputPaths) files[fileUid] = options.outputPaths[i]!;
    });
    const uid = newUid();
    const addToSession = !options.outputPaths;
    const body: Record<string, unknown> = {
      uid,
      type: 'bounce',
      name: options.name ?? 'Bounce',
      session_uid: this.uid,
      real_time: options.realTime === true,
      add_to_session: addToSession,
      record_point: options.recordPoint ?? 'post_pan',
    };
    if (Object.keys(tracks).length) body['tracks'] = tracks;
    if (Object.keys(buses).length) body['buses'] = buses;
    if (options.outputPaths) body['output_paths'] = files;

    const restore = await this.selectRange(options.range);
    try {
      await this.wire.post('/renders/new', body);
      const render = new Render(this.client, `/renders/${uid}`);
      // Follow it before it starts, so done() knows how a short one ended (fact 44).
      await render.follow();
      await this.wire.post('/renders/start', { uid });
      // LUNA has already applied `running` by the time start answers, so read rather than
      // wait a frame for the push (fact 44).
      await render.reload({ children: false, flatvalue: true, commands: false });
      return { render, fileUids };
    } finally {
      await restore();
    }
  }

  /**
   * Render `track` (a track or bus) from `startTick` to `stopTick` into a new audio source in
   * this session, and resolve to it once the render has finished and the workspace lists it
   * (fact 274). The source is the range's length; no track or clip is made, so pass its `id`
   * to {@link insertClip} to place it. A wrapper of {@link bounce}: the timeline selection is
   * set for the render and put back after. A render that is aborted or fails rejects as
   * `render.done()` does.
   *
   * @example
   * const B = Luna.TICKS_PER_BEAT;
   * const source = await session.bounceRange({ track: vocal, startTick: 4 * B, stopTick: 12 * B, name: 'Vocal bars 2-3' });
   * await session.insertClip({ trackUid: copy.id, sourceUid: source.id, startTick: 0, stopTick: 8 * B, sourceStopNs: source.length.value! });
   */
  async bounceRange(options: BounceRangeOptions): Promise<AudioSource> {
    requireTick(options.startTick, 'startTick');
    requireTick(options.stopTick, 'stopTick');
    if (!(options.stopTick > options.startTick)) throw new UAError('out_of_range', `bounceRange(): stopTick ${options.stopTick} is not after startTick ${options.startTick}`, { path: this.path });
    const channelUid = typeof options.track === 'string' ? options.track : options.track.id;
    await this.loadSources();
    const bounceOptions: BounceOptions = { channelUids: [channelUid], name: options.name ?? 'Bounce', range: { startTick: options.startTick, stopTick: options.stopTick } };
    if (options.recordPoint !== undefined) bounceOptions.recordPoint = options.recordPoint;
    if (options.realTime !== undefined) bounceOptions.realTime = options.realTime;
    const { render, fileUids } = await this.bounce(bounceOptions);
    await render.done();
    const source = await this.listedSource(fileUids[0]!, options.timeoutMs ?? 30_000);
    // The folder can push the new name before its properties are read: read them, so
    // `length` and `name` are there when this resolves.
    if (source.length.value === undefined) await source.reload({ children: false, commands: false, flatvalue: true });
    return source;
  }

  /**
   * LUNA's own export (`export_session`): the whole session's main bus, as an MP3 (44.1 kHz,
   * 320 kbit/s VBR), into the package's `Exported Files` folder, named
   * `<session name> - Main Output.wav` although it is an MP3 (fact 252). The reply carries
   * that path. LUNA takes no range, format, sample rate or bitrate here, so a `range` rejects
   * with `Luna.Unsupported`: for a range, or a path of your own, use {@link bounceMain}, which
   * writes a WAV.
   *
   * @example
   * const { render, file } = await session.exportMain({ name: 'Rough mix' });
   * await render.done();
   */
  async exportMain(options: ExportOptions = {}): Promise<{ render: Render; file: string | undefined }> {
    if (options.range) throw new Unsupported("exportMain(): LUNA's export renders the whole session and ignores a range (fact 252); use session.bounceMain({ range, outputPath })");
    // The wasm engine has no export_session: it is a command of LUNA's window, not the engine,
    // and the wasm build has no MP3 encoder (fact 285). Refuse before posting, which would
    // otherwise fail with uasrv.invalid_object.
    if (this.client.engine === 'wasm') throw new Unsupported('exportMain(): this engine has no export_session (fact 285); use session.bounceMain({ outputPath }), which writes a WAV');
    const body: Record<string, unknown> = { session_uid: this.uid, realtime: options.realTime === true };
    if (options.name !== undefined) body['bounce_name'] = options.name;
    const reply = (await this.post('export_session', body)) as { render_uid?: string; file?: string } | null;
    const uid = reply?.render_uid;
    if (typeof uid !== 'string' || !uid) throw new UAError('no_effect', 'exportMain(): LUNA answered without a render_uid', { path: this.path });
    const render = new Render(this.client, `/renders/${uid}`);
    await render.follow();
    await render.reload({ children: false, flatvalue: true, commands: false }).catch(() => undefined);
    return { render, file: typeof reply.file === 'string' ? reply.file : undefined };
  }

  /**
   * Render the main bus to a WAV file at `outputPath`, over `range` when given (LUNA honours a
   * bounce's range exactly), restoring the user's selection afterwards. The file is 32-bit
   * float at the engine's sample rate with the main bus's channels; LUNA takes no format,
   * sample rate or bit depth (fact 252), so convert in the Add On for anything else. Resolves
   * once the render has started; `render.done()` resolves when it completes, however short.
   *
   * @example
   * const { render, file } = await session.bounceMain({
   *   outputPath: '/Users/me/Music/Exports/01 - Intro.wav',
   *   range: { startTick: marker.location.value!, stopTick: next.location.value! },
   * });
   * await render.done();
   */
  async bounceMain(options: BounceMainOptions): Promise<{ render: Render; file: string }> {
    const path = options.outputPath;
    if (typeof path !== 'string' || !(path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path))) {
      throw new UAError('out_of_range', `bounceMain(): outputPath must be an absolute path, not ${JSON.stringify(path)}`, { path: this.path });
    }
    await this.buses.load();
    const main = this.master;
    if (!main) throw new UAError('unavailable', 'bounceMain(): the session has no main bus', { path: this.path });
    const { render } = await this.bounce({
      channelUids: [main.id],
      outputPaths: [path],
      name: options.name ?? 'Main',
      ...(options.realTime !== undefined ? { realTime: options.realTime } : {}),
      ...(options.range ? { range: options.range } : {}),
    });
    return { render, file: path };
  }

  /**
   * Apply `range` as the timeline selection for the duration of a render, and hand back a
   * function that puts the user's selection back, or clears it when nothing was selected.
   * A no-op when no range is given.
   */
  private async selectRange(range: { startTick: number; stopTick: number } | undefined): Promise<() => Promise<void>> {
    if (!range) return async () => undefined;
    const { startTick, stopTick } = range;
    if (!Number.isFinite(startTick) || !Number.isFinite(stopTick) || startTick < 0 || stopTick <= startTick) {
      throw new UAError('out_of_range', `range ${startTick}..${stopTick} is not a positive tick span`, { path: this.path });
    }
    await this.contexts.load();
    const saved = { start: this.context.selectionStart.value, stop: this.context.selectionStop.value };
    await this.context.select({ startTick: Math.round(startTick), stopTick: Math.round(stopTick) });
    return async () => {
      const { start, stop } = saved;
      if (start === undefined || stop === undefined) return; // never read, so there is nothing to put back
      if (start === null || stop === null) {
        await Promise.all([this.context.selectionStart.set(start), this.context.selectionStop.set(stop)]).catch(() => undefined);
        return;
      }
      await this.context.select({ startTick: start, stopTick: stop }).catch(() => undefined);
    };
  }

  /**
   * Record one pass onto an audio track and resolve to the finalized take.
   *
   * The flow measured on 4543 (fact 75): route and arm the track and confirm the arm by a
   * read, roll the transport in record (writing the session's `record_enabled` starts
   * playback by itself), wait for `punchedIn` so any count-in is over and capture has really
   * begun, hold for `seconds` or until `signal` aborts, then stop and disarm. The take
   * finalizes onto the track's active playlist as a clip whose source is born under
   * `<session>/record/audio/<uid>` and migrates to the workspace audio folder about half a
   * second later, so this waits for the source to be listed too — the take is drawable by
   * {@link clipAudio} the moment it resolves.
   *
   * LUNA punches in only when the punch point lies inside `loop_start..loop_stop`, looping on
   * or not; outside it the transport rolls, the count-in completes and nothing is captured.
   * It also stops capturing at `loop_stop` (fact 271). The marks are therefore widened from the
   * punch to past the longest take the pass can make (`seconds`, capped by `maxSeconds`, at the
   * session's tempo), and put back once the transport has stopped.
   *
   * The capture is always stopped and the track disarmed, even on error.
   *
   * @example
   * const inputs = await luna.audioInputs();
   * const take = await session.record({ track: drums, inputUid: inputs[0]?.uid, seconds: 8 });
   * console.log(take.name.value, take.length! / Luna.TICKS_PER_BEAT, 'beats');
   */
  async record(options: RecordOptions): Promise<Clip> {
    await this.ready();
    const track = typeof options.track === 'string' ? this.tracks.byId(options.track) : options.track;
    if (!track) throw new UAError('not_found', `record(): no track ${String(typeof options.track === 'string' ? options.track : '')}`, { path: this.path });
    if (track.trackType.value !== 'audio') throw new UAError('out_of_range', `record(): ${String(track.name.value)} is not an audio track`, { path: track.path });
    const lane = this.playlistFor(track);
    if (!lane) throw new UAError('unavailable', `record(): ${String(track.name.value)} has no active playlist`, { path: track.path });
    await lane.clips.load();
    if (options.seconds === undefined && !options.signal) throw new UAError('out_of_range', 'record(): give seconds, a signal, or both', { path: this.path });
    if (options.seconds !== undefined && (!Number.isFinite(options.seconds) || options.seconds <= 0)) {
      throw new UAError('out_of_range', 'record(): seconds must be greater than 0', { path: this.path });
    }

    if (options.inputUid !== undefined) await track.inputNodeUid.set(options.inputUid);
    await track.recordEnabled.set(true);
    await settle(() => track.recordEnabled.value === true, 'arm track', {
      path: track.path,
      refresh: () => this.client.store.load(track.path, { children: false, commands: false, propfilter: ['record_enabled'] }),
      flush: () => this.client.store.scheduler.flush(),
    });

    await this.transport.looping.set(false);
    // The play start alone: seek() would also collapse the loop marks the punch gate reads.
    if (options.startTick !== undefined) await this.transport.playStart.set(requireTick(options.startTick, 'startTick'));
    // A raw write by this same connection echoes nothing back (fact 14), so re-read the marks.
    await this.client.store.load(this.path, { children: false, commands: false, propfilter: ['play_start', 'loop_start', 'loop_stop'] });
    const punchAt = options.startTick ?? this.transport.playStart.value ?? 0;
    const loopWas = { start: this.transport.loopStart.value, stop: this.transport.loopStop.value };
    const maxSeconds = options.maxSeconds ?? 600;
    const takeEnd = this.tickAfterSeconds(punchAt, Math.min(options.seconds ?? maxSeconds, maxSeconds) + RECORD_STOP_MARGIN_SECONDS);
    let widened = false;
    if (loopWas.start !== undefined && loopWas.stop !== undefined && !(punchAt >= loopWas.start && takeEnd <= loopWas.stop)) {
      await this.transport.setLoop(Math.min(loopWas.start, punchAt), Math.max(loopWas.stop, takeEnd));
      widened = true;
    }

    const before = new Set(lane.clips.items.map((c) => c.id));
    let rolled = false;
    try {
      await this.transport.recordEnabled.set(true);
      rolled = true;
      await settle(() => this.transport.punchedIn.value === true, 'punch in', {
        path: this.path,
        timeoutMs: 30_000,
        refresh: () => this.client.store.load(this.path, { children: false, commands: false, propfilter: ['punched_in', 'counting_in', 'playing'] }),
        flush: () => this.client.store.scheduler.flush(),
      });
      await captureWindow(options.seconds, maxSeconds, options.signal);
    } finally {
      const stop = async (): Promise<void> => {
        await this.transport.recordEnabled.set(false).catch(() => {});
        await this.transport.playing.set(false).catch(() => {});
      };
      // Disarming may stop the transport by itself. Either way, wait for LUNA's own play start
      // write after the stop (fact 272), so putting the loop marks back below comes after it.
      if (rolled) await this.transport.stopping(stop).catch(() => {});
      else await stop();
      await track.recordEnabled.set(false).catch(() => {});
      // Own writes echo as derived properties, not `value` (fact 14): re-read what was written
      // so the transport and the track read false to the caller.
      await this.client.store.load(track.path, { children: false, commands: false, propfilter: ['record_enabled', 'record_mute', 'input_monitor', 'input_monitor_state'] }).catch(() => {});
      await this.client.store.load(this.path, { children: false, commands: false, propfilter: ['record_enabled', 'playing', 'punched_in', 'counting_in'] }).catch(() => {});
      if (widened && loopWas.start !== undefined && loopWas.stop !== undefined) await this.transport.setLoop(loopWas.start, loopWas.stop).catch(() => {});
    }

    let take: Clip | undefined;
    await settle(
      () => {
        take = lane.clips.items.find((c) => !before.has(c.id) && Boolean(c.sourceUid.value) && (c.stop.value ?? 0) > (c.start.value ?? 0));
        return take !== undefined;
      },
      'finalize take',
      {
        path: `${lane.path}/clips`,
        timeoutMs: 8000,
        refresh: async () => {
          await this.client.store.load(`${lane.path}/clips`, { levels: 2, commands: false, flatvalue: true, propfilter: CLIP_PROPS });
          lane.clips.refresh();
        },
        flush: () => this.client.store.scheduler.flush(),
      },
    );
    // The source leaves `<session>/record/audio` for the workspace folder about half a second
    // after the clip appears; wait for it so the take can be drawn straight away.
    const sourceUid = take!.sourceUid.value;
    if (sourceUid) await this.listedSource(sourceUid, 8000).catch(() => undefined);
    return take!;
  }

  /**
   * The tick `seconds` after `tick` at the session's tempo. Before the tempo map is loaded, a
   * fast 999 BPM, so a span measured with it is never too short.
   */
  private tickAfterSeconds(tick: number, seconds: number): number {
    const timeline = this.musical.timeline;
    if (timeline.tempoLoaded) return Math.ceil(timeline.tickAtSeconds(timeline.seconds(tick) + seconds));
    return tick + secondsToTicks(seconds, 999);
  }

  /** Close this session. */
  close(): Promise<unknown> {
    return this.wire.post('/sessions/close_session', { session_uid: this.uid });
  }

  protected override release(): void {
    this.tracks.dispose();
    this.buses.dispose();
    this.playlists.dispose();
    this.musical.dispose();
    this.markers.dispose();
    this.lyrics.dispose();
    this.groups.dispose();
    this.storage.dispose();
    this.contexts.dispose();
    this.undoCollection?.dispose();
    this.recordTakes.dispose();
    this.sourcesCollection?.dispose();
    this.sourcesRelease?.();
    this.sourcesRelease = undefined;
    this.packageNode?.dispose();
    this.packageNode = undefined;
    this.watchRelease?.();
    this.watchRelease = undefined;
    this.readyPromise = undefined;
    this.client.store.forget(this.path);
  }
}

/** Run `fn` over `items`, at most `limit` at a time; rejects with the first failure. */
async function inPool<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) await fn(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Hold for `seconds` (capped by `maxSeconds`) or until `signal` aborts, whichever ends first. */
function captureWindow(seconds: number | undefined, maxSeconds: number, signal: AbortSignal | undefined): Promise<void> {
  const deadline = Date.now() + Math.min(seconds ?? maxSeconds, maxSeconds) * 1000;
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const finish = (): void => {
      if (timer) clearInterval(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    if (signal?.aborted) return finish();
    signal?.addEventListener('abort', finish, { once: true });
    timer = setInterval(() => {
      if (Date.now() >= deadline) finish();
    }, 50);
  });
}

async function toBytes(input: Blob | ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  return new Uint8Array(await input.arrayBuffer());
}

/**
 * A browser `File` carries its own name; a bare Blob or buffer does not. Read by shape, not
 * `instanceof`, so a `File` from another realm (an iframe, a test DOM) keeps its name.
 */
function fileName(input: Blob | ArrayBuffer | Uint8Array): string | undefined {
  if (input instanceof ArrayBuffer || ArrayBuffer.isView(input)) return undefined;
  const name = (input as { name?: unknown }).name;
  return typeof name === 'string' && name ? name : undefined;
}

function base64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** A fresh 32-hex uid, the shape LUNA uses for render and file objects. */
/**
 * Whether LUNA makes a track for a device input of this name in `new_tracks_from_inputs`: not
 * for talkback, monitor or loopback inputs (fact 172).
 */
function autoCreatesTrack(name: string): boolean {
  const lower = name.toLowerCase();
  return lower !== '' && lower !== 'mon' && !['talkback', 'monitor', 'mon ', 'loopback'].some((f) => lower.includes(f));
}

function newUid(): string {
  return globalThis.crypto.randomUUID().replaceAll('-', '');
}

/** The uids in a reply of `{ uid }` or `[{ uid }, ...]` (`new_track`, `insert_clip`). */
function replyUids(reply: unknown): string[] {
  const rows = Array.isArray(reply) ? reply : reply ? [reply] : [];
  return rows.map((r) => (r as { uid?: unknown } | null)?.uid).filter((u): u is string => typeof u === 'string' && u !== '');
}
