/**
 * @hidden Wasm support is not released: nothing here is in `usage()` or the shipped docs.
 *
 * Wasm engines on a remote, one folder per engine version, and the per-user cache that
 * `ua-builder serve` and `ua-builder eject-wasm` use them from (see engine.ts).
 *
 * The remote is any static host (an S3 bucket behind CloudFront needs nothing more); `base` is its
 * URL (see engine.ts for the default). An engine version is `major_minor_patch_build`
 * (`1_0_0_10`: the engine build's own version and build number, its Bamboo release name), and names the engine's folder:
 *
 *   <base>/latest.json                      {@link LatestEngines}: the latest engine of each major
 *   <base>/<version>/files.json             {@link EngineFiles} ({@link LISTING_FILE})
 *   <base>/<version>/<path>                 the engine's files (luna-engine.js, .wasm, build.json, plugins/...)
 *
 * The folders are what an ejected site links to, unpacked, on the same origin, so the remote that
 * names the latest engine is also the one its files come from. Whoever publishes a version uploads
 * its folder first and updates `latest.json` last, so the latest never names a folder that is still
 * arriving.
 *
 * A published folder never changes and is never deleted, so a site ejected against an older
 * engine keeps working, and a folder is never fetched twice. A document in a schema other than
 * {@link SCHEMA} is refused, not guessed at.
 *
 * The cache is keyed by `engine_id` (from `files.json`): two versions that ship the same engine
 * share one copy, and two remotes with different engines under one version do not mix. It also
 * remembers, per remote, which engine each version is ({@link KNOWN_FILE}), so a version already
 * resolved needs no network at all, and an unreachable remote can fall back to the newest engine
 * it has seen there ({@link resolveLatestEngine}).
 */
import { createHash } from 'node:crypto';
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { engineFiles, engineIdOf, listsFiles, readEngineId } from './engine-build';
import { errorMessage, flagString, safeJoin, type Args } from './util';

/** Env var overriding where downloaded engines are kept. */
export const ENGINE_CACHE_ENV = 'UA_WASM_ENGINE_CACHE';
/** In the cache folder: `{ "schema": 1, "remotes": { "<base>": { "1_0_0_10": "<engine_id>" } } }`. */
const KNOWN_FILE = 'engine-versions.json';

/**
 * `<base>/<version>/files.json`: every file of that engine, e.g.
 * `{ "schema": 1, "engine_version": "1_0_0_10", "engine_id": "ec812618e67b", "files": { "luna-engine.wasm": { "sha256": "…", "size": 21750000 } } }`.
 */
export interface EngineFiles {
  schema: 1;
  /** The engine version, `major_minor_patch_build`: the same as the folder's name. */
  engine_version: string;
  /** The build's id, as in its `build.json`. */
  engine_id: string;
  /** `/`-separated path under the engine folder to its SHA-256 (hex) and size in bytes. */
  files: Record<string, { sha256: string; size: number }>;
}

/** The file in the remote's base folder that names its latest engines. */
export const LATEST_FILE = 'latest.json';

/**
 * The file in each version folder on the remote that lists the engine's files ({@link EngineFiles}).
 * The engine build may come to write it itself, under another name: change it here.
 */
export const LISTING_FILE = 'files.json';
/** In a cached engine folder: its listing, written last, so a folder with it is complete. */
const CACHED_LISTING = 'files.json';
/** The files every engine must have; a listing without them is refused. */
const REQUIRED_FILES = ['luna-engine.js', 'luna-engine.wasm'];

/**
 * `<base>/latest.json`: the latest engine version of each major, keyed by the major, e.g.
 * `{ "schema": 1, "latest": { "1": "1_0_0_10" } }`. Per major, so an SDK keeps getting the newest
 * engine it supports after a newer major is published.
 */
export interface LatestEngines {
  schema: 1;
  latest: Record<string, string>;
}

/** An engine from the remote, in the cache: a local folder holding `luna-engine.js`. */
export interface ResolvedEngine {
  dir: string;
  engineId: string;
  /** Its version, as the remote names its folder: `1_0_0_10`. */
  version: string;
  /** Set when the remote could not be reached and this is the newest engine cached from it. */
  offline?: { reason: string };
}

