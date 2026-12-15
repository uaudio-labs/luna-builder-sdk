/**
 * Live lane for getting files in: `/gui` presence (fact 103), `listFiles` (fact 106; the listing
 * itself needs UA_LIVE_LIST_FOLDER, below), `serveMediaFile` (fact 114) and the
 * path route's `importPath` (fact 42, `local_copy`). Needs LUNA on 4718 with a session open. It writes a
 * quarter-second WAV to the temp folder, imports it as a source and trashes the source again;
 * nothing is placed on the timeline.
 *
 * The File route inside LUNA (picking and dropping a real file) needs a person: see
 * docs/FILES.md, Testing.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';

const live = process.env['UA_LIVE'] === '1';

/** A 16-bit mono sine WAV. */
function wav(seconds = 0.25, rate = 48000): Uint8Array {
  const n = Math.round(seconds * rate);
  const view = new DataView(new ArrayBuffer(44 + n * 2));
  const tag = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  tag(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); tag(36, 'data'); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) view.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), true);
  return new Uint8Array(view.buffer);
}

// Needs no session: /gui answers with LUNA on its home page. LUNA lists only folders the user
// gave it, which a test cannot do without a person, so the listing itself needs
// UA_LIVE_LIST_FOLDER: a folder you picked once with chooseFolders (examples/browse.html) or
// dropped on an Add On. The test writes its fixture inside it and removes it again.
describe.skipIf(!live)('live: listing a folder', () => {
  const granted = process.env['UA_LIVE_LIST_FOLDER'];
  let luna: Luna.Client;
  let dir: string;
  let fixture: string | undefined;

  beforeAll(async () => {
    luna = await Luna.connect({ requestTimeoutMs: 8000 });
    dir = mkdtempSync(join(tmpdir(), 'ua-live-list-'));
  });

  afterAll(async () => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (fixture) rmSync(fixture, { recursive: true, force: true });
    await luna?.close();
  });

  it('fact 106: listFiles refuses a folder nobody granted, existing or not', async () => {
    await expect(luna.gui.listFiles(dir)).rejects.toMatchObject({ code: 'uasrv.not_permitted' });
    await expect(luna.gui.listFiles(join(dir, 'missing'))).rejects.toMatchObject({ code: 'uasrv.not_permitted' });
    await expect(luna.gui.listFiles('relative/path')).rejects.toMatchObject({ code: 'uasrv.invalid_value' });
  });

  it.skipIf(!granted)('fact 106: listFiles lists a granted folder without hidden entries, in natural order', async () => {
    fixture = mkdtempSync(join(granted!, 'ua-live-list-'));
    const folder = join(fixture, 'listing');
    mkdirSync(join(folder, 'Sub'), { recursive: true });
    for (const name of ['b.txt', 'A.wav', 'c.aif', '.hidden', 'Ünïcode.txt', 'take10.wav', 'take2.wav']) writeFileSync(join(folder, name), '');
    const entries = await luna.gui.listFiles(folder);
    expect(entries.map((e) => e.name)).toEqual(['Ünïcode.txt', 'A.wav', 'b.txt', 'c.aif', 'Sub', 'take2.wav', 'take10.wav']);
    expect(entries.find((e) => e.name === 'Sub')?.isDirectory).toBe(true);
    expect(entries.find((e) => e.name === 'A.wav')?.path.endsWith('/listing/A.wav')).toBe(true);
    await expect(luna.gui.listFiles(join(folder, 'missing'))).rejects.toMatchObject({ code: 'uasrv.filesystem_error' });
    await expect(luna.gui.listFiles(join(folder, 'b.txt'))).rejects.toMatchObject({ code: 'uasrv.invalid_value' });
    await expect(luna.gui.listFiles(join(granted!, '..', 'not-granted-sibling'))).rejects.toMatchObject({ code: 'uasrv.not_permitted' });
  });
});

