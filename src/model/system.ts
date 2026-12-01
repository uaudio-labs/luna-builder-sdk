/**
 * Engine-wide nodes outside any session: audio drivers, hardware devices, preferences,
 * renders and jobs. Thin typed views; use `property()` for anything not named here.
 */
import { PreferenceContext } from './preference-context';
import type { Client } from '../client/client';
import { UAError } from '../wire/errors';
import type { Unsubscribe } from '../wire/port';
import { derived, type Prop } from '../store/prop';
import { Collection } from './collection';
import { Node } from './node';
import { DeviceInputs, DeviceOutputs } from './devices';
import { isTerminalJobStatus, jobOutcome, jobTracker, type JobResult, type JobSnapshot } from './jobs';

export interface AudioDeviceInfo {
  id: string;
  name: string;
  type: string;
  manufacture?: string;
  transport?: string;
  num_inputs: number;
  num_outputs: number;
  input_names?: string[] | string;
  output_names?: string[] | string;
  is_system_input?: boolean;
  is_system_output?: boolean;
}

/** `/drivers`: what audio hardware the engine sees. */
export class Drivers extends Node {
  readonly connected: Prop<AudioDeviceInfo[]>;
  readonly unsupported: Prop<AudioDeviceInfo[]>;
  readonly sampleRates: Prop<number[]>;

  /** @internal */
  constructor(client: Client) {
    super(client, '/drivers');
    this.connected = this.prop<AudioDeviceInfo[]>('connected');
    this.unsupported = this.prop<AudioDeviceInfo[]>('unsupported');
    this.sampleRates = this.prop<number[]>('sample_rates');
  }
}

/** A device input a track can record from, as {@link Client.audioInputs} lists it. */
export interface AudioInput {
  /** What a track's `inputNodeUid` is set to. */
  readonly uid: string;
  readonly name: string;
  /** `mono` or `stereo`. */
  readonly stemFormat: string;
  /** The device this input belongs to, e.g. `BuiltInMicrophoneDevice`. */
  readonly deviceId: string;
  /** True when another track already records from it. */
  readonly inUse: boolean;
}

/** `/devices/<uid>`: a hardware or virtual device with its own tracks, buses, inputs, outputs. */
export class Device extends Node {
  readonly name: Prop<string>;
  readonly deviceType: Prop<string>;
  readonly online: Prop<boolean>;
  readonly sampleRate: Prop<number>;
  readonly clockSource: Prop<string>;
  /**
   * The device's audio inputs, live (fact 185). `inputs.watch()` follows hotplug, `in_use` and
   * analysis results.
   *
   * @example
   * const w = device.inputs.watch();
   * await w.ready;
   * device.inputs.items.map((i) => i.name.value);
   */
  readonly inputs: DeviceInputs;
  /**
   * The device's audio outputs (fact 189).
   *
   * @example
   * await device.outputs.load();
   * device.outputs.items.map((o) => [o.name.value, o.stemFormat.value]);
   */
  readonly outputs: DeviceOutputs;

  /** @internal */
  constructor(client: Client, path: string) {
    super(client, path);
    this.inputs = new DeviceInputs(client, path);
    this.outputs = new DeviceOutputs(client, path);
    this.name = this.prop<string>('name');
    this.deviceType = this.prop<string>('device_type');
    this.online = this.prop<boolean>('online');
    this.sampleRate = this.prop<number>('sample_rate');
    this.clockSource = this.prop<string>('clock_source');
  }

  protected override release(): void {
    this.inputs.dispose();
    this.outputs.dispose();
  }
}

export class Devices extends Collection<Device> {
  /** @internal */
  constructor(client: Client) {
    super(client, '/devices', (p) => new Device(client, p), { levels: 2, commands: false, flatvalue: true });
  }
}

/** The uid of LUNA's own device under `/devices`, which holds its MIDI devices (fact 123). */
export const LUNA_DEVICE_UID = 'd37e009d693549a0b6ab1da3fad05443';

