/**
 * Tempo map, time signatures, key signatures and the Chord ruler of a session, plus a
 * {@link Timeline} that converts between ticks, seconds and bar|beat using them.
 *
 * Nodes: `/sessions/<uid>/tempo_map/<rowid>` (`tick`, `time`, `tempo`),
 * `/sessions/<uid>/time_signatures/<rowid>` (`tick`, `bar`, `numerator`, `denominator`, `partial`),
 * `/sessions/<uid>/key_signatures/<rowid>`, `/sessions/<uid>/chords/<rowid>` (see {@link Chords}).
 *
 * @example
 * await session.musical.ready();
 * session.musical.tempoAt(0);                 // the session tempo, e.g. 120
 * session.musical.timeline.barBeat(Luna.TICKS_PER_BEAT * 5);  // { bar: 2, beat: 2, tick: 0 }
 * await session.musical.setTempoInEffectAt(96, session.transport.tick);   // what LUNA's tempo field does
 */
import type { Client } from '../client/client';
import type { Prop, WritableProp } from '../store/prop';
import { UAError } from '../wire/errors';
import { Chord, Chords, checkChordSpecs, normalizeChordName, type ChordSpec } from './chords';
import { Collection } from './collection';
import { Node } from './node';
import { forgetOnFailure } from './once';
import { requireTick, settle } from './settle';
import { TICKS_PER_BEAT, formatBarBeat, type BarBeat } from './ticks';
import type { GridModifier, GridValue } from './context';
import type { Unsubscribe } from '../wire/port';

export class TempoEvent extends Node {
  readonly tick: Prop<number>;
  /** Seconds at this event, as the engine computed it. */
  readonly time: Prop<number>;
  /** BPM from this event on. Writable: LUNA's own tempo field sets it directly (fact 95). */
  readonly tempo: WritableProp<number>;

  /** @internal */
  constructor(client: Client, path: string) {
    super(client, path);
    this.tick = this.prop<number>('tick');
    this.time = this.prop<number>('time');
    this.tempo = this.writableProp<number>('tempo');
  }
}

export class TimeSignature extends Node {
  readonly tick: Prop<number>;
  readonly bar: Prop<number>;
  readonly numerator: Prop<number>;
  readonly denominator: Prop<number>;
  readonly partial: Prop<boolean>;

  /** @internal */
  constructor(client: Client, path: string) {
    super(client, path);
    this.tick = this.prop<number>('tick');
    this.bar = this.prop<number>('bar');
    this.numerator = this.prop<number>('numerator');
    this.denominator = this.prop<number>('denominator');
    this.partial = this.prop<boolean>('partial');
  }

  /** Ticks in one bar of this signature. */
  get ticksPerBar(): number {
    const n = this.numerator.value ?? 4;
    const d = this.denominator.value ?? 4;
    return n * ((TICKS_PER_BEAT * 4) / d);
  }

  /** Ticks in one beat of this signature. */
  get ticksPerBeat(): number {
    const d = this.denominator.value ?? 4;
    return (TICKS_PER_BEAT * 4) / d;
  }
}

export class KeySignature extends Node {
  readonly tick: Prop<number>;
  /** Positive for sharps, negative for flats. */
  readonly sharpsAndFlats: Prop<number>;
  readonly isMinor: Prop<boolean>;

  /** @internal */
  constructor(client: Client, path: string) {
    super(client, path);
    this.tick = this.prop<number>('tick');
    this.sharpsAndFlats = this.prop<number>('sharps_and_flats');
    this.isMinor = this.prop<boolean>('is_minor');
  }
}

/**
 * Pure tick arithmetic over the current tempo map and time signatures. Every method reads the
 * maps as they are now; {@link onChange} says when an answer may have moved.
 */
export class Timeline {
  /** @internal */
  constructor(
    private readonly tempos: () => readonly TempoEvent[],
    private readonly signatures: () => readonly TimeSignature[],
    private readonly subscribe: (listener: () => void) => Unsubscribe = () => () => {},
  ) {}

