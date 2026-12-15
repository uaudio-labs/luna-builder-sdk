/** Wasm engines on a remote, one folder per engine version: publishing, resolving the latest, and the per-user cache. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { gzipSync, inflateRawSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FROM_CACHED, FROM_LATEST, WASM_ENGINE_MAJOR, resolveEngine, resolveLinkedEngine, type ResolveOptions } from '../../cli/engine';
import { checkEngineVersion, checkRemoteEngine, compareEngineVersions, engineMajor, latestEngineVersions, publishEngine, resolveLatestEngine, resolveRemoteEngine } from '../../cli/engine-remote';
import { DEVTOOLS_OFF_META, ENGINE_META, ejectWasm, engineStoreId, engineStoreMeta, engineUrlMeta } from '../../cli/eject-wasm';
import { isEjectOutput, pack } from '../../cli/pack';
import { bundlePath, parseArgs, sdkVersion } from '../../cli/util';
import { fakeEngine, listingEngine, quietly, removeTemps, scaffold, temp } from '../helpers/cli';

// eject-wasm makes a missing screenshot with `ua-builder probe`; stand in for it, so no Chrome is needed.
vi.mock('../../cli/probe', () => ({
  probe: async (args: { flags: Record<string, unknown> }) => (writeFileSync(String(args.flags['screenshot']), 'png'), 0),
}));

/**
 * A static server standing in for the engine remote: `remoteRoot` (a new folder per test) is
 * served under `/wasm/`, answering 403 as S3 does for a missing object. `/wasm/latest.json` is the
 * one publishEngine() wrote, unless `latest` overrides it. Requests are counted.
 */
let remoteRoot = '';
let server: Server;
let origin = '';
let base = '';
/** When set, `/wasm/latest.json` names this as the latest engine of its major, and nothing else. */
let latest: string | undefined;
/** When set, every connection is dropped without an answer: the remote is unreachable. */
let down = false;
const requests: string[] = [];
/** The paths of GET requests only: what was downloaded, as against checked with HEAD. */
const gets: string[] = [];
/** Paths the remote sends one byte of and then nothing more, keeping the connection open. */
const stalls = new Set<string>();
/** Paths the remote sends gzip-compressed whatever is asked for, as S3 does an object stored with Content-Encoding: gzip. */
const gzipped = new Set<string>();
/** Paths the remote sends one byte at a time, 50 ms apart. */
const dribbles = new Set<string>();