/** A folder name: no separators, and not `.` or `..` (it may not start with a dot). */
const ENGINE_ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
/** `major_minor_patch_build`, each a number. */
const ENGINE_VERSION = /^\d+_\d+_\d+_\d+$/;
/** How long a request may go without receiving data before it is given up. */
const IDLE_TIMEOUT_MS = 30_000;
/** The only remote format this CLI reads and writes; a later one is refused rather than guessed at. */
const SCHEMA = 1;

/** Refuses `doc` unless it declares the schema this CLI understands. */
function checkSchema(doc: unknown, what: string): void {
  const schema = (doc as { schema?: unknown } | null | undefined)?.schema;
  if (schema === SCHEMA) return;
  if (typeof schema === 'number' && schema > SCHEMA) throw new Error(`${what} uses schema ${schema}, and this ua-builder reads only schema ${SCHEMA}; update the LUNA Builder SDK`);
  throw new Error(`${what} has no usable schema (expected ${SCHEMA}, got ${JSON.stringify(schema)})`);
}

/** `version` once it is checked to be `major_minor_patch_build`, e.g. `1_0_0_10`. */
export function checkEngineVersion(version: string): string {
  const v = version.trim();
  if (!ENGINE_VERSION.test(v)) throw new Error(`"${version}" is not a wasm engine version (expected major_minor_patch_build, e.g. 1_0_0_10)`);
  return v;
}

/** The major version of engine `version`: `1` for `1_0_0_10`. */
export function engineMajor(version: string): number {
  return Number(checkEngineVersion(version).split('_')[0]);
}

/** Orders engine versions oldest first, comparing each number in turn. */
export function compareEngineVersions(a: string, b: string): number {
  const pa = checkEngineVersion(a).split('_').map(Number);
  const pb = checkEngineVersion(b).split('_').map(Number);
  for (let i = 0; i < pa.length; i++) {
    if (pa[i] !== pb[i]) return pa[i]! - pb[i]!;
  }
  return 0;
}

/** Where downloaded engines live: `UA_WASM_ENGINE_CACHE`, else the platform's per-user cache folder. */
export function engineCacheDir(): string {
  const env = process.env[ENGINE_CACHE_ENV];
  if (env) return resolve(env);
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'ua-builder', 'engines');
  if (process.platform === 'win32') return join(process.env['LOCALAPPDATA'] ?? join(homedir(), 'AppData', 'Local'), 'ua-builder', 'engines');
  return join(process.env['XDG_CACHE_HOME'] ?? join(homedir(), '.cache'), 'ua-builder', 'engines');
}

/** What {@link resolveRemoteEngine} and {@link resolveLatestEngine} take. */
export interface RemoteOptions {
  /** The remote's base URL. */
  base: string;
  /** Default: {@link engineCacheDir}. */
  cacheDir?: string;
  /** Progress lines (a download). */
  log?: (line: string) => void;
  idleTimeoutMs?: number;
}

/**
 * Finds engine `version` (`1_0_0_10`) and returns its cached folder. A version this cache has
 * already resolved from `base`, with its engine still cached, is answered with no network.
 * Otherwise the version's `files.json` is read, and the engine is downloaded and hash-checked
 * into the cache when it is not there.
 *
 * @throws Error when `version` is not `major_minor_patch_build`, or the remote has no folder for it.
 * @throws Error when a file is missing, has the wrong size or hash, or names a path outside the engine folder.
 */
export async function resolveRemoteEngine(options: RemoteOptions & { version: string }): Promise<ResolvedEngine> {
  const { base, cacheRoot, log, idleMs } = remoteSetup(options);
  const version = checkEngineVersion(options.version);
  const remembered = cachedEngine(cacheRoot, base, version);
  if (remembered) return remembered;

  const engineUrl = `${base}/${version}`;
  const listing = await fetchListing(base, version, idleMs);
  const dir = join(cacheRoot, listing.engine_id);
  // A finished download is renamed into place in one step, so a folder with its listing is complete.
  if (!existsSync(join(dir, CACHED_LISTING))) await downloadEngine(engineUrl, listing, dir, log, idleMs);
  remember(cacheRoot, base, version, listing.engine_id);
  return { dir, engineId: listing.engine_id, version };
}