  /**
   * Called when a tempo event or time signature is added, removed or edited (a tempo edit
   * rewrites an existing event's `tempo`, so `tempoMap.onChange` alone does not see it), and
   * when the maps finish loading, so anything computed from this timeline (bar|beat, seconds,
   * clip lengths planned from the tempo) should be recomputed. `marker.barBeat` and
   * `marker.seconds` already follow it.
   *
   * @example
   * session.musical.timeline.onChange(() => redrawRuler());
   * session.musical.timeline.onChange(() => (bpm.textContent = `${session.musical.tempoAt(session.transport.tick)} BPM`));
   */
  onChange(listener: () => void): Unsubscribe {
    return this.subscribe(listener);
  }

  /**
   * Whether the tempo map has at least one event whose tick and BPM have loaded, so
   * {@link tempoAt}, {@link seconds} and {@link tickAtSeconds} can answer. Until then they throw
   * `unavailable` rather than assume a tempo. {@link onChange} fires when it becomes true.
   *
   * @example
   * const bpm = timeline.tempoLoaded ? timeline.tempoAt(tick) : undefined;
   */
  get tempoLoaded(): boolean {
    return this.readableTempos().length > 0;
  }

  /** Tempo events whose tick and BPM have both loaded, in tick order. */
  private readableTempos(): { tick: number; tempo: number }[] {
    const rows: { tick: number; tempo: number }[] = [];
    for (const t of this.tempos()) {
      const tick = t.tick.value;
      const tempo = t.tempo.value;
      if (typeof tick === 'number' && typeof tempo === 'number' && Number.isFinite(tempo) && tempo > 0) rows.push({ tick, tempo });
    }
    return rows.sort((a, b) => a.tick - b.tick);
  }

  /** {@link readableTempos}, or `unavailable` when there are none: never a guessed tempo. */
  private sortedTempos(what: string): { tick: number; tempo: number }[] {
    const rows = this.readableTempos();
    if (rows.length === 0) {
      throw new UAError('unavailable', `timeline.${what}(): the tempo map is not loaded; await session.ready() (or session.musical.ready()) first`);
    }
    return rows;
  }

  private sortedSignatures(): { tick: number; bar: number; n: number; d: number }[] {
    return this.signatures()
      .map((s) => ({ tick: s.tick.value ?? 0, bar: s.bar.value ?? 1, n: s.numerator.value ?? 4, d: s.denominator.value ?? 4 }))
      .sort((a, b) => a.tick - b.tick);
  }

  /**
   * BPM in effect at `tick`: the last tempo event at or before it, or the first event's when
   * `tick` is before them all. Throws `unavailable` while the tempo map is not loaded
   * ({@link tempoLoaded}); it never assumes 120.
   *
   * @example
   * await session.musical.ready();
   * session.musical.timeline.tempoAt(session.transport.tick);   // 90
   */
  tempoAt(tick: number): number {
    const tempos = this.sortedTempos('tempoAt');
    let tempo = tempos[0]!.tempo;
    for (const t of tempos) {
      if (t.tick <= tick) tempo = t.tempo;
      else break;
    }
    return tempo;
  }

  /**
   * Ticks to seconds, integrating the tempo map (constant tempo between events). Throws
   * `unavailable` while the tempo map is not loaded ({@link tempoLoaded}).
   *
   * @example
   * timeline.seconds(Luna.TICKS_PER_BEAT * 8);   // 4 at 120 BPM, 5.333… at 90
   */
  seconds(tick: number): number {
    const tempos = this.sortedTempos('seconds');
    let seconds = 0;
    let at = 0;
    let tempo = tempos[0]!.tempo;
    for (const t of tempos) {
      if (t.tick >= tick) break;
      if (t.tick > at) {
        seconds += ((t.tick - at) / TICKS_PER_BEAT) * (60 / tempo);
        at = t.tick;
      }
      tempo = t.tempo;
    }
    seconds += ((tick - at) / TICKS_PER_BEAT) * (60 / tempo);
    return seconds;
  }