beforeAll(async () => {
  server = createServer((req, res) => {
    if (down) return void req.socket.destroy();
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    requests.push(path);
    if (req.method !== 'HEAD') gets.push(path);
    if (path === '/wasm/latest.json' && latest) {
      res.writeHead(200).end(JSON.stringify({ schema: 1, latest: { [engineMajor(latest)]: latest } }));
      return;
    }
    const file = path.startsWith('/wasm/') ? join(remoteRoot, ...path.slice('/wasm/'.length).split('/').filter(Boolean)) : '';
    if (!file.startsWith(remoteRoot) || !existsSync(file)) {
      res.writeHead(path === '/wasm/latest.json' ? 403 : 404).end();
      return;
    }
    if (dribbles.has(path)) {
      const data = readFileSync(file);
      res.writeHead(200);
      let i = 0;
      const next = (): void => {
        if (i === data.length) return void res.end();
        res.write(data.subarray(i, ++i));
        setTimeout(next, 50);
      };
      next();
      return;
    }
    if (stalls.has(path)) {
      res.writeHead(200).write(readFileSync(file).subarray(0, 1));
      return;
    }
    if (gzipped.has(path)) {
      const data = gzipSync(readFileSync(file));
      res.writeHead(200, { 'Content-Length': data.length, 'Content-Encoding': 'gzip' }).end(req.method === 'HEAD' ? undefined : data);
      return;
    }
    const data = readFileSync(file);
    res.writeHead(200, { 'Content-Length': data.length }).end(req.method === 'HEAD' ? undefined : data);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  base = `${origin}/wasm`;
});

afterAll(() => new Promise<void>((r) => {
  server.closeAllConnections();
  server.close(() => r());
}));

beforeEach(() => {
  remoteRoot = temp();
  latest = undefined;
  down = false;
});

afterEach(() => {
  requests.length = 0;
  gets.length = 0;
  gzipped.clear();
  stalls.clear();
  dribbles.clear();
  vi.unstubAllEnvs();
  removeTemps();
});

/** Versions of this SDK's major, and of the next one. */
const V1 = `${WASM_ENGINE_MAJOR}_1_2_4699`;
const V2 = `${WASM_ENGINE_MAJOR}_2_0_4810`;
const NEXT = `${WASM_ENGINE_MAJOR + 1}_0_0_5000`;

describe('engine versions', () => {
  it.each(['3_1_2_4699', ' 3_1_2_4699 ', '10_0_0_1'])('accepts %j', (v) => expect(checkEngineVersion(v)).toBe(v.trim()));

  it.each(['3.1.2', '3_1_2', '3_1_2_4699_1', 'v3_1_2_4699', '', '3_1_x_4699'])('refuses %j', (v) => {
    expect(() => checkEngineVersion(v)).toThrow(/not a wasm engine version \(expected major_minor_patch_build, e\.g\. 1_0_0_10\)/);
  });

  it('reads the major, and orders by each number in turn, not as text', () => {
    expect(engineMajor('3_1_2_4699')).toBe(3);
    expect(engineMajor('12_0_0_1')).toBe(12);
    expect(['3_10_0_1', '3_2_0_9', '3_2_0_10', '10_0_0_0'].sort(compareEngineVersions)).toEqual(['3_2_0_9', '3_2_0_10', '3_10_0_1', '10_0_0_0']);
  });
});

/** The published folder of engine `version` on the remote, or a file in it. */
const published = (version: string, ...rel: string[]): string => join(remoteRoot, version, ...rel);

/** Rewrites the published `files.json` of engine `version` through `edit`. */
const editListing = (version: string, edit: (listing: Record<string, any>) => void): void => {
  const listing = JSON.parse(readFileSync(published(version, 'files.json'), 'utf8'));
  edit(listing);
  writeFileSync(published(version, 'files.json'), JSON.stringify(listing));
};

describe('publishEngine', () => {
  it('writes the engine files and their listing into a folder named by the version, leaving the stage extras behind', () => {
    const r = publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    expect(r).toEqual({ engineId: 'eng1', version: V1, added: true, latest: true });
    expect(readdirSync(remoteRoot).sort()).toEqual([V1, 'latest.json']);
    const listing = JSON.parse(readFileSync(published(V1, 'files.json'), 'utf8'));
    expect(listing).toMatchObject({ schema: 1, engine_version: V1, engine_id: 'eng1' });
    expect(Object.keys(listing.files).sort()).toEqual(['build.json', 'luna-engine.js', 'luna-engine.wasm', 'plugins/uaudio_luna_channel.lunacomponent/plugin.wasm']);
    expect(listing.files['luna-engine.wasm'].size).toBe(4);
    expect(existsSync(published(V1, 'serve.py'))).toBe(false);
  });

  it("publishes the files a build's build.json lists, one outside plugins/ included", () => {
    const engine = listingEngine({ 'luna-engine.worker.js': '// worker' });
    const r = publishEngine(engine, remoteRoot, V1);
    const listing = JSON.parse(readFileSync(published(V1, 'files.json'), 'utf8'));
    expect(Object.keys(listing.files).sort()).toEqual(['build.json', 'luna-engine.js', 'luna-engine.wasm', 'luna-engine.worker.js', 'plugins/uaudio_luna_channel.lunacomponent/plugin.wasm']);
    expect(readFileSync(published(V1, 'luna-engine.worker.js'), 'utf8')).toBe('// worker');
    expect(listing.engine_id).toBe(r.engineId);
  });

  it('refuses a build whose listed files are no longer the engine its build.json names, writing nothing', () => {
    const engine = listingEngine();
    const named = JSON.parse(readFileSync(join(engine, 'build.json'), 'utf8')).engine_id;
    writeFileSync(join(engine, 'luna-engine.js'), '// patched after the build');
    expect(() => publishEngine(engine, remoteRoot, V1)).toThrow(new RegExp(`build\\.json says engine ${named}, but its files are engine [0-9a-f]{12}; rebuild it`));
    expect(readdirSync(remoteRoot)).toEqual([]);
  });

  it('refuses a version that is not major_minor_patch_build', () => {
    expect(() => publishEngine(fakeEngine('eng1'), remoteRoot, '3.1.2')).toThrow(/not a wasm engine version/);
    expect(readdirSync(remoteRoot)).toEqual([]);
  });

  /** The remote folder's latest.json. */
  const latestJson = (): unknown => JSON.parse(readFileSync(join(remoteRoot, 'latest.json'), 'utf8'));

  it('names the newest version of each major in latest.json, whatever order they are published in', () => {
    expect(publishEngine(fakeEngine('eng2'), remoteRoot, V2).latest).toBe(true);
    expect(publishEngine(fakeEngine('eng1'), remoteRoot, V1).latest).toBe(false);
    expect(publishEngine(fakeEngine('eng9'), remoteRoot, NEXT).latest).toBe(true);
    expect(latestJson()).toEqual({ schema: 1, latest: { [WASM_ENGINE_MAJOR]: V2, [WASM_ENGINE_MAJOR + 1]: NEXT } });
    expect(publishEngine(fakeEngine('eng2'), remoteRoot, V2)).toMatchObject({ added: false, latest: true });
  });

  it('refuses to update a latest.json in a schema it does not know', () => {
    writeFileSync(join(remoteRoot, 'latest.json'), JSON.stringify({ schema: 2, latest: {} }));
    expect(() => publishEngine(fakeEngine('eng1'), remoteRoot, V1)).toThrow(/latest\.json uses schema 2/);
  });

  it('publishes one engine under two versions, one folder each', () => {
    const engine = fakeEngine('eng1');
    publishEngine(engine, remoteRoot, V1);
    expect(publishEngine(engine, remoteRoot, V2).added).toBe(true);
    expect(readdirSync(remoteRoot).sort()).toEqual([V1, V2, 'latest.json']);
  });

  it('never writes over a published folder', () => {
    const engine = fakeEngine('eng1');
    publishEngine(engine, remoteRoot, V1);
    writeFileSync(published(V1, 'luna-engine.wasm'), 'as published');
    expect(publishEngine(engine, remoteRoot, V1).added).toBe(false);
    expect(() => publishEngine(fakeEngine('eng2'), remoteRoot, V1)).toThrow(new RegExp(`engine ${V1} is already published as eng1; a published engine never changes`));
    expect(readFileSync(published(V1, 'luna-engine.wasm'), 'utf8')).toBe('as published');
  });

  it('finishes a folder a failed publish left without its files.json', () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    rmSync(published(V1, 'files.json'));
    writeFileSync(published(V1, 'luna-engine.wasm'), 'half written');
    expect(publishEngine(fakeEngine('eng2', 'whole'), remoteRoot, V1)).toMatchObject({ engineId: 'eng2', added: true });
    expect(readFileSync(published(V1, 'luna-engine.wasm'), 'utf8')).toBe('whole');
  });

  it('refuses to judge a published folder whose files.json is in a schema it does not know', () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    editListing(V1, (l) => void (l['schema'] = 2));
    expect(() => publishEngine(fakeEngine('eng1'), remoteRoot, V1)).toThrow(/uses schema 2.*reads only schema 1/);
  });

  it.each([
    ['no build.json', undefined],
    ['a numeric engine_id', 12],
    ['an engine_id of ..', '..'],
    ['an engine_id of .', '.'],
  ])('refuses an engine with %s', (_name, id) => {
    const engine = fakeEngine('eng1');
    if (id === undefined) rmSync(join(engine, 'build.json'));
    else writeFileSync(join(engine, 'build.json'), JSON.stringify({ engine_id: id }));
    expect(() => publishEngine(engine, remoteRoot, V1)).toThrow(/no usable engine_id/);
    expect(readdirSync(remoteRoot)).toEqual([]);
  });
});