/** Names of the two entries LUNA lists beside the real MIDI devices (fact 123). */
const PSEUDO_MIDI_DEVICES = new Set(['All', 'None']);

/**
 * `/devices/<LUNA>/midi/<uid>/input_ports/<n>` or `output_ports/<n>`: one of a MIDI device's
 * ports. `uid` is the engine node MIDI from the device (an input port) or to it (an output
 * port) passes through (fact 123).
 *
 * @example
 * await luna.midiDevices.load();
 * const volt = luna.midiDevices.items.find((d) => d.name.value === 'Volt 876');
 * console.log(volt?.outputPort?.uid.value);
 */
export class MidiPort extends Node {
  readonly uid: Prop<string>;

  /** @internal */
  constructor(client: Client, path: string) {
    super(client, path);
    this.uid = this.prop<string>('uid');
  }

  /** True for a port that sends to the device, false for one that receives from it. */
  get isOutput(): boolean {
    return this.path.includes('/output_ports/');
  }
}

/**
 * `/devices/<LUNA>/midi/<uid>`: a MIDI device LUNA sees, as its MIDI settings list it. Besides
 * the real devices, LUNA lists `All` and `None`, whose settings read `null`; `isPhysical` is
 * false for those two (fact 123).
 *
 * @example
 * await luna.midiDevices.load();
 * for (const d of luna.midiDevices.items.filter((d) => d.isPhysical)) {
 *   console.log(d.name.value, d.midiDeviceType.value);
 * }
 */
export class MidiDevice extends Node {
  readonly name: Prop<string>;
  /** `normal` for a plain MIDI device; `null` for `All` and `None`. */
  readonly midiDeviceType: Prop<string | null>;
  readonly midiDeviceMode: Prop<string | null>;
  /** Milliseconds LUNA shifts MIDI sent to this device. */
  readonly outputLateness: Prop<number | null>;
  readonly midiClockGenerationEnabled: Prop<boolean | null>;
  /** For example `song1`. */
  readonly midiClockGenerationMode: Prop<string | null>;
  readonly midiClockGenerationOffsetMs: Prop<number | null>;
  /** `[status, data1, data2]` of the last note LUNA received from it; `[255, 255, 255]` before any. */
  readonly lastMidiNote: Prop<number[]>;
  /** `[status, data1, data2]` of the last controller LUNA received from it; `[255, 255, 255]` before any. */
  readonly lastMidiControl: Prop<number[]>;
  /**
   * Ports that receive MIDI from the device. `All` and `None` have one too. Empty on a LUNA
   * that does not publish ports (fact 123).
   */
  readonly inputPorts: Collection<MidiPort>;
  /** Ports that send MIDI to the device; empty for a device with no MIDI out (fact 123). */
  readonly outputPorts: Collection<MidiPort>;

  /** @internal */
  constructor(client: Client, path: string) {
    super(client, path);
    this.name = this.prop<string>('name');
    this.midiDeviceType = this.prop<string | null>('midi_device_type');
    this.midiDeviceMode = this.prop<string | null>('midi_device_mode');
    this.outputLateness = this.prop<number | null>('output_lateness');
    this.midiClockGenerationEnabled = this.prop<boolean | null>('midi_clock_generation_enabled');
    this.midiClockGenerationMode = this.prop<string | null>('midi_clock_generation_mode');
    this.midiClockGenerationOffsetMs = this.prop<number | null>('midi_clock_generation_offset_ms');
    this.lastMidiNote = this.prop<number[]>('last_midi_note');
    this.lastMidiControl = this.prop<number[]>('last_midi_control');
    const portOptions = { levels: 2, commands: false, flatvalue: true } as const;
    this.inputPorts = new Collection<MidiPort>(client, `${path}/input_ports`, (p) => new MidiPort(client, p), portOptions);
    this.outputPorts = new Collection<MidiPort>(client, `${path}/output_ports`, (p) => new MidiPort(client, p), portOptions);
  }