  /**
   * The inverse of {@link barBeat}: the tick a bar|beat|tick position lands on. `beat`
   * defaults to 1 and `tick` to 0, so `tickAt({ bar: 9 })` is the downbeat of bar 9 and
   * matches {@link tickAtBar}.
   *
   * @example
   * const tick = timeline.tickAt({ bar: 5, beat: 3, tick: 0 });
   * timeline.barBeat(tick);   // { bar: 5, beat: 3, tick: 0 }
   */
  tickAt(at: { bar: number; beat?: number; tick?: number }): number {
    const sigs = this.sortedSignatures();
    const applicable = sigs.filter((s) => s.bar <= at.bar);
    const sig = applicable.at(-1) ?? { tick: 0, bar: 1, n: 4, d: 4 };
    const beatTicks = (TICKS_PER_BEAT * 4) / sig.d;
    return sig.tick + (at.bar - sig.bar) * beatTicks * sig.n + ((at.beat ?? 1) - 1) * beatTicks + (at.tick ?? 0);
  }

  /**
   * The inverse of {@link seconds}: the tick a wall-clock offset lands on, walking the same
   * tempo map. Use it to place a clip that must play unstretched — its span in ticks
   * depends on the tempo where it sits. Throws `unavailable` while the tempo map is not
   * loaded ({@link tempoLoaded}).
   *
   * @example
   * const start = 4 * Luna.TICKS_PER_BEAT;
   * const stop = timeline.tickAtSeconds(timeline.seconds(start) + source.length.value / 1e9);
   */
  tickAtSeconds(seconds: number): number {
    const tempos = this.sortedTempos('tickAtSeconds');
    if (!(seconds > 0)) return 0;
    let elapsed = 0;
    let at = 0;
    let tempo = tempos[0]!.tempo;
    for (const t of tempos) {
      if (t.tick <= at) {
        tempo = t.tempo;
        continue;
      }
      const spanSeconds = ((t.tick - at) / TICKS_PER_BEAT) * (60 / tempo);
      if (elapsed + spanSeconds >= seconds) return at + ((seconds - elapsed) / (60 / tempo)) * TICKS_PER_BEAT;
      elapsed += spanSeconds;
      at = t.tick;
      tempo = t.tempo;
    }
    return at + ((seconds - elapsed) / (60 / tempo)) * TICKS_PER_BEAT;
  }

  /**
   * Bar, beat (1-based) and the engine ticks left over within the beat at `tick`, honouring
   * time signature changes. Same units as `location.bar_beat`, so it passes straight to
   * {@link formatBarBeat} (or `Luna.formatBarBeat`) with no conversion.
   *
   * @example
   * timeline.barBeat(Luna.TICKS_PER_BEAT * 5 + Luna.TICKS_PER_DISPLAY_TICK * 120);   // { bar: 2, beat: 2, tick: 12_000_000_000 }
   */
  barBeat(tick: number): BarBeat {
    const sigs = this.sortedSignatures();
    let sig = sigs.find((s) => s.tick <= tick) ? sigs.filter((s) => s.tick <= tick).at(-1)! : { tick: 0, bar: 1, n: 4, d: 4 };
    if (sigs.length === 0) sig = { tick: 0, bar: 1, n: 4, d: 4 };
    const beatTicks = (TICKS_PER_BEAT * 4) / sig.d;
    const barTicks = beatTicks * sig.n;
    const rel = Math.max(0, tick - sig.tick);
    const bar = sig.bar + Math.floor(rel / barTicks);
    const inBar = rel % barTicks;
    const beat = 1 + Math.floor(inBar / beatTicks);
    return { bar, beat, tick: inBar % beatTicks };
  }

  /**
   * `tick` as LUNA's bar|beat counter shows it, `1|1|000` with display ticks (960 per beat):
   * `Luna.formatBarBeat(timeline.barBeat(tick))` in one call.
   *
   * @example
   * timeline.formatBarBeat(marker.location.value!);   // "5|3|240"
   */
  formatBarBeat(tick: number | undefined): string {
    return formatBarBeat(tick === undefined ? undefined : this.barBeat(tick));
  }

