// @vitest-environment jsdom
/**
 * Zipping a session on the wasm engine (`Client.zipSession`, `src/engine/session-zip.ts`,
 * fact 257): the options it sends `UADownload.downloadSession`, the failures it turns into
 * `Luna.Error`s, and the save that waits for the caller.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetWasmBoot, type WasmHooks, type WasmModule } from '../../src/engine/loader';
import { zipSession, sessionZipFilename, SESSION_ZIP_EXCLUDE, SESSION_ZIP_MAX_BYTES, type WasmDownload } from '../../src/engine/session-zip';
import { Luna } from '../../src/index';

type Summary = Awaited<ReturnType<WasmDownload['downloadSession']>>;

/** Stands in for `Module.UADownload`: records what it was asked, answers with `reply`. */
function fakeDownload(reply: (options: Parameters<WasmDownload['downloadSession']>[0]) => Promise<Summary>, features: WasmDownload['FEATURES'] = { sessionOptions: 1 }) {
  const calls: Parameters<WasmDownload['downloadSession']>[0][] = [];
  const saved: { blob: Blob; filename: string }[] = [];
  const download: WasmDownload = {
    ...(features ? { FEATURES: features } : {}),
    downloadSession: (options) => {
      calls.push(options);
      return reply(options);
    },
    saveBlob: (blob, filename) => {
      saved.push({ blob, filename });
    },
  };
  return { download, calls, saved };
}

const zip = new Blob(['PK-zip-bytes']);
const zipped = (options: { filename: string }, extra: Partial<Summary> = {}): Promise<Summary> =>
  Promise.resolve({ blob: zip, filename: options.filename, packageUID: 'pkg1', skipped: [], bytes: 2048, ...extra });

const session = { uid: 'sess1', name: 'Demo Song', packageUid: 'pkg1' };

describe('zipSession', () => {
  it('zips the named session, trimmed and capped, and saves only when asked', async () => {
    const { download, calls, saved } = fakeDownload((o) => zipped(o));
    const result = await zipSession(download, session);
    expect(calls).toEqual([{
      save: false,
      sessionUID: 'sess1',
      exclude: [...SESSION_ZIP_EXCLUDE],
      maxBytes: SESSION_ZIP_MAX_BYTES,
      filename: 'Demo Song.zip',
    }]);
    expect(result).toMatchObject({ filename: 'Demo Song.zip', bytes: zip.size, packageUid: 'pkg1' });
    expect(saved).toEqual([]);
    result.save();
    expect(saved).toEqual([{ blob: zip, filename: 'Demo Song.zip' }]);
  });

  it('passes the caller\'s exclusions, limit, name and progress through', async () => {
    const { download, calls } = fakeDownload((o) => zipped(o));
    const onProgress = vi.fn();
    await zipSession(download, session, { exclude: ['renders'], maxBytes: 1000, filename: 'mine.zip', onProgress });
    expect(calls[0]).toMatchObject({ exclude: ['renders'], maxBytes: 1000, filename: 'mine.zip', onProgress });
  });

  it('names the ZIP after the session, without characters file systems refuse', () => {
    expect(sessionZipFilename('A/B: "take" <2>?')).toBe('AB take 2.zip');
    expect(sessionZipFilename('  ')).toBe('Session.zip');
    expect(sessionZipFilename(undefined)).toBe('Session.zip');
  });

  it('is unsupported on an engine without the session options, which would zip the focused session whole', async () => {
    const old = fakeDownload((o) => zipped(o), {});
    await expect(zipSession(old.download, session)).rejects.toBeInstanceOf(Luna.Unsupported);
    expect(old.calls).toEqual([]);
    await expect(zipSession(undefined, session)).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('reports a session over the limit as too_large', async () => {
    const { download } = fakeDownload(() => Promise.reject(Object.assign(new Error('too large'), { code: 'too_large', bytes: 5000, maxBytes: 1000 })));
    const err = await zipSession(download, session, { maxBytes: 1000 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Luna.Error);
    expect(err).toMatchObject({ code: 'too_large' });
    expect((err as Error).message).toMatch(/5000 bytes.*1000 bytes/);
  });

  it('keeps the engine\'s message for any other failure', async () => {
    const { download } = fakeDownload(() => Promise.reject(new Error('session sess1 is not open')));
    await expect(zipSession(download, session)).rejects.toMatchObject({ code: 'zip_failed', message: expect.stringMatching(/is not open/) });
  });

  it('refuses a ZIP with files the engine could not read', async () => {
    const { download, saved } = fakeDownload((o) => zipped(o, { skipped: ['Demo Song.luna/audio/take1.wav'] }));
    await expect(zipSession(download, session)).rejects.toMatchObject({ code: 'incomplete', message: expect.stringMatching(/take1\.wav/) });
    expect(saved).toEqual([]);
  });

  it('refuses a ZIP of another package', async () => {
    const { download } = fakeDownload((o) => zipped(o, { packageUID: 'pkg2' }));
    await expect(zipSession(download, session)).rejects.toMatchObject({ code: 'zip_failed', message: expect.stringMatching(/pkg2/) });
    // With the package uid not yet known, there is nothing to check it against.
    await expect(zipSession(download, { ...session, packageUid: undefined })).resolves.toMatchObject({ packageUid: 'pkg2' });
  });
});

describe('Client.zipSession', () => {
  afterEach(() => resetWasmBoot());

  it('is unsupported off the wasm engine', async () => {
    const luna = await Luna.connect({ engine: 'mock' });
    const session = await luna.sessions.create({ name: 'Song' });
    await expect(luna.zipSession(session)).rejects.toBeInstanceOf(Luna.Unsupported);
    luna.close();
  });

  it('zips through the engine module on the wasm engine', async () => {
    resetWasmBoot();
    const { download, calls } = fakeDownload((o) => zipped(o));
    const target: { WasmDeviced?: WasmHooks } = {};
    let nextId = 1;
    const module: WasmModule = {
      ccall: (name) => {
        if (name === 'wasmd_send_export') return nextId++;
        return name === 'wasmd_is_running_export' || name === 'wasmd_audio_state_export' ? 1 : 0;
      },
      UADownload: download,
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
    // The session model needs a live engine to fill; zipSession reads only these three.
    const session = { uid: 'sess1', name: { value: 'Demo Song' }, sessionPackageUid: { value: 'pkg1' } } as unknown as Luna.Session;
    const result = await luna.zipSession(session);
    expect(calls[0]).toMatchObject({ sessionUID: 'sess1', filename: 'Demo Song.zip' });
    expect(result.packageUid).toBe('pkg1');
  });
});