  /** The device's first input port. LUNA gives a device at most one. */
  get inputPort(): MidiPort | undefined {
    return this.inputPorts.items[0];
  }

  /** The device's first output port, or `undefined` when it has no MIDI out. */
  get outputPort(): MidiPort | undefined {
    return this.outputPorts.items[0];
  }

  protected override release(): void {
    this.inputPorts.dispose();
    this.outputPorts.dispose();
  }

  /** False for LUNA's `All` and `None` entries, true for a device that exists. */
  get isPhysical(): boolean {
    const name = this.name.value;
    return name !== undefined && !PSEUDO_MIDI_DEVICES.has(name);
  }
}

/**
 * `/devices/<LUNA>/midi`: the MIDI devices LUNA sees. The folder is outside any session, so
 * `watch()` it to follow devices plugged in or removed (fact 34).
 *
 * @example
 * const w = luna.midiDevices.watch();
 * await w.ready;
 * luna.midiDevices.onChange(() => draw(luna.midiDevices.items.filter((d) => d.isPhysical)));
 */
export class MidiDevices extends Collection<MidiDevice> {
  /** @internal */
  constructor(client: Client) {
    // levels 4 reaches each device's `input_ports/<n>` and `output_ports/<n>` and their uids.
    super(client, `/devices/${LUNA_DEVICE_UID}/midi`, (p) => new MidiDevice(client, p), { levels: 4, commands: false, flatvalue: true });
  }

  /**
   * Called when a device is added or removed, and also when a device's name or ports arrive
   * or change. A device that comes online is announced before its name and ports (fact 123),
   * so a listener that needs `inputPort` or `outputPort` would otherwise miss it.
   *
   * @example
   * luna.midiDevices.onChange(() => {
   *   const inputs = luna.midiDevices.items.filter((d) => d.isPhysical && d.inputPort);
   *   draw(inputs);
   * });
   */
  override onChange(listener: () => void): Unsubscribe {
    const perDevice = new Map<MidiDevice, Unsubscribe[]>();
    const follow = (): void => {
      const current = new Set(this.items);
      for (const [device, offs] of perDevice) {
        if (current.has(device)) continue;
        for (const off of offs) off();
        perDevice.delete(device);
      }
      for (const device of current) {
        if (perDevice.has(device)) continue;
        perDevice.set(device, [device.name.onChange(listener), device.inputPorts.onChange(listener), device.outputPorts.onChange(listener)]);
      }
    };
    const offMembers = super.onChange(() => {
      follow();
      listener();
    });
    follow();
    return () => {
      offMembers();
      for (const offs of perDevice.values()) for (const off of offs) off();
      perDevice.clear();
    };
  }
}

/** `/preferences`: engine preferences as writable properties by name. */
export class Preferences extends Node {
  readonly ioBufferSize: Prop<number>;
  readonly playFromStopLocation: Prop<boolean>;
  readonly recordMute: Prop<boolean>;
  readonly metronomeSound: Prop<string>;
  readonly metronomeSounds: Prop<string[]>;

  /** @internal */
  constructor(client: Client) {
    super(client, '/preferences');
    this.ioBufferSize = this.writableProp<number>('io_buffer_size');
    this.playFromStopLocation = this.writableProp<boolean>('play_from_stop_location');
    this.recordMute = this.writableProp<boolean>('record_mute');
    this.metronomeSound = this.writableProp<string>('metronome_sound');
    this.metronomeSounds = this.prop<string[]>('metronome_sounds');
  }

  /**
   * The preferences under context `name`: JSON values kept on this computer across sessions
   * and launches (fact 232). Contexts are shared and unprotected: any Add On, and LUNA itself,
   * can read and write any of them, so pick a name nobody else will (such as your Add On's
   * id) and keep secrets in `luna.secrets` instead.
   *
   * @example
   * const prefs = luna.preferences.context('com.example.my-add-on');
   * await prefs.set('lastTemplate', template.uid);
   */
  context(name: string): PreferenceContext {
    return new PreferenceContext(this.client, name);
  }
}

