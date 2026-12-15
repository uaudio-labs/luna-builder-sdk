/**
 * @hidden Wasm support is not released: nothing here is in `usage()` or the shipped docs.
 *
 * Which wasm engine `ua-builder serve` mounts and `ua-builder eject-wasm` copies. One rule for
 * both, the first that applies:
 *
 *   1. --engine <dir>              a local build: the folder holding luna-engine.js, or its Release/
 *      --engine-version <version>    that engine (`1_0_0_10`) from the engine remote; it must be of
 *                                  {@link WASM_ENGINE_MAJOR}
 *   2. UA_WASM_ENGINE              a local build, as --engine
 *   3. the latest engine           the engine remote's latest, when its major is
 *                                  {@link WASM_ENGINE_MAJOR}. Offline, the newest cached engine of
 *                                  that major, with a warning
 *   4. a local build               an engine/ folder in the installed SDK, or a sibling
 *                                  hbsystem/wasm_engine/dist build in the tree
 *
 * The engine remote is `--engine-remote <url>`, else `UA_WASM_ENGINE_REMOTE`; an empty value turns
 * it off. With neither set, `eject-wasm` and `--engine-version` use {@link DEFAULT_ENGINE_REMOTE},
 * and `serve` uses no remote: an author who never runs wasm gets no download and needs no network.
 *
 * `--engine` and `--engine-version` can't be combined. A remote with no usable engine is an error
 * rather than a fall back to a local build, so an eject never carries an engine it was not asked
 * for.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checkEngineVersion, checkRemoteEngine, engineMajor, latestEngineVersions, pickLatest, resolveLatestEngine, resolveRemoteEngine, type RemoteEngineFolder, type ResolvedEngine } from './engine-remote';
import { errorMessage, flagString, packageRoot, type Args } from './util';

/**
 * The wasm engine major version this SDK works with. An engine of another major is refused: a
 * newer one needs a newer SDK. Bump it with the SDK release that supports the new major.
 */
export const WASM_ENGINE_MAJOR = 1;
/**
 * Where published engines live when no remote is named: universe sites stage, where ejected
 * sites are hosted beside the engines, on the same origin. It moves to prod
 * (`https://universe-sites.uaudio.com/apps/luna/wasm`) with the release that unhides wasm.
 */
export const DEFAULT_ENGINE_REMOTE = 'https://universe-sites.stage.uaudio.com/apps/luna/wasm';
/** Env var naming a local engine build when `--engine` is not passed. */
export const ENGINE_ENV = 'UA_WASM_ENGINE';
/** Env var naming the engine remote's URL when `--engine-remote` is not passed; empty turns it off. */
export const ENGINE_REMOTE_ENV = 'UA_WASM_ENGINE_REMOTE';
/** How to name an engine, for messages about a missing one. */
export const ENGINE_HINT = `pass --engine <folder holding luna-engine.js> or --engine-version <version>, or set ${ENGINE_ENV}`;
/** {@link Engine.from} for the remote's latest engine. */
export const FROM_LATEST = 'the latest engine';
/** {@link Engine.from} for the newest cached engine, standing in for an unreachable remote. */
export const FROM_CACHED = 'the newest cached engine (the engine remote could not be reached)';

/** An engine ready to mount or copy. */
export interface Engine {
  /** The folder holding `luna-engine.js`. */
  dir: string;
  /** Its version (`1_0_0_10`), when it came from the engine remote; a local build has none. */
  version?: string;
  /** How it was chosen, for messages: e.g. `"--engine"`, `"UA_WASM_ENGINE"`, {@link FROM_LATEST}. */
  from: string;
}

/** What {@link resolveEngine} takes besides the command line. */
export interface ResolveOptions {
  /** Use {@link DEFAULT_ENGINE_REMOTE} when no remote is named (`eject-wasm`). Default false (`serve`). */
  defaultRemote?: boolean;
  /** The SDK's wasm engine major. Default {@link WASM_ENGINE_MAJOR}. */
  major?: number;
}

/**
 * The engine `args` ask for, else `UA_WASM_ENGINE`'s, else the engine remote's latest, else a
 * local build; `undefined` when none of those applies. A cold cache downloads a remote engine
 * first, logging one line.
 *
 * @throws Error when `--engine`, `--engine-version` or `--engine-remote` has no value, when `--engine` and
 *   `--engine-version` are both passed, when `--engine` or `UA_WASM_ENGINE` names a folder with no
 *   engine, when `--engine-version` is of another major or the remote is turned off, or when the
 *   remote cannot supply the engine (see {@link resolveLatestEngine}).
 */
