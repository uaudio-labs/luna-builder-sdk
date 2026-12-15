// @vitest-environment jsdom
/**
 * `luna.gui.serveMediaFile()` on the wasm engine (`src/engine/media-file.ts`, facts 114 and
 * 266): the file is read out of the engine's file system and served as a `blob:` URL, with
 * LUNA's checks and error codes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetWasmBoot, type WasmHooks, type WasmModule } from '../../src/engine/loader';
import { hasMediaSignature, serveWasmMediaFile, type WasmFS } from '../../src/engine/media-file';
import { Luna } from '../../src/index';

const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;

/** A WAV header: `RIFF`, a size, `WAVE`. */
const wav = (): Uint8Array => new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([36, 0, 0, 0], [...'WAVEfmt '].map((c) => c.charCodeAt(0))));
const text = (s: string): Uint8Array => new TextEncoder().encode(s);

/** Stands in for the engine's Emscripten `FS`: folders and files by absolute path. */
function fakeFS(entries: Record<string, Uint8Array | 'dir'>): WasmFS & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    stat(path) {
      const e = entries[path];
      if (e === undefined) throw new Error('ENOENT');
      return e === 'dir' ? { mode: S_IFDIR | 0o755, size: 0 } : { mode: S_IFREG | 0o644, size: e.length };
    },
    isDir: (mode) => (mode & 0o170000) === S_IFDIR,
    isFile: (mode) => (mode & 0o170000) === S_IFREG,
    readFile(path) {
      reads.push(path);
      const e = entries[path];
      if (e === undefined || e === 'dir') throw new Error('EISDIR');
      return e;
    },
  };
}

let blobs: Map<string, Blob>;
let revoked: string[];
beforeEach(() => {
  blobs = new Map();
  revoked = [];
  let n = 0;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    const url = `blob:test/${++n}`;
    blobs.set(url, blob);
    return url;
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn((url: string) => void revoked.push(url)) as typeof URL.revokeObjectURL;
});

