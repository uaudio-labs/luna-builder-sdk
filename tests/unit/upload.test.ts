/**
 * `session.uploadFile`: the chunked `begin`/`transfer`/`end` import a browser file takes
 * to become an audio source (fact 42).
 */
import { describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

async function connected() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo', packageUid: 'pkg_abc' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  return { engine, luna, session };
}

const bytes = (n: number): Uint8Array => new Uint8Array(n).fill(7);

describe('Luna.Session.uploadFile', () => {
  it('uploads in chunks, reports progress and resolves to the listed source', async () => {
    const { session } = await connected();
    const progress: Array<[number, number]> = [];
    const source = await session.uploadFile({
      bytes: bytes(5000),
      name: 'take.wav',
      chunkBytes: 2048,
      onProgress: (sent, total) => progress.push([sent, total]),
    });
    expect(source.name.value).toBe('take.wav');
    expect(session.sources?.byId(source.id)).toBe(source);
    // 5000 bytes in 2048-byte chunks: three posts, the last one short.
    expect(progress).toEqual([
      [2048, 5000],
      [4096, 5000],
      [5000, 5000],
    ]);
  });

  it('sends every byte', async () => {
    const { engine, session } = await connected();
    const source = await session.uploadFile({ bytes: bytes(3000), name: 'x.wav', chunkBytes: 1024 });
    expect(engine.value(source.path, 'size')).toBe(3000);
    expect(engine.imports.size).toBe(0); // nothing left in flight
  });

  it('clamps the chunk size rather than trusting the caller', async () => {
    const { session } = await connected();
    const progress: number[] = [];
    await session.uploadFile({ bytes: bytes(3000), name: 'y.wav', chunkBytes: 1, onProgress: (sent) => progress.push(sent) });
    expect(progress).toEqual([1024, 2048, 3000]); // 1 was raised to the 1 KiB floor
  });

  it('cancels the import when a transfer fails, leaving nothing behind', async () => {
    const { engine, session } = await connected();
    engine.fail('/workspace/import_file', 'uasrv.invalid_object', 1);
    await expect(session.uploadFile({ bytes: bytes(100), name: 'bad.wav' })).rejects.toBeInstanceOf(Luna.Error);
    expect(engine.imports.size).toBe(0);
    expect(engine.children('/workspace/sessions/pkg_abc/audio')).toEqual([]);
  });

  it('refuses an empty file and a nameless one', async () => {
    const { session } = await connected();
    await expect(session.uploadFile({ bytes: bytes(0), name: 'empty.wav' })).rejects.toMatchObject({ code: 'out_of_range' });
    await expect(session.uploadFile({ bytes: bytes(10) })).rejects.toMatchObject({ code: 'out_of_range' });
  });

  it('gives the uploaded source to insertClip', async () => {
    const { engine, session } = await connected();
    const source = await session.uploadFile({ bytes: bytes(64), name: 'loop.wav' });
    await session.insertClip({ trackUid: 'Vocal', sourceUid: source.id, sourceStartNs: 0, sourceStopNs: 1e9, startTick: 0, stopTick: Luna.TICKS_PER_BEAT });
    await engine.settled();
    const playlist = session.playlistFor(session.tracks.byId('Vocal')!)!;
    await playlist.clips.load();
    expect(playlist.clips.items[0]?.sourceUid.value).toBe(source.id);
  });

  it('takes the name from a File made in another realm', async () => {
    const { session } = await connected();
    // Not an instance of this realm's Blob, as a File from an iframe or a test DOM is not.
    const foreign = { name: 'other-realm.wav', size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
    const source = await session.uploadFile({ bytes: foreign as unknown as Blob });
    expect(source.name.value).toBe('other-realm.wav');
  });

  it('resolves an upload of bytes already in the session to that source, as LUNA files them once (fact 42)', async () => {
    const { engine, session } = await connected();
    const first = await session.uploadFile({ bytes: bytes(3000), name: 'take.wav' });
    const again = await session.uploadFile({ bytes: bytes(3000), name: 'take copy.wav', timeoutMs: 1000 });
    expect(again).toBe(first);
    expect(engine.children('/workspace/sessions/pkg_abc/audio')).toHaveLength(1);
    const other = await session.uploadFile({ bytes: new Uint8Array(3000).fill(8), name: 'other.wav' });
    expect(other.id).not.toBe(first.id);
  });

  it('reads a WAV file\'s rate, channels and length, past a chunk before the audio', async () => {
    const { session } = await connected();
    // Mono 16-bit at 44.1 kHz, 1.5 s, with a LIST chunk between fmt and data, sent in 1 KiB
    // chunks so the base64 of each carries its own padding.
    const source = await session.uploadFile({ bytes: wav({ rate: 44100, channels: 1, frames: 66150, list: 'odd' }), name: 'mono.wav', chunkBytes: 1024 });
    expect(source.sampleRate.value).toBe(44100);
    expect(source.length.value).toBe(1.5e9);
    expect(source.stemFormat.value).toBe('mono');
  });

  it('reads a stereo WAV file as stereo', async () => {
    const { session } = await connected();
    const source = await session.uploadFile({ bytes: wav({ rate: 96000, channels: 2, frames: 48000 }), name: 'stereo.wav' });
    expect(source.sampleRate.value).toBe(96000);
    expect(source.length.value).toBe(0.5e9);
    expect(source.stemFormat.value).toBe('stereo');
  });

  it('keeps the stand-in metadata for bytes that are not a WAV file', async () => {
    const { session } = await connected();
    const source = await session.uploadFile({ bytes: bytes(5000), name: 'noise.wav' });
    expect(source.length.value).toBe(1_000_000_000);
    expect(source.sampleRate.value).toBe(48000);
  });
});

/** A 16-bit PCM WAV file of silence, optionally with an odd-sized LIST chunk before `data`. */
function wav(o: { rate: number; channels: number; frames: number; list?: 'odd' }): Uint8Array {
  const listBody = o.list ? 5 : 0; // odd: the chunk is padded to a word
  const listSize = o.list ? 8 + listBody + 1 : 0;
  const dataSize = o.frames * o.channels * 2;
  const out = new Uint8Array(12 + 24 + listSize + 8 + dataSize);
  const v = new DataView(out.buffer);
  const tag = (at: number, t: string) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  tag(0, 'RIFF');
  v.setUint32(4, out.length - 8, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, o.channels, true);
  v.setUint32(24, o.rate, true);
  v.setUint32(28, o.rate * o.channels * 2, true);
  v.setUint16(32, o.channels * 2, true);
  v.setUint16(34, 16, true);
  let at = 36;
  if (o.list) {
    tag(at, 'LIST');
    v.setUint32(at + 4, listBody, true);
    at += listSize;
  }
  tag(at, 'data');
  v.setUint32(at + 4, dataSize, true);
  return out;
}