  /**
   * LUNA's grid lines (fact 273) from `startTick` up to but not including `stopTick`, in tick
   * order: the cut points for `grid`, which takes the values of `context.grid` (`'bar'`,
   * `'beat'`, `'1_2'` … `'1_64'`), and `modifier`, those of `context.gridModifier`. As in LUNA,
   * the lines start again at every bar: a note grid steps from the bar line and the last step is
   * cut short at the next bar, `'beat'` is the time signature's beat (an eighth in 6/8), and
   * dotted and triplet change a note grid's step (they leave `'bar'` and `'beat'` alone).
   * `'swing'` spaces lines as `'triplet'` does, as LUNA's grid does. `'ruler'` follows LUNA's
   * zoom, so it has no lines of its own: it throws `out_of_range`, as does a span of over
   * 1,000,000 lines.
   *
   * @example
   * const ctx = session.context;
   * const cuts = timeline.gridTicks(ctx.selectionStart.value!, ctx.selectionStop.value!, '1_8');
   * // At the grid the user picked:
   * timeline.gridTicks(start, stop, ctx.grid.value as Luna.GridValue, ctx.gridModifier.value);
   */
  gridTicks(startTick: number, stopTick: number, grid: GridValue, modifier: GridModifier = 'normal'): number[] {
    requireTick(startTick, 'startTick');
    requireTick(stopTick, 'stopTick');
    const note = GRID_NOTE_TICKS[grid as keyof typeof GRID_NOTE_TICKS];
    if (grid !== 'bar' && grid !== 'beat' && note === undefined) {
      throw new UAError('out_of_range', `gridTicks(): grid ${JSON.stringify(grid)} has no lines of its own; give bar, beat or 1_2 to 1_64`);
    }
    if (!GRID_MODIFIERS.includes(modifier)) throw new UAError('out_of_range', `gridTicks(): modifier ${JSON.stringify(modifier)} is not one of ${GRID_MODIFIERS.join(', ')}`);
    const lines: number[] = [];
    if (stopTick <= startTick) return lines;
    // Dotted and triplet change only a note grid (UAGrid::GetGridTicks); swing is a triplet step
    // in LUNA as shipped (its swing pattern is behind a developer feature key).
    const step = note === undefined ? undefined : modifier === 'dotted' ? note + note / 2 : modifier === 'normal' ? note : (note * 2) / 3;
    for (let bar = this.barBeat(startTick).bar; ; bar++) {
      const barStart = this.tickAtBar(bar);
      if (barStart >= stopTick) break;
      const nextBar = this.tickAtBar(bar + 1);
      const every = grid === 'bar' ? nextBar - barStart : grid === 'beat' ? (TICKS_PER_BEAT * 4) / this.signatureAtBar(bar).d : step!;
      for (let tick = barStart; tick < nextBar && tick < stopTick; tick += every) {
        if (tick >= startTick) lines.push(Math.round(tick));
        if (lines.length > MAX_GRID_LINES) throw new UAError('out_of_range', `gridTicks(): more than ${MAX_GRID_LINES} lines; give a shorter span or a coarser grid`);
      }
    }
    return lines;
  }

  /** The time signature in effect at `bar`. */
  private signatureAtBar(bar: number): { tick: number; bar: number; n: number; d: number } {
    let sig = { tick: 0, bar: 1, n: 4, d: 4 };
    for (const s of this.sortedSignatures()) {
      if (s.bar <= bar) sig = s;
      else break;
    }
    return sig;
  }

  /** Tick at the start of `bar` (1-based). */
  tickAtBar(bar: number): number {
    const sigs = this.sortedSignatures();
    let sig = { tick: 0, bar: 1, n: 4, d: 4 };
    for (const s of sigs) {
      if (s.bar <= bar) sig = s;
      else break;
    }
    const barTicks = ((TICKS_PER_BEAT * 4) / sig.d) * sig.n;
    return sig.tick + (bar - sig.bar) * barTicks;
  }
}

