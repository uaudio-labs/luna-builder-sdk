/**
 * A track: `/sessions/<uid>/tracks/<id>`.
 *
 * @example
 * const t = session.tracks.byId(uid)!;
 * t.name.value; t.trackType.value;      // 'Vocal', 'audio'
 * await t.name.set('Lead Vocal');
 * await t.recordEnabled.set(true);
 * await t.mute.toggle();                 // main output mute
 * await t.solo.toggle();                 // track solo
 * await t.delete();
 */
import type { Client } from '../client/client';
import { derived, type Prop, type WritableProp } from '../store/prop';
import { Channel, type DuplicateOptions } from './channel';
import { MidiOutputs } from './midi-routing';
import type { PresetRow } from './presets';

export type TrackType = 'audio' | 'instrument' | 'midi_matrix' | 'bus' | 'click' | 'count_in' | 'multi_output' | 'video';

/** The commands LUNA can run on a take once it is recorded (fact 233). */
export const POST_RECORD_COMMANDS = ['extract_lyrics', 'extract_chords'] as const;
export type PostRecordCommand = (typeof POST_RECORD_COMMANDS)[number];

export class Track extends Channel {
  readonly trackType: Prop<TrackType>;
  readonly ioType: Prop<string>;
  readonly recordEnabled: WritableProp<boolean>;
  /**
   * The track's input monitor switch (`input_monitor`). LUNA can monitor the input while
   * this is off, for example auto-monitoring an armed track; read `inputMonitoring` for what
   * is happening now. Turning it on rejects with `uasrv.invalid_value` while the record mute
   * preference is on and no Apollo is active (fact 88).
   *
   * @example
   * await t.inputMonitor.set(true);
   * t.inputMonitor.onChange(() => console.log('switch', t.inputMonitor.value));
   */
  readonly inputMonitor: WritableProp<boolean>;
  /**
   * Whether LUNA is monitoring this track's input right now (`input_monitor_state`,
   * read-only). It can be true while `inputMonitor` is false: an armed track is monitored
   * while stopped or punched in (fact 88).
   *
   * @example
   * t.inputMonitoring.onChange(() => led.classList.toggle('on', t.inputMonitoring.value === true));
   */
  readonly inputMonitoring: Prop<boolean>;
  /** Description of the assigned input. */
  readonly inputDesc: Prop<unknown>;
  readonly inputNodeUid: WritableProp<string | null>;
  /**
   * Why the track's audio input cannot be used, as LUNA's error code, or `null` when it is fine
   * (`input_connection_error`; LUNA reports `''` then, fact 247). A "ready to record?" check
   * reads it with {@link midiInputError}.
   *
   * @example
   * const problems = session.tracks.items.filter((t) => t.recordEnabled.value && (t.inputError.value || t.midiInputError.value));
   */
  readonly inputError: Prop<string | null>;
  /** The same for the track's MIDI input (`midi_input_connection_error`, fact 247). */
  readonly midiInputError: Prop<string | null>;
  /**
   * The MIDI input source the track records from (`midi_input_source`), or `null` when none is
   * chosen, as on a new instrument track (fact 247).
   *
   * @example
   * label.textContent = t.midiInputSource.value ?? 'No MIDI input';
   */
  readonly midiInputSource: Prop<string | null>;
  /** Uid of the active playlist; the playlist object lives under `session.playlists`. */
  readonly playlistUid: Prop<string>;
  readonly hasPreamp: Prop<boolean>;
  readonly recordMute: Prop<boolean>;
  /**
   * Whether Auto Gain can run on this track's input (`supports_auto_gain`, read-only): true for
   * an input on hardware whose preamp LUNA can set. LUNA works it out after the input changes,
   * so it can arrive a moment later (fact 194).
   *
   * @example
   * button.disabled = track.supportsAutoGain.value !== true;
   */
  readonly supportsAutoGain: Prop<boolean>;
  /**
   * Where this track sends its MIDI (facts 219-220). `await track.midiOutputs.load()` once.
   *
   * @example
   * await track.midiOutputs.set([{ track: synth, channel: 0 }]);
   */
  readonly midiOutputs: MidiOutputs;
  /**
   * What LUNA runs on each audio take this track records, once the take lands (fact 233):
   * `extract_lyrics` transcribes it into `session.lyrics`, `extract_chords` detects its chords.
   * LUNA keeps the list while the session is open, not in the session file: set it again after
   * reopening. `[]` runs nothing.
   *
   * @example
   * await track.postRecordCommands.set(['extract_lyrics']);
   */
  readonly postRecordCommands: WritableProp<PostRecordCommand[]>;
  /**
   * The instrument LUNA detected on this track (`instrument_determined`), e.g. `"Electric
   * Guitar"`, or `null` (fact 233). Read-only here: it is LUNA's analysis result.
   *
   * @example
   * label.textContent = track.instrumentDetermined.value ?? '';
   */
  readonly instrumentDetermined: Prop<string | null>;