/**
 * The remote's latest engine of `major`, as its `latest.json` names it; downloaded into the cache
 * as {@link resolveRemoteEngine} does. When the remote cannot be reached at all (no HTTP answer),
 * the newest engine of `major` this cache has resolved from `base` stands in for it, marked
 * {@link ResolvedEngine.offline}: it was on the remote once, and published engines are never
 * removed.
 *
 * @throws Error when the remote has no engine of `major` but has a newer one: this SDK is too old.
 * @throws Error when the remote has no engine of `major` or newer: none has been published yet.
 * @throws Error when the remote answers without a usable `latest.json`, or cannot be reached with
 *   nothing of `major` cached from it.
 */
export async function resolveLatestEngine(options: RemoteOptions & { major: number }): Promise<ResolvedEngine> {
  const { base, cacheRoot, idleMs } = remoteSetup(options);
  const { major } = options;
  let latest: Record<number, string>;
  try {
    latest = await latestEngineVersions(base, idleMs);
  } catch (err) {
    if ((err as { status?: number }).status !== undefined) throw err;
    const fallback = newestCached(cacheRoot, base, major);
    if (!fallback) throw new Error(`${errorMessage(err)}, and no wasm engine ${major}_* from it is cached`);
    return { ...fallback, offline: { reason: errorMessage(err) } };
  }
  return resolveRemoteEngine({ ...options, version: pickLatest(latest, major, base) });
}

/**
 * The version `latest` (from {@link latestEngineVersions}) names for `major`.
 *
 * @throws Error when it names none: the remote has a newer major only (this SDK is too old), or no
 *   engine of `major` has been published.
 */
export function pickLatest(latest: Record<number, string>, major: number, base: string): string {
  const version = latest[major];
  if (version !== undefined) return version;
  const newest = Object.keys(latest).map(Number).sort((a, b) => b - a)[0];
  if (newest !== undefined && newest > major) {
    throw new Error(`the latest wasm engine on ${base} is ${latest[newest]!}, and this LUNA Builder SDK supports only wasm engine ${major}; install a newer LUNA Builder SDK`);
  }
  throw new Error(`this LUNA Builder SDK needs wasm engine ${major}, and ${base} has none; no engine ${major} has been published yet`);
}

/** A linked engine's version folder on the remote, checked by {@link checkRemoteEngine}. */
export interface RemoteEngineFolder {
  /** The folder's URL, ending in `/`. */
  url: string;
  engineId: string;
  version: string;
  /** How many files it lists, and their total size in bytes. */
  files: number;
  bytes: number;
  /** The paths it lists, sorted. */
  paths: string[];
}

/**
 * Checks that engine `version`'s folder on the remote is complete without downloading the engine:
 * reads its listing, then asks the remote for each listed file (a HEAD request) and checks it is
 * there at the listed size. Nothing is written to the cache. For `eject-wasm --link-engine`, whose
 * pages load the engine from that folder.
 *
 * @throws Error when the remote has no folder for `version`, its listing is unusable or leaves out
 *   a required file, or a listed file is missing or has another size.
 */
export async function checkRemoteEngine(options: Pick<RemoteOptions, 'base' | 'idleTimeoutMs'> & { version: string; concurrency?: number }): Promise<RemoteEngineFolder> {
  const base = options.base.replace(/\/+$/, '');
  const idleMs = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  const version = checkEngineVersion(options.version);
  const listing = await fetchListing(base, version, idleMs);
  const url = `${base}/${version}/`;
  const files = Object.entries(listing.files);
  for (const [path] of files) checkEnginePath(path);
  const missing = REQUIRED_FILES.filter((f) => !listing.files[f]);
  if (missing.length) throw new Error(`${url}${LISTING_FILE} does not list ${missing.join(' or ')}`);

  const problems: string[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < files.length) {
      const [path, expected] = files[next++]!;
      const size = await remoteSize(`${url}${encodePath(path)}`, idleMs);
      if (size === 'missing') problems.push(`${path} is missing`);
      else if (size !== undefined && size !== expected.size) problems.push(`${path} is ${size} bytes, not the ${expected.size} its listing says`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.concurrency ?? 6, files.length) }, worker));
  if (problems.length) {
    problems.sort();
    throw new Error(`engine ${version} on ${base} is incomplete: ${problems.slice(0, 5).join('; ')}${problems.length > 5 ? `; and ${problems.length - 5} more` : ''}`);
  }
  return { url, engineId: listing.engine_id, version, files: files.length, bytes: files.reduce((n, [, f]) => n + f.size, 0), paths: files.map(([p]) => p).sort() };
}