describe('resolveRemoteEngine', () => {
  it("downloads the engine in the version's folder, then serves it from the cache", async () => {
    publishEngine(fakeEngine('eng1', 'first'), remoteRoot, V1);
    publishEngine(fakeEngine('eng2', 'second'), remoteRoot, V2);
    const cacheDir = temp();

    const first = await resolveRemoteEngine({ base, version: V2, cacheDir });
    expect(first).toEqual({ engineId: 'eng2', version: V2, dir: join(cacheDir, 'eng2') });
    expect(readFileSync(join(first.dir, 'luna-engine.wasm'), 'utf8')).toBe('second');
    expect(existsSync(join(first.dir, 'plugins', 'uaudio_luna_channel.lunacomponent', 'plugin.wasm'))).toBe(true);
    expect(requests[0]).toBe(`/wasm/${V2}/files.json`);

    requests.length = 0;
    expect(await resolveRemoteEngine({ base: `${base}/`, version: V2, cacheDir })).toEqual(first);
    expect(requests).toEqual([]);
  });

  it('answers a version it has resolved with the remote gone', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    const cacheDir = temp();
    const first = await resolveRemoteEngine({ base, version: V1, cacheDir });
    down = true;
    expect(await resolveRemoteEngine({ base, version: V1, cacheDir })).toEqual(first);
  });

  it('keeps one copy of an engine two versions share', async () => {
    const engine = fakeEngine('eng1');
    publishEngine(engine, remoteRoot, V1);
    publishEngine(engine, remoteRoot, V2);
    const cacheDir = temp();
    await resolveRemoteEngine({ base, version: V1, cacheDir });
    requests.length = 0;
    expect(await resolveRemoteEngine({ base, version: V2, cacheDir })).toEqual({ engineId: 'eng1', version: V2, dir: join(cacheDir, 'eng1') });
    expect(requests).toEqual([`/wasm/${V2}/files.json`]);
  });

  it('downloads files the remote sends gzip-compressed, checking the decoded bytes against the listing', async () => {
    publishEngine(fakeEngine('eng-gz', 'y'.repeat(4096)), remoteRoot, V1);
    for (const f of ['luna-engine.js', 'luna-engine.wasm', 'build.json']) gzipped.add(`/wasm/${V1}/${f}`);
    vi.stubEnv('UA_WASM_ENGINE_CACHE', temp());
    const r = await resolveRemoteEngine({ base, version: V1 });
    expect(readFileSync(join(r.dir, 'luna-engine.wasm'), 'utf8')).toBe('y'.repeat(4096));
  });

  it('remembers versions per remote', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    const cacheDir = temp();
    await resolveRemoteEngine({ base, version: V1, cacheDir });
    // Another remote may have another engine under the same version, so it is asked, even with eng1 cached.
    await expect(resolveRemoteEngine({ base: 'http://127.0.0.1:1', version: V1, cacheDir })).rejects.toThrow(new RegExp(`127\\.0\\.0\\.1:1/${V1}/files\\.json`));
  });

  it('asks the remote again when the remembered engine is no longer cached', async () => {
    publishEngine(fakeEngine('eng1', 'again'), remoteRoot, V1);
    const cacheDir = temp();
    await resolveRemoteEngine({ base, version: V1, cacheDir });
    rmSync(join(cacheDir, 'eng1'), { recursive: true });
    requests.length = 0;
    const r = await resolveRemoteEngine({ base, version: V1, cacheDir });
    expect(requests).toContain(`/wasm/${V1}/files.json`);
    expect(readFileSync(join(r.dir, 'luna-engine.wasm'), 'utf8')).toBe('again');
  });

  it('says so when the remote has no folder for the version', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    await expect(resolveRemoteEngine({ base, version: V2, cacheDir: temp() })).rejects.toThrow(new RegExp(`the engine remote .* has no engine ${V2} \\(.*/${V2}/files\\.json: HTTP 404\\)`));
  });

  it('caches nothing when a file fails its hash check', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    writeFileSync(published(V1, 'luna-engine.wasm'), 'evil');
    const cacheDir = temp();
    await expect(resolveRemoteEngine({ base, version: V1, cacheDir })).rejects.toThrow(/luna-engine\.wasm: hash mismatch/);
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it("refuses an engine whose build.json doesn't name it, even when the listing matches", async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    const build = JSON.stringify({ config: 'Release' });
    writeFileSync(published(V1, 'build.json'), build);
    editListing(V1, (l) => void (l['files']['build.json'] = { sha256: createHash('sha256').update(build).digest('hex'), size: build.length }));
    const cacheDir = temp();
    await expect(resolveRemoteEngine({ base, version: V1, cacheDir })).rejects.toThrow(/build\.json says engine \(none\), not eng1/);
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it('gives up on a file that stops arriving, caching nothing', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    stalls.add(`/wasm/${V1}/luna-engine.wasm`);
    const cacheDir = temp();
    await expect(resolveRemoteEngine({ base, version: V1, cacheDir, idleTimeoutMs: 200 })).rejects.toThrow(/luna-engine\.wasm: no data for 0\.2 s/);
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it('keeps a slow file that is still arriving, however long it takes in all', async () => {
    publishEngine(fakeEngine('eng1', 'slow-but-steady'), remoteRoot, V1);
    dribbles.add(`/wasm/${V1}/luna-engine.wasm`);
    // 15 bytes, 50 ms apart: about 750 ms in all, against a 200 ms idle limit.
    const r = await resolveRemoteEngine({ base, version: V1, cacheDir: temp(), idleTimeoutMs: 200 });
    expect(readFileSync(join(r.dir, 'luna-engine.wasm'), 'utf8')).toBe('slow-but-steady');
  });

  it('stops a file as soon as it grows past its listed size', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    writeFileSync(published(V1, 'luna-engine.wasm'), 'much longer than four bytes');
    const cacheDir = temp();
    await expect(resolveRemoteEngine({ base, version: V1, cacheDir })).rejects.toThrow(/luna-engine\.wasm: expected 4 bytes, got more/);
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it('refuses a listing that names a path outside the engine folder', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    editListing(V1, (l) => void (l['files']['../../escape.js'] = { sha256: 'x', size: 1 }));
    const cacheDir = temp();
    await expect(resolveRemoteEngine({ base, version: V1, cacheDir })).rejects.toThrow(/refusing engine file path/);
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it.each([
    ['in a newer schema', (l: Record<string, any>) => void (l['schema'] = 2), /files\.json uses schema 2/],
    ['with no schema', (l: Record<string, any>) => void delete l['schema'], /no usable schema \(expected 1, got undefined\)/],
    ['for another version', (l: Record<string, any>) => void (l['engine_version'] = V2), new RegExp(`files\\.json is for engine "${V2}", not ${V1}`)],
    ['with engine_id ".."', (l: Record<string, any>) => void (l['engine_id'] = '..'), /invalid engine_id "\.\."/],
    ['with engine_id "."', (l: Record<string, any>) => void (l['engine_id'] = '.'), /invalid engine_id "\."/],
    ['with no files', (l: Record<string, any>) => void delete l['files'], /lists no files/],
  ])('refuses a files.json %s, caching nothing', async (_name, edit, message) => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    editListing(V1, edit);
    const cacheDir = temp();
    await expect(resolveRemoteEngine({ base, version: V1, cacheDir })).rejects.toThrow(message);
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it.each(['luna-engine.js', 'luna-engine.wasm'])('refuses a listing that leaves out %s, caching nothing', async (name) => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    editListing(V1, (l) => void delete l['files'][name]);
    const cacheDir = temp();
    await expect(resolveRemoteEngine({ base, version: V1, cacheDir })).rejects.toThrow(`files.json does not list ${name}`);
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it('reports an unreachable remote with its URL', async () => {
    await expect(resolveRemoteEngine({ base: 'http://127.0.0.1:1', version: V1, cacheDir: temp() })).rejects.toThrow(new RegExp(`127\\.0\\.0\\.1:1/${V1}/files\\.json`));
  });
});

describe('latestEngineVersions', () => {
  it("reads the latest engine of each major from the remote's latest.json", async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    publishEngine(fakeEngine('eng9'), remoteRoot, NEXT);
    expect(await latestEngineVersions(`${base}/`)).toEqual({ [WASM_ENGINE_MAJOR]: V1, [WASM_ENGINE_MAJOR + 1]: NEXT });
    expect(requests).toEqual(['/wasm/latest.json']);
  });

  it('refuses a remote with no latest.json, with the HTTP status', async () => {
    await expect(latestEngineVersions(base)).rejects.toMatchObject({ status: 403, message: expect.stringMatching(/does not name its latest engines \(.*latest\.json: HTTP 403\)/) });
  });

  it.each([
    ['a version of another major', { [WASM_ENGINE_MAJOR]: NEXT }, /lists ".*" as the latest engine \d+, which is not a version of that major/],
    ['something that is not a version', { [WASM_ENGINE_MAJOR]: 'nightly' }, /lists "nightly" as the latest engine/],
    ['no latest object', undefined, /has no "latest" object/],
  ])('refuses a latest.json that lists %s', async (_name, listed, message) => {
    writeFileSync(join(remoteRoot, 'latest.json'), JSON.stringify({ schema: 1, latest: listed }));
    await expect(latestEngineVersions(base)).rejects.toThrow(message);
  });

  it('refuses a latest.json in a newer schema', async () => {
    writeFileSync(join(remoteRoot, 'latest.json'), JSON.stringify({ schema: 2, latest: {} }));
    await expect(latestEngineVersions(base)).rejects.toThrow(/latest\.json uses schema 2/);
  });

  it('reports an unreachable remote without a status', async () => {
    down = true;
    const err = await latestEngineVersions(base).then(
      () => undefined,
      (e: unknown) => e as Error & { status?: number },
    );
    expect(err?.message).toMatch(/could not reach the engine remote/);
    expect(err).toBeDefined();
    expect(err?.status).toBeUndefined();
  });
});

describe('resolveLatestEngine', () => {
  it("downloads the latest engine when it is the SDK's major", async () => {
    publishEngine(fakeEngine('eng1', 'one'), remoteRoot, V1);
    publishEngine(fakeEngine('eng2', 'two'), remoteRoot, V2);
    latest = V2;
    const r = await resolveLatestEngine({ base, major: WASM_ENGINE_MAJOR, cacheDir: temp() });
    expect(r).toMatchObject({ engineId: 'eng2', version: V2 });
    expect(r.offline).toBeUndefined();
    expect(readFileSync(join(r.dir, 'luna-engine.wasm'), 'utf8')).toBe('two');
  });

  it("takes the latest engine of the SDK's major when a newer major is published too", async () => {
    publishEngine(fakeEngine('eng2', 'two'), remoteRoot, V2);
    publishEngine(fakeEngine('eng9', 'nine'), remoteRoot, NEXT);
    const r = await resolveLatestEngine({ base, major: WASM_ENGINE_MAJOR, cacheDir: temp() });
    expect(r).toMatchObject({ engineId: 'eng2', version: V2 });
    expect(requests.filter((p) => p.startsWith(`/wasm/${NEXT}`))).toEqual([]);
  });

  it('asks the remote each time, since the latest changes', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    publishEngine(fakeEngine('eng2'), remoteRoot, V2);
    const cacheDir = temp();
    latest = V1;
    expect(await resolveLatestEngine({ base, major: WASM_ENGINE_MAJOR, cacheDir })).toMatchObject({ version: V1 });
    latest = V2;
    expect(await resolveLatestEngine({ base, major: WASM_ENGINE_MAJOR, cacheDir })).toMatchObject({ version: V2 });
  });

  it('says to install a newer SDK when only a newer major is published', async () => {
    publishEngine(fakeEngine('eng9'), remoteRoot, NEXT);
    latest = NEXT;
    const cacheDir = temp();
    await expect(resolveLatestEngine({ base, major: WASM_ENGINE_MAJOR, cacheDir })).rejects.toThrow(
      `the latest wasm engine on ${base} is ${NEXT}, and this LUNA Builder SDK supports only wasm engine ${WASM_ENGINE_MAJOR}; install a newer LUNA Builder SDK`,
    );
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it("says so when no engine of the SDK's major has been published yet", async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    latest = V1;
    await expect(resolveLatestEngine({ base, major: WASM_ENGINE_MAJOR + 1, cacheDir: temp() })).rejects.toThrow(/needs wasm engine \d+, and .* has none; no engine \d+ has been published yet/);
  });

  it("offline, falls back to the newest cached engine of the SDK's major, saying why", async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    publishEngine(fakeEngine('eng2'), remoteRoot, V2);
    publishEngine(fakeEngine('eng9'), remoteRoot, NEXT);
    const cacheDir = temp();
    for (const v of [V2, V1, NEXT]) await resolveRemoteEngine({ base, version: v, cacheDir });
    down = true;
    const r = await resolveLatestEngine({ base, major: WASM_ENGINE_MAJOR, cacheDir });
    expect(r).toMatchObject({ engineId: 'eng2', version: V2, offline: { reason: expect.stringMatching(/could not reach the engine remote/) } });
  });

  it('offline, skips a remembered engine that is no longer cached', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    publishEngine(fakeEngine('eng2'), remoteRoot, V2);
    const cacheDir = temp();
    for (const v of [V1, V2]) await resolveRemoteEngine({ base, version: v, cacheDir });
    rmSync(join(cacheDir, 'eng2'), { recursive: true });
    down = true;
    expect(await resolveLatestEngine({ base, major: WASM_ENGINE_MAJOR, cacheDir })).toMatchObject({ version: V1 });
  });

  it('offline with nothing of the major cached from that remote, fails', async () => {
    down = true;
    await expect(resolveLatestEngine({ base, major: WASM_ENGINE_MAJOR, cacheDir: temp() })).rejects.toThrow(new RegExp(`could not reach the engine remote .*, and no wasm engine ${WASM_ENGINE_MAJOR}_\\* from it is cached`));
  });

  it('does not fall back to the cache when the remote answers wrongly', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    const cacheDir = temp();
    await resolveRemoteEngine({ base, version: V1, cacheDir });
    rmSync(join(remoteRoot, 'latest.json'));
    await expect(resolveLatestEngine({ base, major: WASM_ENGINE_MAJOR, cacheDir })).rejects.toThrow(/HTTP 403/);
  });
});

describe('the engine resolution order', () => {
  /** Two versions on the remote, the latest named, the cache in a temp folder, and no engine named by the environment. */
  const twoVersions = (): void => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    publishEngine(fakeEngine('eng2'), remoteRoot, V2);
    latest = V2;
    vi.stubEnv('UA_WASM_ENGINE_CACHE', temp());
    vi.stubEnv('UA_WASM_ENGINE', '');
    vi.stubEnv('UA_WASM_ENGINE_REMOTE', '');
  };
  /** resolveEngine() with eject-wasm's options unless told otherwise. */
  const resolve = (argv: string[], options: ResolveOptions = { defaultRemote: true }) => quietly(() => resolveEngine(parseArgs(argv), options));

  it('1. --engine wins over UA_WASM_ENGINE and the remote', async () => {
    twoVersions();
    const flagged = fakeEngine('flagged');
    vi.stubEnv('UA_WASM_ENGINE', fakeEngine('env'));
    expect((await resolve(['--engine', flagged, '--engine-remote', base])).result).toEqual({ dir: flagged, from: '--engine' });
    expect(requests).toEqual([]);
  });

  it('1. --engine-version wins over UA_WASM_ENGINE and the latest engine', async () => {
    twoVersions();
    vi.stubEnv('UA_WASM_ENGINE', fakeEngine('env'));
    expect((await resolve(['--engine-version', V1, '--engine-remote', base])).result).toMatchObject({ version: V1, from: '--engine-version' });
    expect(requests).not.toContain('/wasm/latest.json');
  });

  it("1. --engine-version of another major is refused, before any network", async () => {
    twoVersions();
    await expect(resolve(['--engine-version', NEXT, '--engine-remote', base])).rejects.toThrow(`--engine-version ${NEXT} is a wasm engine ${WASM_ENGINE_MAJOR + 1}, and this LUNA Builder SDK supports only wasm engine ${WASM_ENGINE_MAJOR}`);
    expect(requests).toEqual([]);
  });

  it('2. UA_WASM_ENGINE wins over the remote, with no network', async () => {
    twoVersions();
    const env = fakeEngine('env');
    vi.stubEnv('UA_WASM_ENGINE', env);
    expect((await resolve(['--engine-remote', base])).result).toEqual({ dir: env, from: 'UA_WASM_ENGINE' });
    expect(requests).toEqual([]);
  });

  it('2. UA_WASM_ENGINE naming no engine is an error, not a fall back', async () => {
    twoVersions();
    vi.stubEnv('UA_WASM_ENGINE', temp());
    await expect(resolve([])).rejects.toThrow(/UA_WASM_ENGINE .* holds no luna-engine\.js/);
  });

  it('3. a named remote gives its latest engine, by flag or by env', async () => {
    twoVersions();
    expect((await resolve(['--engine-remote', base])).result).toMatchObject({ version: V2, from: FROM_LATEST });
    vi.stubEnv('UA_WASM_ENGINE_REMOTE', base);
    expect((await resolve([])).result).toMatchObject({ version: V2, from: FROM_LATEST });
  });

  it('3. serve uses a named remote too', async () => {
    twoVersions();
    expect((await resolve(['--engine-remote', base], {})).result).toMatchObject({ version: V2, from: FROM_LATEST });
  });

  it('3. a remote with only a newer major is an error, not a fall back, and says what to do', async () => {
    twoVersions();
    latest = NEXT;
    await expect(resolve(['--engine-remote', base])).rejects.toThrow(/install a newer LUNA Builder SDK\. To use another engine, pass --engine-version <version> for a published one, or --engine <dir> for a local build/);
  });

  it('3. offline, the newest cached engine of the major, with a warning', async () => {
    twoVersions();
    await resolve(['--engine-remote', base]);
    down = true;
    const { result, out } = await resolve(['--engine-remote', base]);
    expect(result).toMatchObject({ version: V2, from: FROM_CACHED });
    expect(out).toMatch(new RegExp(`warning: could not reach the engine remote .*; using the newest cached wasm engine, ${V2}, which may not be the latest`));
  });

  it('4. serve with no remote named uses a local build (or none), with no network', async () => {
    twoVersions();
    vi.stubEnv('UA_WASM_ENGINE_REMOTE', undefined);
    const { result } = await resolve([], {});
    if (result) expect(result.from).toBe('a local build');
    expect(requests).toEqual([]);
  });

  it('4. an empty UA_WASM_ENGINE_REMOTE turns the remote off, for eject-wasm too', async () => {
    twoVersions();
    const { result } = await resolve([]);
    if (result) expect(result.from).toBe('a local build');
    expect(requests).toEqual([]);
  });
});