/** Step of each note grid, in ticks (`UAGrid::GridNoteTicks`). */
const GRID_NOTE_TICKS = {
  '1_2': TICKS_PER_BEAT * 2,
  '1_4': TICKS_PER_BEAT,
  '1_8': TICKS_PER_BEAT / 2,
  '1_16': TICKS_PER_BEAT / 4,
  '1_32': TICKS_PER_BEAT / 8,
  '1_64': TICKS_PER_BEAT / 16,
} as const;
const GRID_MODIFIERS: readonly string[] = ['normal', 'dotted', 'triplet', 'swing'];
/** Most lines {@link Timeline.gridTicks} returns. */
const MAX_GRID_LINES = 1_000_000;

/** The musical structure of one session. */
export class Musical {
  readonly tempoMap: Collection<TempoEvent>;
  readonly timeSignatures: Collection<TimeSignature>;
  readonly keySignatures: Collection<KeySignature>;
  /** LUNA's Chord ruler. */
  readonly chords: Chords;
  readonly timeline: Timeline;
  private readyPromise: Promise<void> | undefined;

  /** @internal */
  constructor(
    private readonly client: Client,
    private readonly sessionPath: string,
    private readonly sessionUid: string,
    private readonly transaction: <T>(name: string, fn: () => Promise<T>) => Promise<T> = (_name, fn) => fn(),
  ) {
    const opts = { levels: 2, commands: false, flatvalue: true };
    this.tempoMap = new Collection<TempoEvent>(client, `${sessionPath}/tempo_map`, (p) => new TempoEvent(client, p), opts);
    this.timeSignatures = new Collection<TimeSignature>(client, `${sessionPath}/time_signatures`, (p) => new TimeSignature(client, p), opts);
    this.keySignatures = new Collection<KeySignature>(client, `${sessionPath}/key_signatures`, (p) => new KeySignature(client, p), opts);
    this.chords = new Chords(client, sessionPath, sessionUid);
    this.timeline = new Timeline(
      () => this.tempoMap.items,
      () => this.timeSignatures.items,
      (listener) => this.onMapsChange(listener),
    );
  }

  /** Follow membership of both maps and the fields the timeline reads from each row. */
  private onMapsChange(listener: () => void): Unsubscribe {
    let rows: Unsubscribe[] = [];
    const follow = () => {
      for (const u of rows) u();
      rows = [
        ...this.tempoMap.items.flatMap((t) => [t.tick, t.tempo].map((p) => p.onChange(listener))),
        ...this.timeSignatures.items.flatMap((s) => [s.tick, s.bar, s.numerator, s.denominator].map((p) => p.onChange(listener))),
      ];
    };
    const membership = () => {
      follow();
      listener();
    };
    follow();
    const offTempos = this.tempoMap.onChange(membership);
    const offSignatures = this.timeSignatures.onChange(membership);
    return () => {
      offTempos();
      offSignatures();
      for (const u of rows) u();
      rows = [];
    };
  }

  /** Load the three maps and the Chord ruler. Idempotent. */
  ready(): Promise<void> {
    this.readyPromise ??= forgetOnFailure(
      Promise.all([this.tempoMap.load(), this.timeSignatures.load(), this.keySignatures.load(), this.chords.load()]).then(() => undefined),
      (failed) => {
        if (this.readyPromise === failed) this.readyPromise = undefined;
      },
    );
    return this.readyPromise;
  }

  /**
   * BPM in effect at `tick`; see {@link Timeline.tempoAt}. Throws `unavailable` until
   * {@link ready} has loaded the tempo map, rather than assume 120.
   *
   * @example
   * await session.musical.ready();
   * session.musical.tempoAt(0);   // the session tempo
   */
  tempoAt(tick: number): number {
    return this.timeline.tempoAt(tick);
  }

  private post(command: string, payload: Record<string, unknown>): Promise<unknown> {
    return this.client.raw.post(`${this.sessionPath}/${command}`, { session_uid: this.sessionUid, ...payload });
  }