/**
 * The listing of engine `version` on `base`, checked ({@link engineListing}).
 *
 * @throws Error when the remote has no folder for `version` (a static host answers 403 rather than
 *   404 for a missing file when it may not list the bucket), or the listing is unusable.
 */
async function fetchListing(base: string, version: string, idleMs: number): Promise<EngineFiles> {
  const url = `${base}/${version}/${LISTING_FILE}`;
  let doc: unknown;
  try {
    doc = await fetchJson(url, idleMs);
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 404 || status === 403) throw new Error(`the engine remote ${base} has no engine ${version} (${errorMessage(err)})`);
    throw err;
  }
  return engineListing(doc, url, version);
}

/**
 * The remote's latest engine of each major, from `<base>/latest.json`: major to version
 * (`{ 1: "1_0_0_10" }`). Each version is checked to be of the major it is listed under.
 *
 * @throws Error with `status` when the remote answers without a `latest.json` (a static host
 *   answers 403 for a missing file).
 * @throws Error when `latest.json` is in another schema or names something that is not a version
 *   of its major.
 * @throws Error without `status` when the remote cannot be reached.
 */
export async function latestEngineVersions(base: string, timeoutMs: number = IDLE_TIMEOUT_MS): Promise<Record<number, string>> {
  const root = base.replace(/\/+$/, '');
  const url = `${root}/${LATEST_FILE}`;
  let doc: unknown;
  try {
    doc = await fetchJson(url, timeoutMs);
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status !== undefined) throw Object.assign(new Error(`the engine remote ${root} does not name its latest engines (${errorMessage(err)})`), { status });
    // fetchBytes() puts the URL first; the remote's base already names it.
    throw new Error(`could not reach the engine remote ${root}: ${errorMessage(err).replace(`${url}: `, '')}`);
  }
  checkSchema(doc, url);
  const listed = (doc as Partial<LatestEngines>).latest;
  if (!listed || typeof listed !== 'object' || Array.isArray(listed)) throw new Error(`${url} has no "latest" object`);
  const out: Record<number, string> = {};
  for (const [key, version] of Object.entries(listed)) {
    const ok = /^\d+$/.test(key) && typeof version === 'string' && ENGINE_VERSION.test(version) && engineMajor(version) === Number(key);
    if (!ok) throw new Error(`${url} lists ${JSON.stringify(version)} as the latest engine ${key}, which is not a version of that major`);
    out[Number(key)] = version;
  }
  return out;
}

/** The options every remote lookup shares, with their defaults applied. */
function remoteSetup(options: RemoteOptions): { base: string; cacheRoot: string; log: (line: string) => void; idleMs: number } {
  return {
    base: options.base.replace(/\/+$/, ''),
    cacheRoot: options.cacheDir ?? engineCacheDir(),
    log: options.log ?? (() => undefined),
    idleMs: options.idleTimeoutMs ?? IDLE_TIMEOUT_MS,
  };
}

/** The engine this cache has already resolved `version` from `base` to, when it is still cached; no network. */
function cachedEngine(cacheRoot: string, base: string, version: string): ResolvedEngine | undefined {
  const id = readKnown(cacheRoot).remotes[base]?.[version];
  return id !== undefined && ENGINE_ID.test(id) && existsSync(join(cacheRoot, id, CACHED_LISTING)) ? { dir: join(cacheRoot, id), engineId: id, version } : undefined;
}