/**
 * `/renders/<uid>`: a bounce or an export. `state` runs `created` -> `running` ->
 * `completed` | `aborted`, and LUNA drops the node shortly after it settles, so latch
 * anything you still need rather than reading it later (fact 44).
 *
 * @example
 * const { render } = await session.bounce({ channelUids: [track.id] });
 * render.progress.onChange(() => (bar.value = render.progress.value ?? 0));
 * await render.done();
 */
export class Render extends Node {
  readonly state: Prop<string>;
  /** 0..100, as the engine reports it. {@link progress} is the 0..1 view. */
  readonly percentComplete: Prop<number>;
  readonly errorMessage: Prop<string | null>;
  readonly name: Prop<string>;
  readonly renderType: Prop<string>;
  /** Seconds left, as the engine estimates it; absent for an offline render. */
  readonly timeRemaining: Prop<number | undefined>;
  /** True for an offline (faster than real time) render, which reports no time remaining. */
  readonly isOffline: Prop<boolean>;
  readonly totalSamples: Prop<number | undefined>;
  /** 0..1, ready for a `<progress>` element. */
  readonly progress: Prop<number>;
  /** How the render ended, once {@link follow} saw it: kept after LUNA drops the node (fact 44). */
  private ended: { state: string; error: string | null } | undefined;
  private stopFollowing: (() => void) | undefined;

  /** @internal */
  constructor(client: Client, path: string) {
    super(client, path);
    this.state = this.prop<string>('state');
    this.percentComplete = this.prop<number>('percent_complete');
    this.errorMessage = this.prop<string | null>('error_message');
    this.name = this.prop<string>('name');
    this.renderType = this.prop<string>('type');
    this.timeRemaining = this.prop<number | undefined>('time_remaining');
    this.isOffline = this.prop<boolean>('render_is_offline');
    this.totalSamples = this.prop<number | undefined>('total_samples');
    this.progress = derived([this.percentComplete], () => (this.percentComplete.value ?? 0) / 100);
  }

  /** `completed`, `aborted` or `failed`: nothing more will happen. */
  get isTerminal(): boolean {
    const s = this.state.value;
    return s === 'completed' || s === 'aborted' || s === 'failed';
  }

  /**
   * @internal Follow `/renders` from now until this render ends, and keep how it ended, so
   * {@link done} still knows after LUNA drops a short render's node (fact 44). `session.bounce()`,
   * `bounceMain()` and `exportMain()` call it before the render can finish.
   */
  async follow(): Promise<void> {
    if (this.stopFollowing || this.ended) return;
    const watch = this.client.store.watch('/renders', { recursive: true, load: false });
    const terminal = new Set(['completed', 'aborted', 'failed']);
    let error: string | null = null;
    const off = this.client.store.onEvent((e) => {
      if (e.path === `${this.path}/error_message` && typeof e.data === 'string') error = e.data;
      if (e.path === `${this.path}/state` && typeof e.data === 'string' && terminal.has(e.data)) {
        this.ended ??= { state: e.data, error: error ?? this.errorMessage.value ?? null };
        queueMicrotask(() => this.stopFollowing?.());
      }
      if (e.operation === 'removed' && (e.path === this.path || e.path === '/renders')) queueMicrotask(() => this.stopFollowing?.());
    }) as () => void;
    const timer = setTimeout(() => this.stopFollowing?.(), 60 * 60_000);
    (timer as { unref?: () => void }).unref?.();
    this.stopFollowing = () => {
      clearTimeout(timer);
      off();
      watch.release();
      this.stopFollowing = undefined;
    };
    await watch.ready;
  }