describe('--engine-version on the CLI', () => {
  it('cannot be combined with --engine, and needs the remote on', async () => {
    await expect(resolveEngine(parseArgs(['--engine-version', V1, '--engine', '/x']))).rejects.toThrow(/not both/);
    vi.stubEnv('UA_WASM_ENGINE_REMOTE', '');
    await expect(resolveEngine(parseArgs(['--engine-version', V1]))).rejects.toThrow(/needs the engine remote, and UA_WASM_ENGINE_REMOTE turns it off/);
  });

  it('refuses a version that is not major_minor_patch_build', async () => {
    await expect(resolveEngine(parseArgs(['--engine-version', '3.1.2']))).rejects.toThrow(/not a wasm engine version/);
  });

  it.each(['engine-version', 'engine', 'engine-remote'])('refuses --%s with no value, rather than falling back to a local engine', async (key) => {
    await expect(resolveEngine(parseArgs([`--${key}`]))).rejects.toThrow(`--${key} needs a value`);
  });

  it('resolves to the cached engine, with the version it was asked for', async () => {
    publishEngine(fakeEngine('eng3'), remoteRoot, V1);
    const cacheDir = temp();
    vi.stubEnv('UA_WASM_ENGINE_CACHE', cacheDir);
    const { result } = await quietly(() => resolveEngine(parseArgs(['--engine-version', V1, '--engine-remote', base])));
    expect(result).toEqual({ dir: join(cacheDir, 'eng3'), version: V1, from: '--engine-version' });
  });

  it('refuses an --engine folder with no engine, rather than falling back to another', async () => {
    await expect(resolveEngine(parseArgs(['--engine', temp()]))).rejects.toThrow(/holds no luna-engine\.js/);
    expect(await resolveEngine(parseArgs(['--engine', fakeEngine('eng4')]))).toEqual({ dir: expect.stringContaining('ua-cli-test-'), from: '--engine' });
  });
});

