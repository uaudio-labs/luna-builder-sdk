/**
 * The `meters` folder of an effect slot: one {@link Meter} per meter of the plugin in the slot,
 * by the engine's meter id. Values are the plugin's own numbers, not LUNA's 0..1 taper: a
 * tuner's cents can be negative, a note number is above 1 (fact 288).
 *
 * LUNA leaves meters out of a session's subscription (fact 262), so the list has a subscription
 * of its own: the first use of the list (any of `load`, `reload`, `watch`, `items`, `byId`, `get`,
 * `onChange`, `onAnyChange`) subscribes to the folder, which LUNA then tells of every meter a
 * plugin adds or removes, and reads it once (fact 289). From then on the list follows the slot's
 * plugin through a load, swap, clear, undo or redo: meters that went are disposed, with their
 * listeners; new ones are listed; `onChange` fires. The subscription carries no levels.
 *
 * Each meter subscribes only while it has a listener or was just read (see {@link Meter}), so
 * meters a page does not watch cost nothing. `onAnyChange` with `props: ['level']` (or `peak`,
 * `clip`) puts a listener on every meter, so it subscribes all of them, and LUNA sends each one's
 * changes every meter tick (fact 288); a channel strip has dozens. That suits a page that shows
 * every meter. To show one, follow it by id, as `Effect.meters` shows.
 *
 * @example
 * const slot = track.effects.byId('effect_0')!;
 * await slot.meters.load();
 * slot.meters.items.map((m) => `${m.id} ${m.name.value}: ${m.value}`);
 */
import type { Client } from '../client/client';
import type { Unsubscribe } from '../wire/port';
import { Collection } from './collection';
import { Meter } from './meter';

export class Meters extends Collection<Meter> {
  /** The folder subscription of the first use. Cleared if its read fails, so the next use makes it again. */
  private folderWatch: { ready: Promise<void>; release: Unsubscribe } | undefined;
  private stopResubscribe: Unsubscribe | undefined;
  private released = false;
  /** Meters already subscribed again since they were first listed. */
  private readonly revived = new WeakSet<Meter>();

  /** @internal */
  constructor(client: Client, path: string) {
    super(client, path, (childPath) => new Meter(client, childPath), { levels: 2, commands: false, flatvalue: true });
  }

  /**
   * @internal A meter id that goes and comes back within one flush (a swap between plugins with
   * the same meter ids) is a new Meter; a meter the list drops is forgotten in the store, so one
   * added later at that id is read again (fact 289).
   */
  protected override get renewsMembers(): boolean {
    return true;
  }

  override get items(): readonly Meter[] {
    this.firstUse();
    return super.items;
  }

  override byId(id: string): Meter | undefined {
    this.firstUse();
    return super.byId(id);
  }

  override async load(): Promise<void> {
    this.firstUse();
    await super.load();
    this.resubscribeAll();
  }

  override async reload(): Promise<void> {
    // A first use reads the folder already; a second read now would bring the same.
    await (this.firstUse() ?? super.reload());
    this.resubscribeAll();
  }

  override watch(options: { recursive?: boolean } = {}): ReturnType<Collection<Meter>['watch']> {
    this.firstUse();
    return super.watch(options);
  }

  /** @internal Release the folder subscription with the members. */
  override dispose(): void {
    this.released = true;
    this.stopResubscribe?.();
    this.stopResubscribe = undefined;
    this.folderWatch?.release();
    this.folderWatch = undefined;
    super.dispose();
  }

  override onChange(listener: () => void): Unsubscribe {
    this.firstUse();
    return super.onChange(listener);
  }

  /**
   * The meter with this id. A handle even before the folder is listed: the list adopts this same
   * instance when it lists the meter, and disposes it if the plugin goes. Its props read
   * `undefined` until then. A held handle goes quiet once its plugin goes, and a swap to a plugin
   * with the same meter ids lists a new `Meter` (fact 289): to follow a meter across plugin
   * changes, rebind on the list's `onChange`, as `Effect.meters` shows.
   *
   * @example
   * const note = slot.meters.get('curnote');
   * const stop = note.onChange(() => show(note.value));
   */
  get(id: string): Meter {
    this.firstUse();
    return this.member(id);
  }

  /**
   * The first use: subscribe to the folder (plain, so no levels) and read it, as `ready()`'s read
   * may be stale; and subscribe each meter again whenever the list changes, as a meter subscribed
   * before it existed stays silent (fact 289). Returns the folder read when this call started it.
   * A failed read drops the subscription (`Store.watch` lets go of it), so the next use, a retried
   * `load()` say, subscribes again. Nothing after `dispose()`.
   */
  private firstUse(): Promise<void> | undefined {
    if (this.folderWatch || this.released) return undefined;
    this.stopResubscribe ??= super.onChange(() => this.resubscribeAll());
    const w = super.watch();
    this.folderWatch = w;
    w.ready.then(
      () => this.resubscribeAll(),
      () => {
        if (this.folderWatch === w) this.folderWatch = undefined;
      },
    );
    return w.ready;
  }

  /**
   * A subscription sent before a meter's node existed is dead (fact 289): make it again, once,
   * the first time the meter is listed. Meters subscribed after that are live already.
   */
  private resubscribeAll(): void {
    for (const m of super.items) {
      if (this.revived.has(m)) continue;
      this.revived.add(m);
      m.resubscribe();
    }
  }
}