  /**
   * The tempo event in effect at `tick`: the last one at or before it, or the first when the
   * tick is before them all. `undefined` only while the map is empty or unloaded.
   *
   * @example
   * const row = session.musical.tempoEventAt(session.transport.tick);
   */
  tempoEventAt(tick: number): TempoEvent | undefined {
    const rows = [...this.tempoMap.items].filter((t) => t.tick.value !== undefined).sort((a, b) => a.tick.value! - b.tick.value!);
    let row = rows[0];
    for (const t of rows) {
      if (t.tick.value! <= tick) row = t;
      else break;
    }
    return row;
  }

  /**
   * Change the tempo in effect at `tick` to `bpm`, as LUNA's own tempo field does: it writes
   * the `tempo` of that tempo event rather than adding one (fact 95). In a single-tempo session
   * that is the session tempo. Rejects with `out_of_range` for a non-positive or non-finite
   * BPM, and `not_found` when the map has no events yet.
   *
   * @example
   * await session.musical.ready();
   * await session.musical.setTempoInEffectAt(96, session.transport.tick);
   */
  async setTempoInEffectAt(bpm: number, tick: number): Promise<void> {
    if (!Number.isFinite(bpm) || bpm <= 0) throw new UAError('out_of_range', 'setTempoInEffectAt(): bpm must be a finite number > 0');
    const row = this.tempoEventAt(tick);
    if (!row) throw new UAError('not_found', 'setTempoInEffectAt(): the tempo map has no events; await musical.ready() first');
    await row.tempo.set(bpm);
  }

  /**
   * Set the tempo at a tick with `set_tempo` (default: the session start), rewriting the tempo
   * event there or adding one (fact 286). To change the tempo in effect wherever its event is,
   * use {@link setTempoInEffectAt}.
   *
   * @example
   * await session.musical.setTempo(100, Luna.WHOLE_NOTE * 8);   // a tempo change at bar 9
   */
  setTempo(bpm: number, tick = 0): Promise<unknown> {
    return this.post('set_tempo', { tempo: bpm, tick });
  }

  deleteTempo(tick: number): Promise<unknown> {
    return this.post('delete_tempo', { tick });
  }

  /** Set the time signature from `bar` (1-based). */
  setTimeSignature(numerator: number, denominator: number, bar = 1): Promise<unknown> {
    return this.post('set_time_signature', { numerator, denominator, bar });
  }

  /**
   * Set the key from `tick` (default: the session start) and resolve to its row once it is in
   * {@link keySignatures}. LUNA keeps one key signature per tick, so one already at `tick` is
   * rewritten in place (the same row), not joined by a second (fact 113). One undo entry. `sharpsAndFlats` is 1..7 sharps, -1..-7
   * flats, 0 for C major or A minor. Rejects with `out_of_range` before anything is sent for a
   * value outside those, a non-boolean `isMinor` or a non-integer tick.
   *
   * @example
   * await session.musical.ready();
   * await session.musical.setKeySignature(-3, true);   // C minor from the start
   * session.musical.keySignatureAt(session.transport.tick)?.sharpsAndFlats.value;   // -3
   */
  async setKeySignature(sharpsAndFlats: number, isMinor: boolean, tick = 0): Promise<KeySignature> {
    requireTick(tick, 'key signature tick');
    if (!Number.isInteger(sharpsAndFlats) || sharpsAndFlats < -7 || sharpsAndFlats > 7) {
      throw new UAError('out_of_range', 'setKeySignature(): sharpsAndFlats must be an integer from -7 (flats) to 7 (sharps)');
    }
    if (typeof isMinor !== 'boolean') throw new UAError('out_of_range', 'setKeySignature(): isMinor must be a boolean');
    await this.post('set_key_signature', { tick, sharps_and_flats: sharpsAndFlats, is_minor: isMinor });
    const isIt = (k: KeySignature): boolean => k.tick.value === tick && k.sharpsAndFlats.value === sharpsAndFlats && k.isMinor.value === isMinor;
    await settle(() => this.keySignatures.items.some(isIt), 'set key signature', {
      path: this.keySignatures.path,
      refresh: () => this.keySignatures.reload(),
      flush: () => this.client.store.scheduler.flush(),
    });
    return this.keySignatures.items.find(isIt)!;
  }