describe('serveWasmMediaFile', () => {
  it('serves a bounced WAV as a blob: URL with its bytes and type', async () => {
    const bytes = wav();
    const fs = fakeFS({ '/home/web_user/Song.luna/bounces/mix.wav': bytes });
    const url = serveWasmMediaFile(fs, 'com.example.demo', '/home/web_user/Song.luna/bounces/mix.wav');
    expect(url).toMatch(/^blob:/);
    const blob = blobs.get(url)!;
    expect(blob.type).toBe('audio/wav');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
  });

  it('copies the bytes, so the engine reusing its memory does not change the served file', async () => {
    const bytes = wav();
    const url = serveWasmMediaFile(fakeFS({ '/copy.wav': bytes }), 'x', '/copy.wav');
    bytes.fill(0);
    expect(new Uint8Array(await blobs.get(url)!.arrayBuffer())).toEqual(wav());
  });

  it('gives a new URL each time a path is served, and releases the previous one', () => {
    const fs = fakeFS({ '/a.wav': wav() });
    const first = serveWasmMediaFile(fs, 'x', '/a.wav');
    const second = serveWasmMediaFile(fs, 'x', '/a.wav');
    expect(second).not.toBe(first);
    expect(revoked).toEqual([first]);
  });

  it('refuses as LUNA does: missing, mistyped, relative, absent, a folder, not media', () => {
    const fs = fakeFS({ '/s': 'dir', '/s/notes.txt': text('hello'), '/s/fake.wav': text('not a wave file'), '/s/a.wav': wav() });
    const code = (run: () => unknown) => {
      try {
        run();
      } catch (err) {
        return (err as Luna.Error).code;
      }
      return 'ok';
    };
    expect(code(() => serveWasmMediaFile(fs, undefined, '/s/a.wav'))).toBe('uasrv.missing_field');
    expect(code(() => serveWasmMediaFile(fs, 'x', null))).toBe('uasrv.missing_field');
    expect(code(() => serveWasmMediaFile(fs, 'x', 42))).toBe('uasrv.invalid_type');
    expect(code(() => serveWasmMediaFile(fs, 'x', 's/a.wav'))).toBe('uasrv.invalid_value');
    expect(code(() => serveWasmMediaFile(fs, 'x', '/s/gone.wav'))).toBe('uasrv.filesystem_error');
    expect(code(() => serveWasmMediaFile(fs, 'x', '/s'))).toBe('uasrv.invalid_value');
    expect(code(() => serveWasmMediaFile(fs, 'x', '/s/notes.txt'))).toBe('uasrv.invalid_value');
    expect(code(() => serveWasmMediaFile(fs, 'x', '/s/fake.wav'))).toBe('uasrv.invalid_value');
    expect(code(() => serveWasmMediaFile(undefined, 'x', '/s/a.wav'))).toBe('uasrv.filesystem_error');
    // A refused file is not read: the type is judged by extension first.
    expect(fs.reads).toEqual(['/s/fake.wav']);
  });

  it('checks each format by its first bytes', () => {
    const b = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
    expect(hasMediaSignature('wav', b('RF64', [0, 0, 0, 0], 'WAVE'))).toBe(true);
    expect(hasMediaSignature('aiff', b('FORM', [0, 0, 0, 0], 'AIFC'))).toBe(true);
    expect(hasMediaSignature('mp4', b([0, 0, 0, 24], 'ftypisom'))).toBe(true);
    expect(hasMediaSignature('mov', b([0, 0, 0, 8], 'wide'))).toBe(true);
    expect(hasMediaSignature('webm', b([0x1a, 0x45, 0xdf, 0xa3]))).toBe(true);
    expect(hasMediaSignature('opus', b('OggS'))).toBe(true);
    expect(hasMediaSignature('mp3', b('ID3'))).toBe(true);
    expect(hasMediaSignature('mp3', b([0xff, 0xfb]))).toBe(true);
    expect(hasMediaSignature('flac', b('fLaC'))).toBe(true);
    expect(hasMediaSignature('mid', b('MThd'))).toBe(true);
    expect(hasMediaSignature('wav', b('OggS'))).toBe(false);
    expect(hasMediaSignature('txt', b('RIFF'))).toBe(false);
  });
});

describe('luna.gui.serveMediaFile on the wasm engine', () => {
  afterEach(() => resetWasmBoot());

  it('serves from the engine file system instead of refusing for want of /gui', async () => {
    resetWasmBoot();
    const target: { WasmDeviced?: WasmHooks } = {};
    let nextId = 1;
    const module: WasmModule = {
      ccall: (name) => {
        if (name === 'wasmd_send_export') return nextId++;
        return name === 'wasmd_is_running_export' || name === 'wasmd_audio_state_export' ? 1 : 0;
      },
      FS: fakeFS({ '/home/web_user/mix.wav': wav() }),
    };
    const luna = await Luna.connect({
      engine: 'wasm',
      devToolsButton: false,
      wasm: {
        hooksTarget_: target,
        resumeOnGesture: false,
        log: () => undefined,
        factory_: async () => {
          queueMicrotask(() => target.WasmDeviced!.onState('running', ''));
          return module;
        },
      },
    });
    // No request reaches the engine: the SDK answers it (an unanswered /gui post would hang).
    await expect(luna.gui.serveMediaFile('com.example.demo', '/home/web_user/mix.wav')).resolves.toMatch(/^blob:/);
    await expect(luna.gui.serveMediaFile('com.example.demo', '/home/web_user/none.wav')).rejects.toMatchObject({ code: 'uasrv.filesystem_error' });
  });

  it('still asks LUNA off the wasm engine', async () => {
    const luna = await Luna.connect({ engine: 'mock' });
    await expect(luna.gui.serveMediaFile('com.example.demo', '/nothing/here.wav')).rejects.toMatchObject({ code: 'uasrv.filesystem_error' });
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    luna.close();
  });
});