describe('eject-wasm with the engine remote', () => {
  /** Rewrites the scaffold's manifest.json through `edit`. */
  const editManifest = (dir: string, edit: (m: Record<string, unknown>) => void): void => {
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    edit(m);
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(m, null, 4));
  };
  const ejectedManifest = (out: string): Record<string, unknown> => JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')) as Record<string, unknown>;

  it('ejects an Add On with the engine its --engine-version names', async () => {
    publishEngine(fakeEngine('eng7', 'seven'), remoteRoot, V1);
    const { parent, dir } = await scaffold();
    const out = join(parent, 'demo-web');
    vi.stubEnv('UA_WASM_ENGINE_CACHE', temp());
    const { result, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine-version', V1, '--engine-remote', base, '--out', out])));
    expect(result, log).toBe(0);
    expect(log).toContain(`with wasm engine eng7 (version ${V1})`);
    expect(readFileSync(join(out, '__engine', 'luna-engine.wasm'), 'utf8')).toBe('seven');
    expect(ejectedManifest(out)['wasm_version']).toBe(V1);
  });

  it("by default ejects the latest engine, ignoring a wasm_version in the Add On's manifest, and stamps the ejected manifest only", async () => {
    publishEngine(fakeEngine('eng-old', 'old'), remoteRoot, V1);
    publishEngine(fakeEngine('eng-new', 'new'), remoteRoot, V2);
    latest = V2;
    const { parent, dir } = await scaffold();
    editManifest(dir, (m) => {
      m['wasm_version'] = V1;
      m['targets'] = ['window', 'wasm'];
    });
    const source = readFileSync(join(dir, 'manifest.json'), 'utf8');
    vi.stubEnv('UA_WASM_ENGINE_CACHE', temp());
    vi.stubEnv('UA_WASM_ENGINE', '');
    vi.stubEnv('UA_WASM_ENGINE_REMOTE', base);
    const out = join(parent, 'demo-web');
    const { result, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--out', out])));
    expect(result, log).toBe(0);
    expect(log).toContain(`with wasm engine eng-new (version ${V2}), chosen by ${FROM_LATEST}`);
    expect(log).not.toMatch(/does not list "wasm"/);
    expect(readFileSync(join(out, '__engine', 'luna-engine.wasm'), 'utf8')).toBe('new');
    expect(ejectedManifest(out)['wasm_version']).toBe(V2);
    // The Add On's manifest keeps its wasm_version; the eject only names the icon and screenshot it made.
    expect(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))).toEqual({ ...JSON.parse(source), icon: 'icon.png', screenshot: 'screenshot.png' });
  });

  it('refuses to eject, and says to install a newer SDK, when the remote has only a newer major', async () => {
    publishEngine(fakeEngine('eng9'), remoteRoot, NEXT);
    latest = NEXT;
    const { parent, dir } = await scaffold();
    vi.stubEnv('UA_WASM_ENGINE_CACHE', temp());
    vi.stubEnv('UA_WASM_ENGINE', '');
    const out = join(parent, 'demo-web');
    const { result, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine-remote', base, '--out', out])));
    expect(result).toBe(1);
    expect(log).toContain('install a newer LUNA Builder SDK');
    expect(existsSync(out)).toBe(false);
  });

  it('drops wasm_version from the ejected manifest when a local build is ejected', async () => {
    const { parent, dir } = await scaffold();
    editManifest(dir, (m) => void (m['wasm_version'] = V1));
    vi.stubEnv('UA_WASM_ENGINE', '');
    const out = join(parent, 'demo-web');
    const { result, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', out])));
    expect(result, log).toBe(0);
    expect(log).toMatch(/chosen by --engine/);
    expect(ejectedManifest(out)).not.toHaveProperty('wasm_version');
  });

  it('warns, but ejects, when the Add On does not list wasm in its targets', async () => {
    const { parent, dir } = await scaffold();
    vi.stubEnv('UA_WASM_ENGINE', '');
    const { result, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(result, log).toBe(0);
    expect(log).toMatch(/warning: .* does not list "wasm" in its "targets"/);
  });

  it('checks the Add On before it downloads anything', async () => {
    publishEngine(fakeEngine('eng8'), remoteRoot, V1);
    latest = V1;
    const { parent, dir } = await scaffold();
    vi.stubEnv('UA_WASM_ENGINE_CACHE', temp());
    const { result } = await quietly(() => ejectWasm(parseArgs([dir, '--engine-remote', base, '--out', parent])));
    expect(result).toBe(1);
    expect(requests).toEqual([]);
  });
});

describe('checkRemoteEngine', () => {
  it("checks every listed file's size with HEAD, downloading only the listing", async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    const folder = await checkRemoteEngine({ base, version: V1 });
    expect(folder).toEqual({ url: `${base}/${V1}/`, engineId: 'eng1', version: V1, files: 4, bytes: expect.any(Number), paths: ['build.json', 'luna-engine.js', 'luna-engine.wasm', 'plugins/uaudio_luna_channel.lunacomponent/plugin.wasm'] });
    expect(gets).toEqual([`/wasm/${V1}/files.json`]);
    expect(requests.filter((p) => p !== `/wasm/${V1}/files.json`).sort()).toEqual(
      ['build.json', 'luna-engine.js', 'luna-engine.wasm', 'plugins/uaudio_luna_channel.lunacomponent/plugin.wasm'].map((f) => `/wasm/${V1}/${f}`),
    );
  });

  it('names the files that are missing or of another size', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    rmSync(published(V1, 'plugins', 'uaudio_luna_channel.lunacomponent', 'plugin.wasm'));
    writeFileSync(published(V1, 'luna-engine.wasm'), 'truncated!');
    await expect(checkRemoteEngine({ base, version: V1 })).rejects.toThrow(
      `engine ${V1} on ${base} is incomplete: luna-engine.wasm is 10 bytes, not the 4 its listing says; plugins/uaudio_luna_channel.lunacomponent/plugin.wasm is missing`,
    );
  });

  it('accepts files the remote sends gzip-compressed, whose length is not the listed size', async () => {
    publishEngine(fakeEngine('eng1', 'x'.repeat(4096)), remoteRoot, V1);
    for (const f of ['luna-engine.js', 'luna-engine.wasm', 'build.json']) gzipped.add(`/wasm/${V1}/${f}`);
    await expect(checkRemoteEngine({ base, version: V1 })).resolves.toMatchObject({ engineId: 'eng1' });
    // Still missing is still missing.
    rmSync(published(V1, 'luna-engine.wasm'));
    await expect(checkRemoteEngine({ base, version: V1 })).rejects.toThrow(/luna-engine\.wasm is missing/);
  });

  it('says so when the remote has no folder for the version', async () => {
    await expect(checkRemoteEngine({ base, version: V1 })).rejects.toThrow(`the engine remote ${base} has no engine ${V1}`);
  });

  it('refuses a listing without the engine itself, or with a path outside the folder', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    editListing(V1, (l) => void delete l.files['luna-engine.wasm']);
    await expect(checkRemoteEngine({ base, version: V1 })).rejects.toThrow(/files\.json does not list luna-engine\.wasm/);
    publishEngine(fakeEngine('eng2'), remoteRoot, V2);
    editListing(V2, (l) => void (l.files['../latest.json'] = { sha256: '0'.repeat(64), size: 1 }));
    await expect(checkRemoteEngine({ base, version: V2 })).rejects.toThrow(/\.\./);
    expect(gets.filter((p) => !p.endsWith('files.json'))).toEqual([]);
  });
});

