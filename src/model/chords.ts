/**
 * LUNA's Chord ruler: `/sessions/<uid>/chords/<rowid>`. Each entry is a name (the chord
 * symbol, as typed) at a tick; the ruler holds at most one chord per tick and a chord lasts
 * until the next one (fact 100). From LUNA 3.1.3 each entry also carries the chord LUNA read
 * from that name (fact 263), as {@link Chord.structure}. Reached as `session.musical.chords`.
 *
 * @example
 * await session.musical.ready();
 * session.musical.chords.sorted.map((c) => [c.name.value, c.location.value]);
 * await session.musical.addChord(0, 'Cmaj7');
 * await chord.rename('C/E');
 * Luna.parseChord('Am7/G');   // { root: 'A', type: 'm7', bass: 'G' }
 * chord.structure.value;      // { kind: 'chord', root: 0, bass: 4, intervals: [0, 4, 7], ... }
 */
import type { Client } from '../client/client';
import { derived, type Prop } from '../store/prop';
import { UAError } from '../wire/errors';
import { Collection } from './collection';
import { Node } from './node';
import { requireTick, settle } from './settle';
import { runExtraction, type ExtractionOptions, type JobRun } from './jobs';

/** A chord name split the way LUNA spells chords: root, type suffix, slash bass. */
export interface ParsedChord {
  /** `C`, `F#`, `Bb`. */
  root: string;
  /** What follows the root, verbatim: `''` (major), `m`, `7`, `maj7`, `m7b5`, `sus4`. */
  type: string;
  /** The slash-chord bass, `E` for `C/E`, else `null`. */
  bass: string | null;
}

