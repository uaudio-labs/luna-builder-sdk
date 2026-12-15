/**
 * @hidden Wasm support is not released: nothing here is in `usage()` or the shipped docs.
 *
 * What a wasm engine build folder holds that a page needs. `eject-wasm` copies these files and
 * `publish-engine` publishes them; the build's test page, servers and socket shims stay behind.
 *
 * The build says which they are: its `build.json` lists them as `files`, the same files its
 * `engine_id` covers (hbsystem `wasm_engine/source/stage_build_json.cmake`). The engine deploy
 * takes the same list, so a file the engine adds needs no change here. A `build.json` written
 * before it had `files` lists none; for it, the page files are {@link ENGINE_FILES} and everything
 * under {@link ENGINE_FOLDERS}, the rule the engine build had then.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isJunk } from './pack';

/** What a page needs from a build whose `build.json` lists no `files`, besides {@link ENGINE_FOLDERS}. */
const ENGINE_FILES = ['luna-engine.js', 'luna-engine.wasm', 'build.json'];
const ENGINE_FOLDERS = ['plugins'];
/** The files an engine can't start without. */
const START_FILES = ['luna-engine.js', 'luna-engine.wasm'];
/** The manifest a published version folder carries beside the engine (engine-remote.ts `LISTING_FILE`). */
const MANIFEST_FILE = 'files.json';

/** One file of an engine build. */
export interface EngineFile {
  /** `/`-separated, relative to the engine folder. */
  path: string;
  /** Where it is on disk. */
  file: string;
  mtime: Date;
  /** Permission bits. */
  mode: number;
}

/**
 * The files of the engine build in `dir` that a page needs: `build.json` and the files it lists,
 * or, for a `build.json` that lists none, the engine, `build.json` and everything under `plugins/`.
 *
 * @throws Error when `dir` is not an engine build (it has no `luna-engine.js` or `luna-engine.wasm`).
 * @throws Error when `build.json`'s `files` is not a list of paths in the folder that holds
 *   `luna-engine.js` and `luna-engine.wasm` and leaves out `files.json`.
 */
export function engineFiles(dir: string): EngineFile[] {
  const missing = START_FILES.filter((f) => !existsSync(join(dir, f)));
  if (missing.length) throw new Error(`${dir} is not a wasm engine build (no ${missing.join(' or ')})`);
  const listed = listedFiles(dir);
  if (listed) {
    return listed.map((path) => {
      const file = join(dir, ...path.split('/'));
      const stat = statSync(file);
      return { path, file, mtime: stat.mtime, mode: stat.mode & 0o777 };
    });
  }
  const files: EngineFile[] = [];
  const add = (file: string, path: string): void => {
    const stat = statSync(file);
    if (stat.isDirectory()) {
      for (const child of readdirSync(file).sort()) if (!isJunk(child)) add(join(file, child), `${path}/${child}`);
    } else if (stat.isFile()) {
      files.push({ path, file, mtime: stat.mtime, mode: stat.mode & 0o777 });
    }
  };
  for (const f of [...ENGINE_FILES, ...ENGINE_FOLDERS]) if (existsSync(join(dir, f))) add(join(dir, f), f);
  return files;
}

/** The `engine_id` in the build's `build.json`, or `undefined` when there is no string one. */
export function readEngineId(dir: string): string | undefined {
  const id = readBuildJson(dir)?.['engine_id'];
  return typeof id === 'string' ? id : undefined;
}

/**
 * The id the engine build gives `files` (path to SHA-256, lowercase hex), as
 * `stage_build_json.cmake` computes it: SHA-256 over one `"<path> <sha256>\n"` line per file but
 * `build.json`, sorted by path, cut to 12 hex digits.
 *
 * @example
 * // files.json's files, as path to sha256: the id its build.json should name
 * const id = engineIdOf(Object.fromEntries(Object.entries(listing.files).map(([p, f]) => [p, f.sha256])));
 */
export function engineIdOf(files: Record<string, string>): string {
  const lines = Object.keys(files)
    .filter((path) => path !== 'build.json')
    .sort()
    .map((path) => `${path} ${files[path]}\n`)
    .join('');
  return createHash('sha256').update(lines, 'utf8').digest('hex').slice(0, 12);
}

/**
 * The plug-ins an engine carries, from its file paths ({@link engineFiles}, or a remote listing):
 * the id of each `plugins/<id>.lunacomponent/` folder, sorted. The engine embeds each bundle at
 * `/opt/uad/plugins/<id>.lunacomponent`, which LUNA's plug-in scan reads as plug-in `<id>`.
 * `undefined` when no path is under such a folder, so the engine says nothing about its plug-ins.
 *
 * @example
 * enginePluginIds(engineFiles(dir).map((f) => f.path)); // ['uaudio_gate', 'uaudio_luna_channel', ...]
 */
export function enginePluginIds(paths: Iterable<string>): string[] | undefined {
  const ids = new Set<string>();
  for (const path of paths) {
    const m = /^plugins\/([^/]+)\.lunacomponent\//.exec(path);
    if (m) ids.add(m[1]!);
  }
  return ids.size ? [...ids].sort() : undefined;
}

/** True when the build's `build.json` lists its page files (`files`), so its `engine_id` covers exactly them. */
export function listsFiles(dir: string): boolean {
  const build = readBuildJson(dir);
  return build !== undefined && 'files' in build;
}

/** `dir`'s `build.json`, or `undefined` when it is missing, unreadable or not a JSON object. */
function readBuildJson(dir: string): Record<string, unknown> | undefined {
  try {
    const build: unknown = JSON.parse(readFileSync(join(dir, 'build.json'), 'utf8'));
    return build !== null && typeof build === 'object' && !Array.isArray(build) ? (build as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `build.json` and the files its `files` lists, sorted, when it lists them; `undefined` when it
 * has no `files` (or there is no readable `build.json`).
 *
 * @throws Error when the list would not make a folder a page can load the engine from.
 */
function listedFiles(dir: string): string[] | undefined {
  const build = readBuildJson(dir);
  if (build === undefined || !('files' in build)) return undefined;
  const listed = build['files'];
  const where = `${join(dir, 'build.json')}'s "files"`;
  if (!Array.isArray(listed) || !listed.every((p): p is string => typeof p === 'string')) throw new Error(`${where} is not a list of paths`);
  const paths = [...new Set(['build.json', ...listed])].sort();
  const problems: string[] = [];
  for (const path of paths) {
    if (!isFolderPath(path)) problems.push(`${JSON.stringify(path)} is not a path inside the folder`);
    else if (path === MANIFEST_FILE) problems.push(`it lists ${MANIFEST_FILE}, the manifest a published folder carries`);
    else if (!isFile(join(dir, ...path.split('/')))) problems.push(`it lists ${path}, which the build does not have`);
  }
  for (const name of START_FILES) if (!paths.includes(name)) problems.push(`it leaves out ${name}, which the engine starts from`);
  if (problems.length) throw new Error(`${where} cannot be used: ${problems.join('; ')}`);
  return paths;
}

/** A relative, `/`-separated path with no empty, `.` or `..` segment and no `\`. */
function isFolderPath(path: string): boolean {
  return path !== '' && !path.includes('\\') && path.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