  /** @internal */
  constructor(client: Client, path: string, sessionUid: string) {
    super(client, path, sessionUid);
    this.trackType = this.prop<TrackType>('track_type');
    this.ioType = this.prop<string>('io_type');
    this.recordEnabled = this.writableProp<boolean>('record_enabled');
    this.inputMonitor = this.writableProp<boolean>('input_monitor');
    this.inputMonitoring = this.prop<boolean>('input_monitor_state');
    this.inputDesc = this.prop<unknown>('input_desc');
    this.inputNodeUid = this.writableProp<string | null>('input_node_uid');
    this.inputError = errorProp(this.prop<string | null>('input_connection_error'));
    this.midiInputError = errorProp(this.prop<string | null>('midi_input_connection_error'));
    this.midiInputSource = this.prop<string | null>('midi_input_source');
    this.playlistUid = this.prop<string>('playlist_uid');
    this.hasPreamp = this.prop<boolean>('has_preamp');
    this.recordMute = this.prop<boolean>('record_mute');
    this.supportsAutoGain = this.prop<boolean>('supports_auto_gain');
    this.midiOutputs = new MidiOutputs(client, path, sessionUid, this.id);
    this.postRecordCommands = this.writableProp<PostRecordCommand[]>('post_record_commands');
    this.instrumentDetermined = this.prop<string | null>('instrument_determined');
  }

  protected override release(): void {
    this.midiOutputs.dispose();
    super.release();
  }

  /**
   * Apply a preset to this track in one undo step, as LUNA's track header PRESETS > Assign
   * does (fact 132). A track preset replaces the track's plugins, sends and mixer settings; an
   * instrument plugin's preset replaces the instrument only, and needs an instrument track. The
   * track takes the preset's name unless it was renamed in LUNA; a name set with `name.set`
   * does not count, and is replaced; use {@link rename} for a name that stays. `presetUid` follows.
   *
   * @example
   * await track.loadPreset(sel.presets.items[0]);
   * track.presetName.value; // that preset's name
   */
  async loadPreset(preset: string | Pick<PresetRow, 'uid'>): Promise<void> {
    const uid = typeof preset === 'string' ? preset : preset.uid;
    await this.wire.post('/presets/devices/track/load', { session_uid: this.sessionUid, uid: this.id, preset_uid: uid });
  }

  /**
   * Delete this track.
   *
   * @example
   * await track.delete();
   */
  async delete(): Promise<void> {
    await this.wire.post(`/sessions/${this.sessionUid}/delete_tracks`, { session_uid: this.sessionUid, track_uid: [this.id] });
  }

  /**
   * Duplicate this track; see {@link Channel.duplicate} (fact 166).
   *
   * @example
   * const copy = await track.duplicate({ includeContent: false, after: otherTrack });
   * copy.trackType.value; // the same as track's
   */
  duplicate(options: DuplicateOptions = {}): Promise<Track> {
    return this.duplicateInto(this.client.sessions.member(this.sessionUid).tracks, 'duplicate track', options);
  }
}

/** An error-code property read as `null` when LUNA reports `''` (no error, fact 247). */
function errorProp(source: Prop<string | null>): Prop<string | null> {
  return derived([source], () => {
    const v = source.value;
    return v === undefined ? undefined : v ? v : null;
  });
}