export async function resolveEngine(args: Args, options: ResolveOptions = {}): Promise<Engine | undefined> {
  // parseArgs stores a flag given with no value as true, which flagString reads as absent.
  for (const key of ['engine', 'engine-version', 'engine-remote']) {
    if (args.flags[key] === true) throw new Error(`--${key} needs a value`);
  }
  const major = options.major ?? WASM_ENGINE_MAJOR;
  const local = flagString(args, 'engine');
  const pinned = flagString(args, 'engine-version');
  if (local !== undefined && pinned !== undefined) throw new Error('pass --engine <dir> or --engine-version <version>, not both');
  // undefined: nothing named; '': named, and turned off.
  const named = flagString(args, 'engine-remote') ?? process.env[ENGINE_REMOTE_ENV];
  const remoteOr = (fallback: string | undefined): string | undefined => (named === undefined ? fallback : named || undefined);
  const fromRemote = (r: ResolvedEngine, from: string): Engine => ({ dir: r.dir, version: r.version, from });

  if (pinned !== undefined) {
    const version = checkEngineVersion(pinned);
    if (engineMajor(version) !== major) throw new Error(`--engine-version ${version} is a wasm engine ${engineMajor(version)}, and this LUNA Builder SDK supports only wasm engine ${major}`);
    const base = remoteOr(DEFAULT_ENGINE_REMOTE);
    if (!base) throw new Error(`--engine-version needs the engine remote, and ${ENGINE_REMOTE_ENV} turns it off`);
    return fromRemote(await resolveRemoteEngine({ base, version, log: console.log }), '--engine-version');
  }
  if (local !== undefined) return { dir: localEngine(local, '--engine'), from: '--engine' };
  const env = process.env[ENGINE_ENV];
  if (env) return { dir: localEngine(env, ENGINE_ENV), from: ENGINE_ENV };

  const base = remoteOr(options.defaultRemote ? DEFAULT_ENGINE_REMOTE : undefined);
  if (base) {
    let latest: ResolvedEngine;
    try {
      latest = await resolveLatestEngine({ base, major, log: console.log });
    } catch (err) {
      throw new Error(`${errorMessage(err)}. To use another engine, pass --engine-version <version> for a published one, or --engine <dir> for a local build`);
    }
    if (!latest.offline) return fromRemote(latest, FROM_LATEST);
    console.warn(`warning: ${latest.offline.reason}; using the newest cached wasm engine, ${latest.version}, which may not be the latest`);
    return fromRemote(latest, FROM_CACHED);
  }
  const dir = findLocalEngine();
  return dir ? { dir, from: 'a local build' } : undefined;
}

/** An engine a linked eject points its pages at: a version folder on the engine remote. */
export interface LinkedEngine extends RemoteEngineFolder {
  /** The remote's base URL. */
  base: string;
  /** The folder's URL path, root-relative and ending in `/` (`/apps/luna/wasm/1_0_0_10/`): what the pages name. */
  path: string;
  /** How it was chosen: `"--engine-version"` or {@link FROM_LATEST}. */
  from: string;
}

/**
 * The engine `eject-wasm --link-engine` links to: `--engine-version`, else the engine remote's
 * latest of the SDK's major, as {@link resolveEngine} chooses. Its folder on the remote is checked
 * complete ({@link checkRemoteEngine}); nothing is downloaded or cached. The remote is
 * `--engine-remote`, else `UA_WASM_ENGINE_REMOTE`, else {@link DEFAULT_ENGINE_REMOTE}.
 *
 * @throws Error when a local build is named (`--engine` or `UA_WASM_ENGINE`), when the remote is
 *   turned off, when the remote can't be reached (there is no cached fallback: the pages will load
 *   from the remote), or when it has no complete folder for the engine.
 */
export async function resolveLinkedEngine(args: Args, options: Pick<ResolveOptions, 'major'> = {}): Promise<LinkedEngine> {
  for (const key of ['engine', 'engine-version', 'engine-remote']) {
    if (args.flags[key] === true) throw new Error(`--${key} needs a value`);
  }
  const major = options.major ?? WASM_ENGINE_MAJOR;
  const local = flagString(args, 'engine') !== undefined ? '--engine' : process.env[ENGINE_ENV] ? ENGINE_ENV : undefined;
  if (local) throw new Error(`a local build can't be linked: --link-engine links to an engine published on the engine remote, and ${local} names a local build`);
  const flagged = flagString(args, 'engine-remote');
  const named = flagged ?? process.env[ENGINE_REMOTE_ENV];
  const base = (named === undefined ? DEFAULT_ENGINE_REMOTE : named).replace(/\/+$/, '');
  if (!base) throw new Error(`--link-engine needs the engine remote, and ${flagged !== undefined ? '--engine-remote ""' : `an empty ${ENGINE_REMOTE_ENV}`} turns it off`);
  let root: URL;
  try {
    root = new URL(`${base}/`);
  } catch {
    throw new Error(`the engine remote ${base} is not a URL`);
  }

  let version: string;
  let from: string;
  const pinned = flagString(args, 'engine-version');
  if (pinned !== undefined) {
    version = checkEngineVersion(pinned);
    if (engineMajor(version) !== major) throw new Error(`--engine-version ${version} is a wasm engine ${engineMajor(version)}, and this LUNA Builder SDK supports only wasm engine ${major}`);
    from = '--engine-version';
  } else {
    version = pickLatest(await latestEngineVersions(base), major, base);
    from = FROM_LATEST;
  }
  const folder = await checkRemoteEngine({ base, version });
  return { ...folder, base, path: new URL(`${version}/`, root).pathname, from };
}

/** The engine folder `path` names, for `--engine` or `UA_WASM_ENGINE` (`what`). */
function localEngine(path: string, what: string): string {
  const dir = engineIn(path);
  if (!dir) throw new Error(`${what} ${resolve(path)} holds no luna-engine.js`);
  return dir;
}

/** An `engine/` folder in the installed SDK, or a sibling tree build (Release, then Debug). */
export function findLocalEngine(): string | undefined {
  const root = packageRoot();
  const candidates = [
    join(root, 'engine'),
    // builder lives at <tree>/packages/sdk/luna/builder/sdk; the engine at <tree>/packages/hbsystem/wasm_engine/dist
    resolve(root, '../../../../hbsystem/wasm_engine/dist/Release'),
    resolve(root, '../../../../hbsystem/wasm_engine/dist/Debug'),
  ];
  for (const c of candidates) {
    const dir = c ? engineIn(c) : undefined;
    if (dir) return dir;
  }
  return undefined;
}

/** `path` when it holds `luna-engine.js`, else its `Release/` when that does. */
function engineIn(path: string): string | undefined {
  const dir = resolve(path);
  if (existsSync(join(dir, 'luna-engine.js'))) return dir;
  if (existsSync(join(dir, 'Release', 'luna-engine.js'))) return join(dir, 'Release');
  return undefined;
}