  /**
   * The key signature in effect at `tick`: the last one at or before it. `undefined` when
   * none is, or the list is not loaded (`await musical.ready()` first).
   *
   * @example
   * const key = session.musical.keySignatureAt(session.transport.tick);
   * key && `${key.sharpsAndFlats.value} ${key.isMinor.value ? 'minor' : 'major'}`;
   */
  keySignatureAt(tick: number): KeySignature | undefined {
    let found: KeySignature | undefined;
    for (const k of this.keySignatures.items) {
      const at = k.tick.value;
      if (at === undefined || at > tick) continue;
      if (found === undefined || at > found.tick.value!) found = k;
    }
    return found;
  }

  /**
   * Delete the time signature that starts at `bar` and resolve once it has left
   * {@link timeSignatures}. The signatures after it keep their bar numbers and move to the
   * ticks the earlier signature now gives them, as LUNA's ruler does (fact 154). One undo
   * entry. Rejects with `not_found` when no loaded signature starts at `bar` (LUNA answers
   * success and changes nothing), and with `out_of_range` for the session's first signature,
   * which every bar is counted from.
   *
   * @example
   * await session.musical.ready();
   * await session.musical.setTimeSignature(3, 4, 9);
   * await session.musical.deleteTimeSignature(9);   // back to the signature before bar 9
   */
  async deleteTimeSignature(bar: number): Promise<void> {
    if (!Number.isInteger(bar)) throw new UAError('out_of_range', 'deleteTimeSignature(): bar must be an integer');
    const rows = [...this.timeSignatures.items].filter((s) => s.tick.value !== undefined).sort((a, b) => a.tick.value! - b.tick.value!);
    const row = rows.find((s) => s.bar.value === bar);
    if (!row) throw new UAError('not_found', `deleteTimeSignature(): no time signature starts at bar ${bar}; await musical.ready() first`);
    if (row === rows[0]) throw new UAError('out_of_range', 'deleteTimeSignature(): the first time signature cannot be deleted; set it instead');
    await this.post('delete_time_signature', { bar });
    await settle(() => !this.timeSignatures.items.some((s) => s.bar.value === bar), 'delete time signature', {
      path: this.timeSignatures.path,
      refresh: () => this.timeSignatures.reload(),
      flush: () => this.client.store.scheduler.flush(),
    });
  }

  /**
   * Delete the key signature at `tick` and resolve once it has left {@link keySignatures}.
   * One undo entry. Rejects with `out_of_range` for tick 0, the session's key, which LUNA
   * refuses to delete (change it with {@link setKeySignature}), and with `not_found` when no
   * loaded key signature is at `tick` (fact 154).
   *
   * @example
   * await session.musical.ready();
   * const key = session.musical.keySignatureAt(session.transport.tick);
   * if (key && key.tick.value !== 0) await session.musical.deleteKeySignature(key.tick.value!);
   */
  async deleteKeySignature(tick: number): Promise<void> {
    requireTick(tick, 'key signature tick');
    if (tick === 0) throw new UAError('out_of_range', 'deleteKeySignature(): the key at tick 0 cannot be deleted; set it instead');
    if (!this.keySignatures.items.some((k) => k.tick.value === tick)) throw new UAError('not_found', `deleteKeySignature(): no key signature at tick ${tick}; await musical.ready() first`);
    await this.post('delete_key_signature', { tick });
    await settle(() => !this.keySignatures.items.some((k) => k.tick.value === tick), 'delete key signature', {
      path: this.keySignatures.path,
      refresh: () => this.keySignatures.reload(),
      flush: () => this.client.store.scheduler.flush(),
    });
  }

  /** Move bar one to `tick`. */
  setBarOne(tick: number): Promise<unknown> {
    return this.post('set_bar_one', { tick });
  }