// Needs no session, but an installed Add On with a local page to serve to: UA_LIVE_ADD_ON,
// else Video Window. The test skips itself when that Add On is not installed.
describe.skipIf(!live)('live: serving a media file', () => {
  const addOnId = process.env['UA_LIVE_ADD_ON'] ?? 'com.uaudio.video_window';
  let luna: Luna.Client;
  let dir: string;
  let installed = false;

  beforeAll(async () => {
    luna = await Luna.connect({ requestTimeoutMs: 8000 });
    dir = mkdtempSync(join(tmpdir(), 'ua-live-serve-'));
    await luna.gui.addOns.load();
    installed = luna.gui.addOns.byId(addOnId.toLowerCase()) !== undefined;
  });

  afterAll(async () => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    await luna?.close();
  });

  it('fact 114: serveMediaFile serves real media only, judging a link by its target', async (ctx) => {
    if (!installed) ctx.skip();
    writeFileSync(join(dir, 'My Tone #1.wav'), wav());
    writeFileSync(join(dir, 'notes.txt'), 'just some notes\n');
    writeFileSync(join(dir, 'fake.mp4'), 'not a video at all\n');
    // Making links needs a privilege Windows users rarely have.
    const links = process.platform !== 'win32';
    if (links) {
      symlinkSync(join(dir, 'notes.txt'), join(dir, 'link.mp4'));
      symlinkSync(join(dir, 'My Tone #1.wav'), join(dir, 'alias.wav'));
    }
    // The URL names the real file: temp folders are often links themselves (/var -> /private/var).
    const real = realpathSync(join(dir, 'My Tone #1.wav'));
    const url = await luna.gui.serveMediaFile(addOnId, join(dir, 'My Tone #1.wav'));
    // macOS: the host is the escaped id and, for an installed Add On, `_t` and its install token.
    const host = addOnId.toLowerCase().replaceAll('_', '__').replaceAll('.', '\\.');
    if (process.platform === 'win32') expect(url.startsWith('file:///')).toBe(true);
    else expect(url).toMatch(new RegExp(`^ua-content://${host}(_t[0-9a-f]{32})?/`));
    expect(url.endsWith('/My%20Tone%20%231.wav')).toBe(true);
    expect(decodeURIComponent(url).endsWith(real.replaceAll('\\', '/'))).toBe(true);
    if (links) expect(await luna.gui.serveMediaFile(addOnId, join(dir, 'alias.wav'))).toBe(url);
    for (const name of ['notes.txt', 'fake.mp4', ...(links ? ['link.mp4'] : [])]) {
      await expect(luna.gui.serveMediaFile(addOnId, join(dir, name))).rejects.toMatchObject({ code: 'uasrv.invalid_value' });
    }
    await expect(luna.gui.serveMediaFile(addOnId, dir)).rejects.toMatchObject({ code: 'uasrv.invalid_value' });
    await expect(luna.gui.serveMediaFile(addOnId, 'relative/tone.wav')).rejects.toMatchObject({ code: 'uasrv.invalid_value' });
    await expect(luna.gui.serveMediaFile(addOnId, join(dir, 'missing.wav'))).rejects.toMatchObject({ code: 'uasrv.filesystem_error' });
    await expect(luna.gui.serveMediaFile('com.example.not-installed', join(dir, 'My Tone #1.wav'))).rejects.toMatchObject({ code: 'uasrv.not_installed' });
  });
});

describe.skipIf(!live)('live: files', () => {
  let luna: Luna.Client;
  let session: Luna.Session;
  let dir: string;
  const imported: string[] = [];

  beforeAll(async () => {
    luna = await Luna.connect({ requestTimeoutMs: 8000 });
    session = await luna.session();
    dir = mkdtempSync(join(tmpdir(), 'ua-live-files-'));
  });

  afterAll(async () => {
    if (imported.length) {
      await luna.raw
        .post('/workspace/delete_audio_files', { session_package_uid: session.sessionPackageUid.value, files: imported, move_to_trash: true })
        .catch(() => undefined);
    }
    rmSync(dir, { recursive: true, force: true });
    await luna?.close();
  });

  it('fact 103: LUNA lists gui among the root children', async () => {
    expect(await luna.gui.available()).toBe(true);
  });

  it('fact 42: importPath copies a file LUNA can read into the session as a listed source', async () => {
    const path = join(dir, 'builder-live-import.wav');
    writeFileSync(path, wav());
    const source = await session.importPath(path);
    imported.push(source.id);
    expect(source.name.value).toContain('builder-live-import');
    expect(source.sampleRate.value).toBe(48000);
    expect(source.length.value).toBe(250_000_000); // nanoseconds
  });

  it('fact 42: uploading the same bytes twice resolves to the one source LUNA filed', async () => {
    const bytes = wav(0.3);
    const first = await session.uploadFile({ bytes, name: 'builder-live-upload.wav' });
    imported.push(first.id);
    const again = await session.uploadFile({ bytes, name: 'builder-live-upload-again.wav', timeoutMs: 5000 });
    expect(again.id).toBe(first.id);
  });

  // LUNA 3.1.3 checks the path before copying and answers uasrv.filesystem_error (fact 276);
  // earlier builds failed later, with device.database_error.
  it('importPath of a missing file rejects rather than hanging', async () => {
    const err = await session.importPath(join(dir, 'no-such-file.wav'), { timeoutMs: 5000 }).then(() => undefined, (e: unknown) => e);
    expect(['uasrv.filesystem_error', 'device.database_error']).toContain((err as { code?: string } | undefined)?.code);
  });
});