  /**
   * Resolve when the render completes; reject when it is aborted, fails, or the engine
   * removes the node before it was seen to finish. A render from `session.bounce()`,
   * `bounceMain()` or `exportMain()` is followed from its start, so even a short one that LUNA
   * drops at once (fact 44) resolves; one found another way (`luna.renders`) is followed only
   * from this call, and can still reject with `removed` though its output was written.
   *
   * @example
   * const { render } = await session.bounceMain({ outputPath, range });
   * await render.done();
   */
  done(timeoutMs = 10 * 60_000): Promise<void> {
    const ended = this.ended;
    if (ended) {
      if (ended.state === 'completed') return Promise.resolve();
      return Promise.reject(new UAError(ended.state, `render ${this.name.value ?? this.id} ${ended.state}${ended.error ? `: ${ended.error}` : ''}`, { path: this.path }));
    }
    // Pushes only reach subscribed paths (fact 34), and nothing else here necessarily
    // watches `/renders`, so this owns a subscription for as long as it waits. Recursive,
    // because it needs both this node's `state` and its removal from the folder.
    const watch = this.client.store.watch('/renders', { recursive: true, load: false });
    return new Promise<void>((resolve, reject) => {
      let finish = (): void => undefined;
      const settle = (): boolean => {
        const s = this.state.value;
        if (s === 'completed') {
          finish();
          resolve();
          return true;
        }
        if (s === 'aborted' || s === 'failed') {
          finish();
          reject(new UAError(s, `render ${this.name.value ?? this.id} ${s}${this.errorMessage.value ? `: ${this.errorMessage.value}` : ''}`, { path: this.path }));
          return true;
        }
        return false;
      };
      const timer = setTimeout(() => {
        finish();
        reject(new UAError('no_effect', `render ${this.id} did not settle within ${timeoutMs} ms`, { path: this.path }));
      }, timeoutMs);
      const offState = this.state.onChange(() => settle());
      // The node going away is the other way a render ends.
      const renders = this.client.store.children('/renders');
      const offChildren = renders.onChange(() => {
        if (settle()) return;
        if (!(renders.value ?? []).includes(this.id)) {
          finish();
          // Seen to end by follow() before the node went (fact 44).
          if (this.ended?.state === 'completed') return resolve();
          if (this.ended) return reject(new UAError(this.ended.state, `render ${this.name.value ?? this.id} ${this.ended.state}${this.ended.error ? `: ${this.ended.error}` : ''}`, { path: this.path }));
          reject(new UAError('removed', `render ${this.id} was removed before it was seen to finish`, { path: this.path }));
        }
      });
      finish = () => {
        clearTimeout(timer);
        offState();
        offChildren();
        watch.release();
      };
      settle();
    });
  }

  abort(): Promise<unknown> {
    return this.wire.post('/renders/abort', { uid: this.id });
  }

  delete(): Promise<unknown> {
    return this.wire.post('/renders/delete', { uid: this.id });
  }
}

export class Renders extends Collection<Render> {
  /** @internal */
  constructor(client: Client) {
    super(client, '/renders', (p) => new Render(client, p), { levels: 2, commands: false, flatvalue: true });
  }
}

/**
 * `/jobs/<uid>`: long-running engine jobs (lyric transcription, chord extraction, ...).
 * `percentComplete` is 0..100. LUNA publishes the terminal status and removes the node in the
 * same turn (fact 200); {@link done} latches the ending for you. Only `cancel()` exists; there
 * is no delete. A job you launch yourself is easier to follow through the `Luna.JobRun` its
 * command returns (`session.musical.chords.detect()`, `session.lyrics.transcribe()`).
 *
 * @example
 * await luna.jobs.load();
 * const job = luna.jobs.items.find((j) => j.jobType.value === 'lyric_transcription');
 * if (job) console.log((await job.done()).status);
 */
export class Job extends Node {
  readonly uid: Prop<string>;
  /** Nil uuid (32 zeros) when the job belongs to no session. */
  readonly sessionUid: Prop<string>;
  readonly jobType: Prop<string>;
  /** `queued | running | canceling | completed | failed | canceled`. */
  readonly status: Prop<string>;
  readonly stage: Prop<string>;
  readonly error: Prop<string>;
  readonly warning: Prop<string>;
  /** Track uid the job targets, when any. */
  readonly targetUid: Prop<string | undefined>;
  readonly cancellable: Prop<boolean>;
  readonly percentComplete: Prop<number>;