/** The newest engine of `major` this cache has resolved from `base` and still holds; no network. */
function newestCached(cacheRoot: string, base: string, major: number): ResolvedEngine | undefined {
  const versions = Object.keys(readKnown(cacheRoot).remotes[base] ?? {})
    .filter((v) => ENGINE_VERSION.test(v) && engineMajor(v) === major)
    .sort(compareEngineVersions)
    .reverse();
  for (const v of versions) {
    const hit = cachedEngine(cacheRoot, base, v);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * The fetched `files.json` (from `url`) of engine `version`'s folder, once its schema, version
 * and `engine_id` are checked.
 */
function engineListing(doc: unknown, url: string, version: string): EngineFiles {
  checkSchema(doc, url);
  const listing = doc as Partial<EngineFiles>;
  if (listing.engine_version !== version) throw new Error(`${url} is for engine ${JSON.stringify(listing.engine_version)}, not ${version}`);
  if (typeof listing.engine_id !== 'string' || !ENGINE_ID.test(listing.engine_id)) throw new Error(`${url} names an invalid engine_id ${JSON.stringify(listing.engine_id)}`);
  if (!listing.files || typeof listing.files !== 'object') throw new Error(`${url} lists no files`);
  return listing as EngineFiles;
}

/**
 * Downloads the engine `listing` describes, from `engineUrl`, into `dir`. Each file streams to
 * disk and is hashed as it arrives; any failure leaves nothing behind.
 */
async function downloadEngine(engineUrl: string, listing: EngineFiles, dir: string, log: (line: string) => void, idleMs: number): Promise<void> {
  const { engine_id: engineId, engine_version: version } = listing;
  const files = Object.entries(listing.files);
  const total = files.reduce((n, [, f]) => n + (f.size ?? 0), 0);
  log(`Downloading wasm engine ${version} (${engineId}, ${(total / 1e6).toFixed(1)} MB) from ${engineUrl}`);

  mkdirSync(dirname(dir), { recursive: true });
  const partial = `${dir}.partial-${process.pid}-${Date.now()}`;
  try {
    for (const [path, expected] of files) {
      const target = safeEnginePath(partial, path);
      mkdirSync(dirname(target), { recursive: true });
      const got = await fetchToFile(`${engineUrl}/${encodePath(path)}`, target, expected.size, idleMs);
      if (got.size !== expected.size) throw new Error(`${path}: expected ${expected.size} bytes, got ${got.size}`);
      if (got.sha256 !== expected.sha256) throw new Error(`${path}: hash mismatch (expected ${expected.sha256}, got ${got.sha256})`);
    }
    // The listing may leave a file out; an engine missing one of these would be cached as complete.
    for (const required of REQUIRED_FILES) {
      if (!existsSync(join(partial, required))) throw new Error(`${LISTING_FILE} does not list ${required}`);
    }
    const builtId = readEngineId(partial);
    if (builtId !== engineId) throw new Error(`its build.json says engine ${builtId ?? '(none)'}, not ${engineId}`);
    writeFileSync(join(partial, CACHED_LISTING), JSON.stringify(listing, null, 2));
    try {
      renameSync(partial, dir);
    } catch (err) {
      // Another process finished the same download first; its copy is identical.
      if (!existsSync(join(dir, CACHED_LISTING))) throw err;
      rmSync(partial, { recursive: true, force: true });
    }
  } catch (err) {
    rmSync(partial, { recursive: true, force: true });
    throw new Error(`could not download wasm engine ${version} (${engineId}): ${errorMessage(err)}`);
  }
}

/** What {@link KNOWN_FILE} holds: per remote base URL, engine version to `engine_id`. */
interface KnownVersions {
  schema: 1;
  remotes: Record<string, Record<string, string>>;
}

/** The cache's {@link KNOWN_FILE}; a missing, unreadable or other-schema one counts as empty. */
function readKnown(cacheRoot: string): KnownVersions {
  try {
    const doc = JSON.parse(readFileSync(join(cacheRoot, KNOWN_FILE), 'utf8')) as Partial<KnownVersions>;
    if (doc.schema === SCHEMA && doc.remotes && typeof doc.remotes === 'object') return doc as KnownVersions;
  } catch {
    /* a cache: start again */
  }
  return { schema: SCHEMA, remotes: {} };
}

/** Records that `base` maps engine `version` to `engineId`. A published mapping never changes. */
function remember(cacheRoot: string, base: string, version: string, engineId: string): void {
  const known = readKnown(cacheRoot);
  if (known.remotes[base]?.[version] === engineId) return;
  known.remotes[base] = { ...known.remotes[base], [version]: engineId };
  mkdirSync(cacheRoot, { recursive: true });
  // Written aside and renamed, so a reader never sees half a file.
  const tmp = join(cacheRoot, `${KNOWN_FILE}.${process.pid}`);
  writeFileSync(tmp, JSON.stringify(known, null, 2));
  renameSync(tmp, join(cacheRoot, KNOWN_FILE));
}

/**
 * Publishes the engine build in `engineDir` to the remote folder `remoteDir` as engine `version`,
 * in `<version>/`, for a local test remote; the real remotes are written only by the engine
 * deploy. Writes the same files `eject-wasm` copies (the stage's test page and servers stay
 * behind), then their `files.json`, then names `version` in `latest.json` when it is the newest
 * of its major there (`latest` in the result). Publishing the same engine to the same version
 * again changes no engine file.
 *
 * @throws Error when `engineDir` is not an engine build or has no `engine_id` in its build.json.
 * @throws Error when its build.json lists its files (`files`) and its `engine_id` is not theirs.
 * @throws Error when `version` is already published with a different engine (a published folder never changes).
 */
export function publishEngine(engineDir: string, remoteDir: string, version: string): { engineId: string; version: string; added: boolean; latest: boolean } {
  const v = checkEngineVersion(version);
  const dir = resolve(engineDir);
  const files = engineFiles(dir);
  const engineId = readEngineId(dir);
  if (engineId === undefined || !ENGINE_ID.test(engineId)) throw new Error(`${engineDir} has no usable engine_id in its build.json, so it cannot be published`);
  const entries: EngineFiles['files'] = {};
  for (const f of files) {
    const data = readFileSync(f.file);
    entries[f.path] = { sha256: createHash('sha256').update(data).digest('hex'), size: data.length };
  }
  // A build.json that lists its files names the id of exactly those, so a mismatch means a file was
  // changed after the build; the cache keys engines by id, so it would be cached as the wrong one.
  // (One written before it listed them may cover other files than the ones taken here.)
  if (listsFiles(dir)) {
    const actual = engineIdOf(Object.fromEntries(Object.entries(entries).map(([path, e]) => [path, e.sha256])));
    if (actual !== engineId) throw new Error(`${engineDir}'s build.json says engine ${engineId}, but its files are engine ${actual}; rebuild it`);
  }

  // The listing is written last, so its presence means the folder is published; a folder without
  // one is a publish that failed part way, and is written over.
  const engineOut = join(remoteDir, v);
  const listingPath = join(engineOut, LISTING_FILE);
  if (existsSync(listingPath)) {
    const current = JSON.parse(readFileSync(listingPath, 'utf8')) as Partial<EngineFiles>;
    checkSchema(current, listingPath);
    if (current.engine_id === engineId) return { engineId, version: v, added: false, latest: markLatest(remoteDir, v) };
    throw new Error(`engine ${v} is already published as ${String(current.engine_id)}; a published engine never changes`);
  }
  for (const f of files) {
    const target = safeEnginePath(engineOut, f.path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(f.file, target);
  }
  const listing: EngineFiles = { schema: SCHEMA, engine_version: v, engine_id: engineId, files: entries };
  writeFileSync(listingPath, JSON.stringify(listing, null, 2));
  return { engineId, version: v, added: true, latest: markLatest(remoteDir, v) };
}

/**
 * Names `version` in `remoteDir`'s `latest.json` when it is newer than the version listed for its
 * major (or none is); returns whether `version` is the latest of its major afterwards.
 */
function markLatest(remoteDir: string, version: string): boolean {
  const path = join(remoteDir, LATEST_FILE);
  let doc: LatestEngines = { schema: SCHEMA, latest: {} };
  if (existsSync(path)) {
    const current = JSON.parse(readFileSync(path, 'utf8')) as Partial<LatestEngines>;
    checkSchema(current, path);
    doc = { schema: SCHEMA, latest: { ...current.latest } };
  }
  const major = String(engineMajor(version));
  const listed = doc.latest[major];
  if (listed !== undefined && compareEngineVersions(listed, version) >= 0) return listed === version;
  doc.latest[major] = version;
  const tmp = `${path}.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(doc, null, 2));
  renameSync(tmp, path);
  return true;
}

/**
 * `ua-builder publish-engine <engine dir> --engine-version <version> --to <remote folder>`.
 * Internal: builds a local test remote (DEVELOPING.md). The real remotes are written only by
 * the engine deploy.
 */
export async function publishEngineCommand(args: Args): Promise<number> {
  const engineDir = args.positional[0];
  const to = flagString(args, 'to');
  const version = flagString(args, 'engine-version');
  if (!engineDir || !to || !version) {
    console.error('usage: ua-builder publish-engine <engine dir> --engine-version <major_minor_patch_build> --to <remote folder>');
    return 2;
  }
  try {
    const r = publishEngine(engineDir, resolve(to), version);
    console.log(`${r.added ? 'Published' : 'Already published:'} wasm engine ${r.version} (${r.engineId}) in ${resolve(to)}${r.latest ? `, the latest engine ${engineMajor(r.version)}` : ''}`);
    return 0;
  } catch (err) {
    console.error(`Not published: ${errorMessage(err)}`);
    return 1;
  }
}

/** Refuses `path` (from a remote listing) unless it is plainly a relative, `/`-separated file path. */
function checkEnginePath(path: string): void {
  const plain = path && !isAbsolute(path) && !path.includes('\\') && !path.split('/').some((p) => p === '..' || p === '' || p === '.');
  if (!plain) throw new Error(`refusing engine file path "${path}"`);
}

/** `path` (from a remote listing) as a file under `root`, refusing anything that is not plainly one. */
function safeEnginePath(root: string, path: string): string {
  checkEnginePath(path);
  const full = safeJoin(root, path);
  if (!full || full === normalize(root)) throw new Error(`refusing engine file path "${path}"`);
  return full;
}

/** A listing path as a URL path: each segment encoded. */
function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/**
 * The size the remote reports for `url` (a HEAD request, uncompressed): `'missing'` when it answers
 * 404 or 403, `undefined` when it gives no length.
 *
 * @throws Error when it cannot be reached or answers with another error.
 */
async function remoteSize(url: string, timeoutMs: number): Promise<number | 'missing' | undefined> {
  let res: Response;
  try {
    // Identity, so the length is the file's, not a compressed copy's, where the server can choose.
    res = await fetch(url, { method: 'HEAD', headers: { 'Accept-Encoding': 'identity' }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new Error(`${url}: ${errorMessage(err)}`);
  }
  if (res.status === 404 || res.status === 403) return 'missing';
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  // A file stored compressed (S3 with Content-Encoding: gzip) is sent compressed whatever is
  // asked for, and its length is the compressed copy's: it is there, but its size can't be checked.
  const encoding = res.headers.get('content-encoding');
  if (encoding && encoding.toLowerCase() !== 'identity') return undefined;
  const length = res.headers.get('content-length');
  return length !== null && /^\d+$/.test(length) ? Number(length) : undefined;
}

/**
 * Streams `url` into `target`, hashing it on the way, and returns its size and SHA-256. Gives up
 * when no data arrives for `idleMs`, or as soon as it grows past `maxSize`.
 */
async function fetchToFile(url: string, target: string, maxSize: number, idleMs: number): Promise<{ size: number; sha256: string }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stillReceiving = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error(`no data for ${idleMs / 1000} s`)), idleMs);
  };
  const hash = createHash('sha256');
  let size = 0;
  stillReceiving();
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const check = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        stillReceiving();
        size += chunk.length;
        if (size > maxSize) return done(new Error(`expected ${maxSize} bytes, got more`));
        hash.update(chunk);
        done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body as WebReadableStream<Uint8Array>), check, createWriteStream(target));
    return { size, sha256: hash.digest('hex') };
  } catch (err) {
    const reason: unknown = controller.signal.aborted ? controller.signal.reason : err;
    throw new Error(`${url}: ${errorMessage(reason)}`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A small document (files.json), read whole; it must arrive within `timeoutMs`. An HTTP error
 * carries its `status`.
 */
async function fetchBytes(url: string, timeoutMs: number): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new Error(`${url}: ${errorMessage(err)}`);
  }
  if (!res.ok) throw Object.assign(new Error(`${url}: HTTP ${res.status}`), { status: res.status });
  return Buffer.from(await res.arrayBuffer());
}

async function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
  const data = await fetchBytes(url, timeoutMs);
  try {
    return JSON.parse(data.toString('utf8'));
  } catch {
    throw new Error(`${url} is not JSON`);
  }
}
