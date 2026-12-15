/**
 * @hidden What the self-test's checks share: test audio, tracks and clips made in the runner's
 * session, and a wait helper. Everything here is made in that session, which the runner closes.
 */
import { TICKS_PER_BEAT } from '../../src/model/ticks';
import type { AudioSource } from '../../src/model/audio-source';
import type { Clip } from '../../src/model/clip';
import type { Track } from '../../src/model/track';
import type { CheckContext } from './runner';

/** One whole note in engine ticks (4/4). */
export const BAR = TICKS_PER_BEAT * 4;

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Resolve once `cond()` holds, or fail with `what` after `ms`. */
export async function waitFor(cond: () => boolean | Promise<boolean>, what: string, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await cond()) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

/** A mono 16-bit 48 kHz WAV of quiet noise, `seconds` long. */
export function noiseWav(seconds: number): Uint8Array {
  const n = 48000 * seconds;
  const bytes = new Uint8Array(44 + n * 2);
  const v = new DataView(bytes.buffer);
  const text = (at: number, s: string): void => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 48000, true);
  v.setUint32(28, 96000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round((Math.random() - 0.5) * 2000), true);
  return bytes;
}

/** C major, F major, G major and C major again, as triads (Hz), a chord each second in {@link chordsWav}. */
const PROGRESSION: readonly (readonly number[])[] = [
  [261.63, 329.63, 392.0],
  [349.23, 440.0, 523.25],
  [392.0, 493.88, 587.33],
  [261.63, 329.63, 392.0],
];

/**
 * A mono 16-bit 48 kHz WAV of a chord progression, one chord a second (C, F, G, C, repeating),
 * each a triad of sines with a little second harmonic and short fades so the changes don't
 * click. For chord detection: its provider rejects noise outright on some LUNA builds.
 */
export function chordsWav(seconds: number): Uint8Array {
  const rate = 48000;
  const n = rate * seconds;
  const bytes = new Uint8Array(44 + n * 2);
  const v = new DataView(bytes.buffer);
  const text = (at: number, s: string): void => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, n * 2, true);
  const fade = rate * 0.02;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const inChord = i % rate;
    const envelope = Math.min(1, inChord / fade, (rate - inChord) / fade);
    let s = 0;
    for (const f of PROGRESSION[Math.floor(t) % PROGRESSION.length]!) s += Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t);
    v.setInt16(44 + i * 2, Math.round(s * envelope * 0.18 * 32767 / 1.3), true);
  }
  return bytes;
}

/** A minimal standard MIDI file: one track, middle C for a beat. */
export function tinyMidiFile(): Uint8Array {
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0];
  const events = [0x00, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 0, 0x00, 0xff, 0x2f, 0x00];
  const track = [0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, events.length, ...events];
  return new Uint8Array([...header, ...track]);
}

let counter = 0;
/** A name no other check in the run uses. */
export function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix} ${counter}`;
}

/** A new audio track in the runner's session. */
export async function newAudioTrack(ctx: CheckContext, name = uniqueName('Self-test audio')): Promise<Track> {
  const [track] = await ctx.session.newTrack({ name, makeNameUnique: true });
  if (!track) throw new Error('newTrack made no track');
  return track;
}

/** A new instrument (MIDI) track in the runner's session. */
export async function newMidiTrack(ctx: CheckContext, name = uniqueName('Self-test MIDI')): Promise<Track> {
  const [track] = await ctx.session.newTrack({ name, trackType: 'instrument', stemFormat: 'stereo', makeNameUnique: true });
  if (!track) throw new Error('newTrack made no track');
  return track;
}

const sources = new WeakMap<object, Promise<AudioSource>>();
/** The run's test audio, uploaded once per session. */
export function testAudio(ctx: CheckContext): Promise<AudioSource> {
  let source = sources.get(ctx.session);
  if (!source) {
    source = ctx.session.uploadFile({ bytes: noiseWav(4), name: 'sdk-selftest.wav' });
    sources.set(ctx.session, source);
  }
  return source;
}

const chordSources = new WeakMap<object, Promise<AudioSource>>();
/** A clip of {@link chordsWav} on a new track, from bar 1 to bar 3: for chord detection. */
export async function chordClip(ctx: CheckContext): Promise<{ track: Track; clip: Clip; source: AudioSource }> {
  let pending = chordSources.get(ctx.session);
  if (!pending) {
    pending = ctx.session.uploadFile({ bytes: chordsWav(4), name: 'sdk-selftest-chords.wav' });
    chordSources.set(ctx.session, pending);
  }
  const source = await pending;
  const track = await newAudioTrack(ctx);
  const clip = await ctx.session.insertClip({ trackUid: track.id, sourceUid: source.id, sourceStartNs: 0, sourceStopNs: source.length.value!, startTick: 0, stopTick: BAR * 2 });
  return { track, clip, source };
}

/** An audio clip of the test audio on a new track, from bar 1 to bar 3. */
export async function audioClip(ctx: CheckContext): Promise<{ track: Track; clip: Clip; source: AudioSource }> {
  const source = await testAudio(ctx);
  const track = await newAudioTrack(ctx);
  const clip = await ctx.session.insertClip({ trackUid: track.id, sourceUid: source.id, sourceStartNs: 0, sourceStopNs: source.length.value!, startTick: 0, stopTick: BAR * 2 });
  return { track, clip, source };
}