  /** @internal */
  constructor(client: Client, path: string) {
    super(client, path);
    this.uid = this.prop<string>('uid');
    this.sessionUid = this.prop<string>('session_uid');
    this.jobType = this.prop<string>('job_type');
    this.status = this.prop<string>('status');
    this.stage = this.prop<string>('stage');
    this.error = this.prop<string>('error');
    this.warning = this.prop<string>('warning');
    this.targetUid = this.prop<string | undefined>('target_uid');
    this.cancellable = this.prop<boolean>('cancellable');
    this.percentComplete = this.prop<number>('percent_complete');
  }

  get isTerminal(): boolean {
    const s = this.status.value;
    return s === 'completed' || s === 'failed' || s === 'canceled';
  }

  /**
   * Resolve with the job's last snapshot when it completes (`empty: true` when LUNA found
   * nothing, `job.no_result`); reject with a `UAError` whose code is the job's error, or
   * `canceled`, `removed` (dropped without an ending) or `timeout`, as every SDK wait that runs
   * out of time rejects (`Luna.RequestTimeout` carries the same code). The ending is
   * latched as it arrives, so this answers even after LUNA removed the node, provided the
   * SDK was watching `/jobs` when the job ended (fact 200).
   *
   * @example
   * const result = await job.done();
   * if (result.empty) console.log('nothing found');
   */
  done(timeoutMs = 30 * 60_000): Promise<JobResult> {
    const tracker = jobTracker(this.client);
    const settledEarly = tracker.ended(this.id);
    if (settledEarly) return outcomeOf(settledEarly);
    const release = tracker.acquire();
    return new Promise<JobResult>((resolve, reject) => {
      let finished = false;
      const finish = (job: JobSnapshot | undefined, removed: boolean, error?: UAError): void => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        off();
        release();
        if (error) return reject(error);
        if (job && isTerminalJobStatus(job.status)) return void outcomeOf(job).then(resolve, reject);
        if (removed) reject(new UAError('removed', `job ${this.id} was removed before it was seen to finish`, { path: this.path }));
      };
      const timer = setTimeout(() => finish(undefined, false, new UAError('timeout', `job ${this.id} did not finish within ${timeoutMs} ms`, { path: this.path })), timeoutMs);
      const seed = {
        sessionUid: this.sessionUid.value,
        jobType: this.jobType.value,
        status: this.status.value,
        error: this.error.value,
        percentComplete: this.percentComplete.value,
      } as Partial<JobSnapshot>;
      const off = tracker.waitFor(this.id, seed, (job, removed) => finish(job, removed));
      if (isTerminalJobStatus(this.status.value)) return finish(tracker.snapshot(this.id), false);
      // The node may already be gone: read it once now that the tap is listening.
      this.wire.get(this.path, { children: false, commands: false, flatvalue: true }).then(
        (reply) => {
          const late = tracker.ended(this.id);
          if (late) return finish(late, true);
          const gone = !reply || (typeof reply === 'object' && Object.keys(reply as object).length === 0);
          // Pushes about the job precede this reply on the wire; give any still queued a turn.
          if (gone) setTimeout(() => finish(tracker.ended(this.id) ?? tracker.snapshot(this.id), true), 0);
        },
        () => undefined,
      );
    });
  }

  cancel(): Promise<unknown> {
    return this.post('commands/cancel_job', {});
  }
}

function outcomeOf(job: JobSnapshot): Promise<JobResult> {
  const o = jobOutcome(job);
  return 'result' in o ? Promise.resolve(o.result) : Promise.reject(o.error);
}

export class Jobs extends Collection<Job> {
  /** @internal */
  constructor(client: Client) {
    super(client, '/jobs', (p) => new Job(client, p), { levels: 2, commands: false, flatvalue: true });
  }
}