describe('eject-wasm --link-engine', () => {
  beforeEach(() => {
    vi.stubEnv('UA_WASM_ENGINE', '');
    vi.stubEnv('UA_WASM_ENGINE_REMOTE', base);
    // A linked eject caches nothing: an empty cache must stay empty.
    vi.stubEnv('UA_WASM_ENGINE_CACHE', cache = temp());
  });
  let cache = '';

  it("checks the Add On's requires_plugins against the linked engine's listing", async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    latest = V1;
    const { parent, dir } = await scaffold();
    const path = join(dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    manifest['requires_plugins'] = [{ name: 'Pultec EQP-1A', plugin_id: 'uaudio_pultec_eqp-1a' }];
    writeFileSync(path, JSON.stringify(manifest));
    const out = join(parent, 'site');
    const { result, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--out', out, '--link-engine'])));
    expect(result).toBe(1);
    expect(log).toMatch(/does not have plug-ins the Add On requires:\n {2}- Pultec EQP-1A \(uaudio_pultec_eqp-1a\)/);
    expect(log).toContain('The wasm engine has: uaudio_luna_channel.');
    expect(existsSync(out)).toBe(false);
  });

  it('links the pages to the latest engine on the remote, carrying no engine and no serve.py', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    publishEngine(fakeEngine('eng2'), remoteRoot, V2);
    latest = V2;
    const { parent, dir } = await scaffold();
    const out = join(parent, 'site');
    const { result, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--out', out, '--link-engine'])));
    expect(result, log).toBe(0);

    const page = readFileSync(join(out, 'index.html'), 'utf8');
    expect(page).toContain(`<meta name="luna-engine-url" content="/wasm/${V2}/">`);
    expect(page).toContain(ENGINE_META);
    expect(page).toContain(DEVTOOLS_OFF_META);
    const id = (JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { id: string }).id;
    expect(page).toContain(engineStoreMeta(engineStoreId(id)));
    expect(existsSync(join(out, '__engine'))).toBe(false);
    expect(existsSync(join(out, 'serve.py'))).toBe(false);
    expect(JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'))['wasm_version']).toBe(V2);
    const readme = readFileSync(join(out, 'README.txt'), 'utf8');
    expect(readme).toContain(`/wasm/${V2}/`);
    expect(readme).toContain(origin);
    expect(readme).toContain('without --link-engine');
    expect(existsSync(`${out}.zip`)).toBe(true);

    expect(log).toContain(`linked to wasm engine eng2 (version ${V2}) at /wasm/${V2}/, chosen by ${FROM_LATEST}; the engine is not included`);
    expect(log).toContain(`Host it on ${origin}`);
    expect(log).not.toContain('Run it');
    // Checked, not downloaded or cached.
    expect(gets).toEqual(['/wasm/latest.json', `/wasm/${V2}/files.json`]);
    expect(readdirSync(cache)).toEqual([]);
  });

  it('gives every page the same root-relative engine folder', () => {
    expect(engineUrlMeta('a/b/c.html', `/wasm/${V1}/`)).toBe(`<meta name="luna-engine-url" content="/wasm/${V1}/">`);
  });

  it('links the engine --engine-version names, from --engine-remote', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    publishEngine(fakeEngine('eng2'), remoteRoot, V2);
    latest = V2;
    vi.stubEnv('UA_WASM_ENGINE_REMOTE', 'https://elsewhere.invalid/x');
    const { parent, dir } = await scaffold();
    const out = join(parent, 'site');
    const { result, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--out', out, '--engine-version', V1, '--engine-remote', `${base}/`, '--link-engine'])));
    expect(result, log).toBe(0);
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain(`content="/wasm/${V1}/"`);
    expect(log).toContain('chosen by --engine-version');
    expect(gets).toEqual([`/wasm/${V1}/files.json`]);
  });

  it('refuses, writing nothing, when the engine on the remote is incomplete', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    latest = V1;
    rmSync(published(V1, 'luna-engine.js'));
    const { parent, dir } = await scaffold();
    const out = join(parent, 'site');
    const { result, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--out', out, '--link-engine'])));
    expect(result).toBe(1);
    expect(log).toContain(`Not ejected: engine ${V1} on ${base} is incomplete: luna-engine.js is missing`);
    expect(existsSync(out)).toBe(false);
  });

  it('refuses when the remote is unreachable, rather than using a cached engine', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    latest = V1;
    const { parent, dir } = await scaffold();
    expect((await quietly(() => ejectWasm(parseArgs([dir, '--out', join(parent, 'carried')])))).result).toBe(0);
    down = true;
    const out = join(parent, 'site');
    const { result } = await quietly(() => ejectWasm(parseArgs([dir, '--out', out, '--link-engine'])));
    expect(result).toBe(1);
    expect(existsSync(out)).toBe(false);
  });

  it('refuses a local build, the dev tools, a turned-off remote and a value, before any network', async () => {
    const { parent, dir } = await scaffold();
    const out = join(parent, 'site');
    const cases: [string[], RegExp][] = [
      [['--engine', fakeEngine()], /a local build can't be linked: .* --engine names a local build/],
      [['--devtools'], /--link-engine and --devtools can't be combined/],
      [['--engine-remote', ''], /--link-engine needs the engine remote, and --engine-remote "" turns it off/],
      [['--engine-version', `${WASM_ENGINE_MAJOR + 1}_0_0_1`], /supports only wasm engine/],
    ];
    for (const [extra, message] of cases) {
      const { result, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--out', out, '--link-engine', ...extra])));
      expect(result, extra.join(' ')).toBe(1);
      expect(log, extra.join(' ')).toMatch(message);
    }
    vi.stubEnv('UA_WASM_ENGINE', fakeEngine());
    expect((await quietly(() => ejectWasm(parseArgs([dir, '--out', out, '--link-engine'])))).out).toMatch(/UA_WASM_ENGINE names a local build/);
    vi.stubEnv('UA_WASM_ENGINE', '');
    vi.stubEnv('UA_WASM_ENGINE_REMOTE', '');
    expect((await quietly(() => ejectWasm(parseArgs([dir, '--out', out, '--link-engine'])))).out).toMatch(/an empty UA_WASM_ENGINE_REMOTE turns it off/);
    // "--link-engine <folder>" would take the folder as the flag's value.
    const valued = await quietly(() => ejectWasm(parseArgs(['--link-engine', dir, '--out', out])));
    expect(valued.result).toBe(1);
    expect(valued.out).toMatch(/--link-engine takes no value/);
    expect(requests).toEqual([]);
    expect(existsSync(out)).toBe(false);
  });

  it('is left out of later packs and ejects, and replaced by a later eject', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    latest = V1;
    const { parent, dir } = await scaffold();
    const out = join(dir, 'site');
    expect((await quietly(() => ejectWasm(parseArgs([dir, '--out', out, '--link-engine'])))).result).toBe(0);
    expect(isEjectOutput(out)).toBe(true);
    expect((await quietly(() => ejectWasm(parseArgs([dir, '--out', out, '--link-engine'])))).result).toBe(0);
    expect(existsSync(join(out, 'site'))).toBe(false);
    const lunaaddon = join(parent, 'demo.lunaaddon');
    expect((await quietly(() => pack(parseArgs([dir, '--out', lunaaddon])))).result).toBe(0);
    expect(readFileSync(lunaaddon).includes(Buffer.from('site/README.txt'))).toBe(false);
    // A carried eject may replace a linked one.
    expect((await quietly(() => ejectWasm(parseArgs([dir, '--out', out])))).result).toBe(0);
    expect(existsSync(join(out, 'serve.py'))).toBe(true);
  });

  it('resolves the folder path under the remote base', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    latest = V1;
    const linked = await resolveLinkedEngine(parseArgs(['--engine-remote', `${base}//`]));
    expect(linked).toMatchObject({ base, path: `/wasm/${V1}/`, url: `${base}/${V1}/`, engineId: 'eng1', from: FROM_LATEST });
  });
});

/** Every file of a zip by name, inflated (folders left out), read through its central directory. */
function unzip(zip: Buffer): Map<string, string> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = zip.readUInt32LE(end + 16);
  const out = new Map<string, string>();
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const dataAt = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(dataAt, dataAt + size);
    if (!name.endsWith('/')) out.set(name, (method === 8 ? inflateRawSync(body) : body).toString('utf8'));
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return out;
}

describe('pack --web', () => {
  beforeEach(() => {
    vi.stubEnv('UA_WASM_ENGINE', '');
    vi.stubEnv('UA_WASM_ENGINE_REMOTE', base);
    vi.stubEnv('UA_WASM_ENGINE_CACHE', temp());
  });

  /** A scaffold whose manifest says it also runs on the web (`"targets": [<target>, "wasm"]`), and edited by `edit`. */
  async function webAddOn(edit: (m: Record<string, unknown>) => void = () => {}): Promise<{ parent: string; dir: string }> {
    const scaffolded = await scaffold();
    const path = join(scaffolded.dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    manifest['targets'] = [manifest['target'] ?? 'window', 'wasm'];
    edit(manifest);
    writeFileSync(path, JSON.stringify(manifest, null, 2));
    return scaffolded;
  }

  it('makes one .lunaaddon under the Add On\'s own name, linked to the latest engine, and reports what it linked', async () => {
    publishEngine(fakeEngine('eng2'), remoteRoot, V2);
    latest = V2;
    const { parent, dir } = await webAddOn();
    const out = join(parent, 'demo.lunaaddon');
    const { result, out: log } = await quietly(() => pack(parseArgs([dir, '--out', out, '--web'])));
    expect(result, log).toBe(0);

    const files = unzip(readFileSync(out));
    // The top folder is the Add On's, as a plain pack names it, so it installs over the same Add On.
    expect([...files.keys()].every((name) => name.startsWith('demo/'))).toBe(true);
    const page = files.get('demo/index.html')!;
    expect(page).toContain(ENGINE_META);
    expect(page).toContain(`<meta name="luna-engine-url" content="/wasm/${V2}/">`);
    expect(page).toContain(DEVTOOLS_OFF_META);
    const manifestId = (JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { id: string }).id;
    expect(page).toContain(engineStoreMeta(engineStoreId(manifestId)));
    expect(JSON.parse(files.get('demo/manifest.json')!)['wasm_version']).toBe(V2);
    expect(files.get('demo/vendor/luna.global.js')).toBe(readFileSync(bundlePath()!, 'utf8'));
    expect([...files.keys()].filter((n) => /README\.txt|serve\.py|__engine/.test(n))).toEqual([]);
    // Only the file: no ejected folder or zip beside it.
    expect(readdirSync(parent).sort()).toEqual(['demo', 'demo.lunaaddon']);

    const id = (JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { id: string }).id;
    expect(log).toContain(`for LUNA and the web -> ${out}`);
    expect(log).toContain(`Manifest id: ${id}`);
    expect(log).toContain(`SDK:         ${sdkVersion()}`);
    expect(log).toContain(`Wasm engine: ${V2} (eng2), the latest on the remote; linked, not included`);
    expect(log).toContain('Plug-ins:    none required');
    expect(log).toContain(`Web storage: its own (${engineStoreId(id)})`);
    expect(log).toContain(`it runs only on ${origin}`);
    expect(log).toContain('uploads nothing');
    expect(gets).toEqual(['/wasm/latest.json', `/wasm/${V2}/files.json`]);
  });

  it('links the engine --engine-version pins', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    publishEngine(fakeEngine('eng2'), remoteRoot, V2);
    latest = V2;
    const { parent, dir } = await webAddOn();
    const out = join(parent, 'demo.lunaaddon');
    const { result, out: log } = await quietly(() => pack(parseArgs([dir, '--out', out, '--web', '--engine-version', V1])));
    expect(result, log).toBe(0);
    expect(unzip(readFileSync(out)).get('demo/index.html')).toContain(`content="/wasm/${V1}/"`);
    expect(log).toContain(`Wasm engine: ${V1} (eng1), pinned by --engine-version`);
  });

  it('says the engine has the plug-ins the Add On requires', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    latest = V1;
    const { parent, dir } = await webAddOn((m) => void (m['requires_plugins'] = [{ plugin_id: 'uaudio_luna_channel' }]));
    const { result, out: log } = await quietly(() => pack(parseArgs([dir, '--out', join(parent, 'x.lunaaddon'), '--web'])));
    expect(result, log).toBe(0);
    expect(log).toContain('Plug-ins:    the wasm engine has every required one');
  });

  it('refuses, writing nothing, when the engine lacks a required plug-in, and offers no way past it', async () => {
    publishEngine(fakeEngine('eng1'), remoteRoot, V1);
    latest = V1;
    const { parent, dir } = await webAddOn((m) => void (m['requires_plugins'] = [{ name: 'Pultec EQP-1A', plugin_id: 'uaudio_pultec_eqp-1a' }]));
    const out = join(parent, 'demo.lunaaddon');
    const { result, out: log } = await quietly(() => pack(parseArgs([dir, '--out', out, '--web'])));
    expect(result).toBe(1);
    expect(log).toMatch(/Not packed; the wasm engine does not have plug-ins the Add On requires:\n {2}- Pultec EQP-1A \(uaudio_pultec_eqp-1a\)/);
    expect(log).toContain('leave out --web');
    expect(log).not.toContain('--allow-missing-plugins');
    expect(existsSync(out)).toBe(false);
  });

  it('packs for LUNA only, with no network, without --web or without "wasm" in targets', async () => {
    const plain = (files: Map<string, string>): void => {
      expect(files.get('demo/index.html')).not.toContain('luna-engine');
      expect(JSON.parse(files.get('demo/manifest.json')!)['wasm_version']).toBeUndefined();
    };
    const web = await webAddOn();
    const out = join(web.parent, 'demo.lunaaddon');
    const noSwitch = await quietly(() => pack(parseArgs([web.dir, '--out', out])));
    expect(noSwitch.result, noSwitch.out).toBe(0);
    expect(noSwitch.out).not.toContain('for LUNA and the web');
    plain(unzip(readFileSync(out)));

    const desktop = await scaffold();
    const out2 = join(desktop.parent, 'demo.lunaaddon');
    const noTarget = await quietly(() => pack(parseArgs([desktop.dir, '--out', out2, '--web'])));
    expect(noTarget.result, noTarget.out).toBe(0);
    expect(noTarget.out).toMatch(/warning: --web packs for the web only an Add On that lists "wasm" in its "targets".*packing it for LUNA only/);
    plain(unzip(readFileSync(out2)));
    expect(requests).toEqual([]);
  });

  it("refuses eject-wasm's own flags and a value for --web, before any network", async () => {
    const { parent, dir } = await webAddOn();
    const out = join(parent, 'demo.lunaaddon');
    const cases: [string[], RegExp][] = [
      [['--web', '--engine', fakeEngine()], /pack --web takes no --engine: .*local build/],
      [['--web', '--devtools'], /pack --web takes no --devtools/],
      [['--web', '--allow-missing-plugins'], /pack --web takes no --allow-missing-plugins/],
      [['--web', '--link-engine'], /pack --web takes no --link-engine/],
    ];
    for (const [extra, message] of cases) {
      const { result, out: log } = await quietly(() => pack(parseArgs([dir, '--out', out, ...extra])));
      expect(result, extra.join(' ')).toBe(1);
      expect(log, extra.join(' ')).toMatch(message);
    }
    const valued = await quietly(() => pack(parseArgs(['--web', dir, '--out', out])));
    expect(valued.result).toBe(1);
    expect(valued.out).toMatch(/--web takes no value/);
    expect(requests).toEqual([]);
    expect(existsSync(out)).toBe(false);
  });

  it('refuses when the remote is unreachable', async () => {
    down = true;
    const { parent, dir } = await webAddOn();
    const out = join(parent, 'demo.lunaaddon');
    const { result, out: log } = await quietly(() => pack(parseArgs([dir, '--out', out, '--web'])));
    expect(result).toBe(1);
    expect(log).toMatch(/^Not packed: /m);
    expect(existsSync(out)).toBe(false);
  });
});