  private settleChords(done: () => boolean, what: string): Promise<void> {
    return settle(done, what, {
      path: this.chords.path,
      refresh: () => this.chords.reload(),
      flush: () => this.client.store.scheduler.flush(),
    });
  }

  private hasChord(tick: number, name: string, fresh: (c: Chord) => boolean = () => true): boolean {
    const wanted = normalizeChordName(name);
    return this.chords.items.some((c) => c.location.value === tick && c.name.value === wanted && fresh(c));
  }

  /**
   * Add a chord to the Chord ruler at `tick` and resolve to it once it is in {@link chords}.
   * A chord already at `tick` is replaced, as in LUNA (fact 100). One undo entry.
   *
   * @example
   * const chord = await session.musical.addChord(Luna.WHOLE_NOTE * 4, 'Am7');
   */
  async addChord(tick: number, name: string): Promise<Chord> {
    requireTick(tick, 'chord tick');
    if (typeof name !== 'string' || name.trim() === '') throw new UAError('out_of_range', 'chord name must be a non-empty chord name');
    const before = new Set(this.chords.items.map((c) => c.id));
    await this.post('set_chord', { location: tick, name });
    const fresh = (c: Chord): boolean => !before.has(c.id);
    await this.settleChords(() => this.hasChord(tick, name, fresh), 'add chord');
    return this.chords.items.find((c) => c.location.value === tick && fresh(c))!;
  }

  /**
   * Write a chord progression as one undo entry. Each chord replaces any chord at its tick.
   * With `replaceRange: [start, stop]`, every other chord from `start` up to (not including)
   * `stop` is deleted first, so the span holds exactly the progression. Chords already on the
   * ruler as asked are not rewritten, and a call that changes nothing makes no undo entry.
   * Resolves once {@link chords} shows the result.
   *
   * @example
   * const bar = Luna.WHOLE_NOTE;
   * await session.musical.setChords(
   *   ['C', 'Am', 'F', 'G'].map((name, i) => ({ tick: i * bar, name })),
   *   { replaceRange: [0, 4 * bar] },
   * );
   */
  async setChords(chords: readonly ChordSpec[], options: { replaceRange?: [number, number]; undoName?: string } = {}): Promise<void> {
    checkChordSpecs(chords);
    const range = options.replaceRange;
    if (range) {
      requireTick(range[0], 'replaceRange start');
      requireTick(range[1], 'replaceRange stop');
    }
    const ticks = new Set(chords.map((c) => c.tick));
    const inRange = (c: Chord): boolean => range !== undefined && (c.location.value ?? 0) >= range[0] && (c.location.value ?? 0) < range[1];
    const stale = this.chords.items.filter((c) => inRange(c) && !ticks.has(c.location.value ?? 0));
    const staleIds = new Set(stale.map((c) => c.id));
    // A chord already on the ruler as asked is left alone rather than replaced by a copy.
    const writes = chords.filter((c) => !this.hasChord(c.tick, c.name));
    if (stale.length === 0 && writes.length === 0) return;
    await this.transaction(options.undoName ?? 'Set Chords', async () => {
      for (const c of stale) await this.post('delete_chord', { rowid: c.rowid.value ?? Number(c.id) });
      for (const c of writes) await this.post('set_chord', { location: c.tick, name: c.name });
    });
    await this.settleChords(
      () => chords.every((c) => this.hasChord(c.tick, c.name)) && !this.chords.items.some((c) => staleIds.has(c.id)),
      'set chords',
    );
  }

  /**
   * Delete every chord on the ruler as one undo entry ("Clear Chords").
   *
   * @example await session.musical.clearChords();
   */
  async clearChords(): Promise<void> {
    await this.post('delete_chord', { all: true });
    await this.settleChords(() => this.chords.items.length === 0, 'clear chords');
  }

  /** @internal */
  dispose(): void {
    this.chords.dispose();
    this.tempoMap.dispose();
    this.timeSignatures.dispose();
    this.keySignatures.dispose();
  }
}
