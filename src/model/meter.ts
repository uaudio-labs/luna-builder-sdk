/**
 * A meter: a track's or bus's level meter (`.../meters/level`), or one of a plugin's meters
 * (`<slot>/meters/<id>`, listed by {@link Effect.meters}). Arrays have one entry per stream
 * (1 mono, 2 stereo). A track or bus level is LUNA's 0..1 taper; a plugin meter carries the
 * plugin's own number, which can be negative or above 1 (fact 288). The SDK converts neither.
 *
 * LUNA sends a meter only to pages that subscribe to it, not with the rest of the session
 * (fact 262), and a meter changes many times a second, so the meter subscribes only while it is
 * used and unsubscribes when it no longer is. It is used while it has a listener, on the meter
 * (`meter.onChange`) or on `level`, `peak` or `clip`, and for {@link Meter.READ_LEASE_MS} after
 * its `level`, `peak` or `clip` value is read: a frame loop that reads the level every frame
 * keeps its meter current without a listener. The first read after a pause returns the last
 * value the page had; the next push brings the current one.
 *
 * @example
 * const stop = track.meter.onChange(() => draw(track.meter.level.value ?? []));
 * // later
 * stop();
 */
import type { Client } from '../client/client';
import type { Prop } from '../store/prop';
import type { Unsubscribe } from '../wire/port';
import { Node } from './node';

export class Meter extends Node {
  /**
   * How long reading a meter's `level`, `peak` or `clip` keeps it subscribed with no listener,
   * in milliseconds. Each read extends it.
   */
  static readonly READ_LEASE_MS = 2000;

  /** Current level per stream: 0..1 for a track or bus, the plugin's raw number for a plugin meter (fact 288). */
  readonly level: Prop<number[]>;
  /** Held peak per stream: 0..1 for a track or bus, the plugin's raw number for a plugin meter. */
  readonly peak: Prop<number[]>;
  /** Clip indicator per stream (0/1). */
  readonly clip: Prop<number[]>;
  readonly enabled: Prop<boolean>;
  readonly numStreams: Prop<number>;
  /** Display name from the engine (`'Input Meter'`). */
  readonly name: Prop<string>;
  /** Units text; often `''`. */
  readonly units: Prop<string>;

  /** The unwrapped level cell, for `onChange`, `streams` and `max` (which must not extend the lease). */
  private readonly levelCell: Prop<number[]>;
  /** Listeners on the meter or its streaming props. */
  private listeners = 0;
  private unwatch: Unsubscribe | undefined;
  /** When `level`, `peak` or `clip` was last read with no listener. */
  private lastRead = 0;
  private leaseTimer: ReturnType<typeof setTimeout> | undefined;

  /** @internal */
  constructor(client: Client, path: string) {
    super(client, path);
    this.levelCell = this.prop<number[]>('level');
    this.level = this.used(this.levelCell);
    this.peak = this.used(this.prop<number[]>('peak'));
    this.clip = this.used(this.prop<number[]>('clip'));
    this.enabled = this.prop<boolean>('enabled');
    this.numStreams = this.prop<number>('num_streams');
    this.name = this.prop<string>('name');
    this.units = this.prop<string>('units');
  }

  /** Streams metered: `num_streams` once read, else the length of the level array, at least 1. */
  get streams(): number {
    const n = this.numStreams.value;
    return typeof n === 'number' && n > 0 ? n : Math.max(1, this.levelCell.value?.length ?? 0);
  }

  /**
   * Stream 0's level as the engine sends it: LUNA's 0..1 taper for a track or bus (the left
   * channel of a stereo one; use {@link max} there), the plugin's own raw number for a plugin
   * meter (fact 288). `undefined` until known. Reading it leases the meter, as `max` does. A
   * plugin meter with more than one stream has the others in `level.value`.
   *
   * @example
   * const cents = slot.meters.get('devcents');
   * cents.onChange(() => (label.textContent = `${cents.value?.toFixed(1)} cents`));
   */
  get value(): number | undefined {
    this.read();
    return this.levelCell.value?.[0];
  }

  /**
   * The highest current level across streams: one number for a single bar. 0..1 for a track
   * or bus.
   *
   * @example
   * track.meter.onChange(() => (bar.style.height = `${track.meter.max * 100}%`));
   */
  get max(): number {
    this.read();
    const levels = this.levelCell.value ?? [];
    return levels.length ? Math.max(...levels) : 0;
  }

  /** Called on every meter push while subscribed. */
  onChange(listener: () => void): Unsubscribe {
    const release = this.hold();
    const unsub = this.levelCell.onChange(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      unsub();
      release();
    };
  }

  /**
   * @internal If subscribed, drop the subscription and make it again. LUNA refuses a
   * subscription whose node does not exist yet, so one sent before a plugin's meter appeared
   * stays silent (fact 289); {@link Meters} calls this once, the first time a meter is listed.
   */
  resubscribe(): void {
    if (!this.unwatch || this.disposed) return;
    this.unwatch();
    this.unwatch = undefined;
    this.subscribe();
  }

  protected override release(): void {
    this.stopLease();
    this.unwatch?.();
    this.unwatch = undefined;
    this.listeners = 0;
  }

  /** `prop`, with a listener holding the subscription and a read leasing it. */
  private used<T>(prop: Prop<T>): Prop<T> {
    const meter = this;
    return {
      get value() {
        meter.read();
        return prop.value;
      },
      onChange(listener: () => void): Unsubscribe {
        const release = meter.hold();
        const unsub = prop.onChange(listener);
        let active = true;
        return () => {
          if (!active) return;
          active = false;
          unsub();
          release();
        };
      },
    };
  }

  /** Count a listener; the first subscribes. Returns its release. */
  private hold(): () => void {
    this.listeners++;
    this.subscribe();
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      if (--this.listeners === 0 && this.leaseTimer === undefined) this.unsubscribe();
    };
  }

  /** A read with no listener: subscribe, and keep it for READ_LEASE_MS after the last read. */
  private read(): void {
    if (this.listeners > 0 || this.disposed) return;
    this.lastRead = Date.now();
    this.subscribe();
    if (this.leaseTimer === undefined) this.scheduleLease(Meter.READ_LEASE_MS);
  }

  private scheduleLease(ms: number): void {
    this.leaseTimer = setTimeout(() => {
      this.leaseTimer = undefined;
      const left = this.lastRead + Meter.READ_LEASE_MS - Date.now();
      if (left > 0) this.scheduleLease(left);
      else if (this.listeners === 0) this.unsubscribe();
    }, ms);
    // A lease must not keep a Node process alive (tests, CLI).
    (this.leaseTimer as { unref?: () => void }).unref?.();
  }

  private stopLease(): void {
    if (this.leaseTimer !== undefined) clearTimeout(this.leaseTimer);
    this.leaseTimer = undefined;
  }

  private subscribe(): void {
    if (this.unwatch) return;
    this.unwatch = this.client.store.watch(this.path, { load: { flatvalue: true, commands: false, children: false } }).release;
  }

  private unsubscribe(): void {
    this.stopLease();
    this.unwatch?.();
    this.unwatch = undefined;
  }
}