const CHORD_NAME = /^([A-Ga-g](?:#|b)?)([^/]*?)\s*(?:\/\s*([A-Ga-g](?:#|b)?))?$/;

/**
 * What may follow a lowercase root. The ruler takes free text, and words such as `bridge`,
 * `chorus` and `end` start with a note letter, so a lowercase root counts only before a
 * chord quality or extension.
 */
const QUALITY_START = /^(?:maj|min|m|dim|aug|sus|add|[0-9+\-o°ø^Δ(])/i;

/** A note name with its letter upper-cased: `bb` is B flat, `f#` is F sharp. */
const noteName = (name: string): string => name[0]!.toUpperCase() + name.slice(1);

/**
 * LUNA stores `♭` and `♯` as ASCII `b` and `#` (fact 100); the SDK compares names the same way.
 *
 * @example Luna.normalizeChordName('B♭m7');   // 'Bbm7'
 */
export function normalizeChordName(name: string): string {
  return name.replace(/♭/g, 'b').replace(/♯/g, '#');
}

/**
 * Split a chord name into root, type and bass. `undefined` when it does not start with a
 * note letter, since the ruler accepts any text (`N.C.`, `riff`). A lowercase root or bass
 * is read as the note (`am7` is A minor 7, `bb` is B flat) and returned upper-cased, but only
 * when what follows the root is empty or starts like a chord quality, so `bridge` and
 * `chorus` stay text. Spaces around the slash are ignored.
 *
 * @example
 * Luna.parseChord('C');       // { root: 'C', type: '', bass: null }
 * Luna.parseChord('F#m7b5');  // { root: 'F#', type: 'm7b5', bass: null }
 * Luna.parseChord('C/E');     // { root: 'C', type: '', bass: 'E' }
 * Luna.parseChord('am7 / g'); // { root: 'A', type: 'm7', bass: 'G' }
 */
export function parseChord(name: string): ParsedChord | undefined {
  const match = CHORD_NAME.exec(normalizeChordName(name.trim()));
  if (!match) return undefined;
  const lowercase = match[1]![0] !== match[1]![0]!.toUpperCase();
  if (lowercase && match[2] !== '' && !QUALITY_START.test(match[2]!)) return undefined;
  return { root: noteName(match[1]!), type: match[2]!, bass: match[3] === undefined ? null : noteName(match[3]) };
}

/**
 * The chord LUNA read from a Chord ruler name (fact 263), as {@link Chord.structure} gives it.
 * `kind` says what LUNA made of the name:
 *
 * - `'chord'`: a chord symbol. `root` and `bass` are pitch classes (0 = C ... 11 = B); `bass`
 *   equals `root` except for a slash chord. `intervals` are ascending semitones from the root,
 *   starting at 0, and may pass the octave (14 is a 9th). The slash bass is not in them.
 *   `rootFifths` and `bassFifths` keep the written spelling as a position on the circle of
 *   fifths (C = 0, G = 1, F = -1, Bb = -2, F# = 6); absent when LUNA has no spelling.
 * - `'no_chord'`: the `N.C.` marker.
 * - `'label'`: text that is no chord symbol, such as `Verse riff` or `Chorus`.
 */
export type ChordStructure =
  | { kind: 'chord'; name: string; root: number; bass: number; intervals: number[]; rootFifths?: number; bassFifths?: number }
  | { kind: 'no_chord'; name: string }
  | { kind: 'label'; name: string };

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/**
 * @internal Read the JSON LUNA stores next to a chord's name (fact 263). `undefined` when
 * there is none (LUNA before 3.1.3), when it does not parse or has only some of the chord
 * members, and when it was made from another name than `name`: a LUNA older than 3.1.3 that
 * renamed the chord left it behind, and LUNA itself then reads the name instead. Members it
 * does not know are ignored, as LUNA ignores them.
 */
export function readChordStructure(json: unknown, name: string | undefined): ChordStructure | undefined {
  if (typeof json !== 'string' || json === '' || name === undefined) return undefined;
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return undefined;
  const d = doc as Record<string, unknown>;
  if (typeof d['name'] !== 'string' || d['name'] !== name) return undefined;
  if (d['no_chord'] === true) return { kind: 'no_chord', name };
  if (!('root' in d) && !('bass' in d) && !('intervals' in d)) return { kind: 'label', name };
  const { root, bass, intervals } = d;
  if (!isInt(root) || !isInt(bass) || root < 0 || root > 11 || bass < 0 || bass > 11) return undefined;
  if (!Array.isArray(intervals) || intervals.length === 0 || !intervals.every(isInt)) return undefined;
  const chord: ChordStructure = { kind: 'chord', name, root, bass, intervals: [...intervals] };
  if (isInt(d['root_fifths'])) chord.rootFifths = d['root_fifths'];
  if (isInt(d['bass_fifths'])) chord.bassFifths = d['bass_fifths'];
  return chord;
}

/** A chord to write with `musical.setChords`. */
export interface ChordSpec {
  tick: number;
  name: string;
}

function requireName(name: unknown, what: string): string {
  if (typeof name !== 'string' || name.trim() === '') throw new UAError('out_of_range', `${what} must be a non-empty chord name`);
  return name;
}

export class Chord extends Node {
  readonly rowid: Prop<number>;
  /** Position in ticks. */
  readonly location: Prop<number>;
  /** The chord symbol as LUNA shows it, e.g. `Am7`, `C/E`. */
  readonly name: Prop<string>;
  /**
   * The chord LUNA read from {@link name} (fact 263): root, bass and intervals, or that the
   * name is `N.C.` or a label. This is LUNA's own reading, the one its playback, Chord Builder
   * and chord tracks use, so prefer it to {@link parsed} where it is there. `undefined` on LUNA
   * before 3.1.3, which stores only the name, and for a chord a LUNA before 3.1.3 renamed
   * since: read {@link parsed} then. It follows renames and undo.
   *
   * @example
   * const s = chord.structure.value;
   * if (s?.kind === 'chord') {
   *   const pitchClasses = s.intervals.map((i) => (s.root + i) % 12);   // C/E: [0, 4, 7]
   *   const bassNote = 36 + s.bass;                                     // E1 for C/E
   * } else if (s === undefined) {
   *   const fallback = chord.parsed;   // LUNA before 3.1.3: root, type and bass as text
   * }
   */
  readonly structure: Prop<ChordStructure>;

  /** @internal */
  constructor(
    client: Client,
    path: string,
    private readonly sessionUid: string,
  ) {
    super(client, path);
    this.rowid = this.prop<number>('rowid');
    this.location = this.prop<number>('location');
    this.name = this.prop<string>('name');
    // The JSON and the name arrive as two pushes; until both have, the name check hides a stale reading.
    const stored = this.prop<string | null>('chord');
    this.structure = derived([this.name, stored], () => readChordStructure(stored.value, this.name.value), { distinct: true });
  }

  private get row(): number {
    return this.rowid.value ?? Number(this.id);
  }

  /**
   * {@link name} split into root, type and bass by the SDK; `undefined` for text that is not a
   * chord. It works on every LUNA, but reads names as text and can differ from LUNA: it takes
   * `Chorus` as a C chord and does not read `C6/9`. Where {@link structure} is there, it is
   * LUNA's own reading.
   */
  get parsed(): ParsedChord | undefined {
    return this.name.value === undefined ? undefined : parseChord(this.name.value);
  }

  private async edit(fields: Record<string, unknown>, done: () => boolean, what: string): Promise<void> {
    this.assertLive();
    await this.wire.post(`/sessions/${this.sessionUid}/set_chord`, { session_uid: this.sessionUid, rowid: this.row, ...fields });
    await settle(done, what, { path: this.path, disposed: () => this.disposed, refresh: () => this.client.store.load(this.path, { children: false, commands: false, flatvalue: true }), flush: () => this.client.store.scheduler.flush() });
  }

  /** @example await chord.rename('C/E'); */
  rename(name: string): Promise<void> {
    const wanted = normalizeChordName(requireName(name, 'chord name'));
    return this.edit({ name }, () => this.name.value === wanted, 'rename chord');
  }

  /**
   * Move this chord to `tick`. A chord already at `tick` is replaced, as in LUNA (fact 100).
   *
   * @example await chord.moveTo(Luna.WHOLE_NOTE * 2);
   */
  async moveTo(tick: number): Promise<void> {
    requireTick(tick, 'chord tick');
    // deviced deletes whatever sits at the target tick first, which here is this chord (fact 100).
    if (this.location.value === tick) return;
    await this.edit({ location: tick }, () => this.location.value === tick, 'move chord');
  }

  /**
   * Delete this chord and resolve once it has left the ruler.
   *
   * @example await chord.delete();
   */
  async delete(): Promise<void> {
    this.assertLive();
    await this.wire.post(`/sessions/${this.sessionUid}/delete_chord`, { session_uid: this.sessionUid, rowid: this.row });
    const parent = this.path.slice(0, this.path.lastIndexOf('/'));
    await settle(() => !(this.client.store.children(parent).value ?? []).includes(this.id), 'delete chord', {
      path: this.path,
      refresh: () => this.client.store.load(parent, { levels: 2, commands: false, flatvalue: true }),
      flush: () => this.client.store.scheduler.flush(),
    });
  }
}

export class Chords extends Collection<Chord> {
  /** @internal */
  constructor(
    client: Client,
    sessionPath: string,
    private readonly sessionUid: string,
  ) {
    super(client, `${sessionPath}/chords`, (p) => new Chord(client, p, sessionUid), { levels: 2, commands: false, flatvalue: true });
  }

  /**
   * Detect the chords in a clip, or in the edit context's selection (one track), and write
   * them onto this ruler, as LUNA's Detect Chords does: `extract_chords`, which runs as a
   * `chord_extraction` job (facts 200, 203). The chords land here as they are written; the
   * returned {@link JobRun} reports progress and resolves when the job completes, with
   * `empty: true` when nothing was found. LUNA also keeps what it found per source in
   * `source.analysis.chord`.
   *
   * @example
   * const run = session.musical.chords.detect({ clip });
   * run.progress.onChange(() => (bar.value = run.progress.value ?? 0));
   * await run;
   * session.musical.chords.sorted.map((c) => c.name.value);
   */
  detect(options: ExtractionOptions = {}): JobRun {
    return runExtraction(this.client, this.sessionUid, 'extract_chords', 'chord_extraction', options);
  }

  /** Chords in timeline order. */
  get sorted(): Chord[] {
    return [...this.items].sort((a, b) => (a.location.value ?? 0) - (b.location.value ?? 0));
  }

  /** The chord sounding at `tick`: the last one at or before it. */
  at(tick: number): Chord | undefined {
    return this.sorted.filter((c) => (c.location.value ?? 0) <= tick).at(-1);
  }
}

/** @internal Validate a progression before anything reaches the wire. */
export function checkChordSpecs(chords: readonly ChordSpec[]): void {
  const ticks = new Set<number>();
  for (const c of chords) {
    requireTick(c.tick, 'chord tick');
    requireName(c.name, 'chord name');
    if (ticks.has(c.tick)) throw new UAError('out_of_range', `setChords(): two chords at tick ${c.tick}; the ruler holds one per tick`);
    ticks.add(c.tick);
  }
}
