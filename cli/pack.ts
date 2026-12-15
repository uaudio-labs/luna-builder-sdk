import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, posix, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
// eject-wasm imports from this file too; both only call each other's functions at run time.
import { declaresWasm, packWeb } from './eject-wasm';
import { ensureIcons } from './icon';
import { vendorBundle } from './new';
import { probe } from './probe';
import { flagString, parseArgs, readManifest, WASM_TARGET, type Args, type ManifestEntry } from './util';
import { createZip, type ZipEntry } from './zip';

/** Top-level entries of the Add On folder that never ship in a `.lunaaddon`. */
function isExcluded(name: string): boolean {
  return (
    name === 'node_modules' ||
    name === '.git' ||
    name === 'tests' ||
    name === 'package-lock.json' ||
    name.startsWith('vitest.config.') ||
    name.endsWith('.zip') ||
    name.endsWith('.lunaaddon')
  );
}

/**
 * True when `folder` is a `ua-builder eject-wasm` output: a carried one (its `serve.py` and
 * engine), or a linked one (`--link-engine`: its `README.txt`, and a manifest naming the engine
 * in `wasm_version`, which only an eject writes). It may sit in the Add On folder, so a pack or an
 * eject leaves it out, as it does a `.lunaaddon`.
 */
export function isEjectOutput(folder: string): boolean {
  if (existsSync(join(folder, 'serve.py')) && existsSync(join(folder, '__engine', 'luna-engine.js'))) return true;
  if (!existsSync(join(folder, 'README.txt'))) return false;
  try {
    const manifest: unknown = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
    return typeof manifest === 'object' && manifest !== null && typeof (manifest as Record<string, unknown>)['wasm_version'] === 'string';
  } catch {
    return false;
  }
}

/** Top-level build configuration: TypeScript and bundler configs. Never loaded by the page. */
const BUILD_CONFIG = /^(tsconfig(\..+)?\.json|(vite|rollup|webpack|esbuild|rspack)\.config\.[cm]?[jt]s)$/;

/** True when the Add On folder has a build step, so its top-level `src/` is bundler input. */
export function hasBuildStep(dir: string): boolean {
  return readdirSync(dir).some((name) => BUILD_CONFIG.test(name));
}

/**
 * Build inputs and outputs that never ship, at any depth: TypeScript and JSX sources, which
 * LUNA's web view cannot run, and source maps, unless `keepMaps`. At the top level also the
 * build configs and, when there is a build step, `src/`: the page loads the bundle, not this.
 */
export function isBuildOnly(name: string, { isRoot = false, buildStep = false, keepMaps = false } = {}): boolean {
  if (/\.([cm]?ts|tsx|jsx)$/.test(name)) return true;
  if (!keepMaps && name.endsWith('.map')) return true;
  return isRoot && (BUILD_CONFIG.test(name) || (buildStep && name === 'src'));
}

/** OS metadata files that Windows drops beside user files. Compared case-insensitively. */
const OS_JUNK = new Set(['thumbs.db', 'ehthumbs.db', 'ehthumbs_vista.db', 'desktop.ini']);

/**
 * Entries at any depth that never ship: dotfiles and dot-folders (`.DS_Store`, `._*` AppleDouble
 * files, `.git`, `.gitignore`, `.env`, editor folders), Windows thumbnail and folder-settings
 * files, and the macOS custom-icon file `Icon\r`.
 */
export function isJunk(name: string): boolean {
  return name.startsWith('.') || name === 'Icon\r' || OS_JUNK.has(name.toLowerCase());
}

/**
 * The zip entries for the Add On folder `dir`, all under `<top>/`. Symlinks are followed, but
 * each folder is added once, so a link back up the tree cannot loop, and a folder left with
 * nothing to ship is left out. Returns how many junk entries were left out, and the paths of
 * the build-only ones (see {@link isBuildOnly}).
 */
export function collect(dir: string, top: string, keepMaps: boolean): { entries: ZipEntry[]; skipped: number; buildOnly: string[] } {
  const entries: ZipEntry[] = [];
  const buildOnly: string[] = [];
  const visited = new Set<string>();
  const buildStep = hasBuildStep(dir);
  let skipped = 0;
  const walk = (folder: string, prefix: string, isRoot: boolean): void => {
    const real = realpathSync(folder);
    if (visited.has(real)) return;
    visited.add(real);
    const stat = statSync(folder);
    const at = entries.length;
    entries.push({ name: `${prefix}/`, mtime: stat.mtime, mode: 0o40755 });
    for (const name of readdirSync(folder).sort()) {
      if (isRoot && (isExcluded(name) || isEjectOutput(join(folder, name)))) continue;
      if (isJunk(name)) {
        skipped++;
        continue;
      }
      if (isBuildOnly(name, { isRoot, buildStep, keepMaps })) {
        buildOnly.push(`${prefix}/${name}`.slice(top.length + 1));
        continue;
      }
      const path = join(folder, name);
      let entryStat;
      try {
        entryStat = statSync(path);
      } catch {
        continue; // a broken symlink
      }
      if (entryStat.isDirectory()) walk(path, `${prefix}/${name}`, false);
      else if (entryStat.isFile()) {
        entries.push({ name: `${prefix}/${name}`, data: readFileSync(path), mtime: entryStat.mtime, mode: 0o100000 | (entryStat.mode & 0o777) });
      }
    }
    if (!isRoot && entries.length === at + 1) entries.pop();
  };
  walk(dir, top, true);
  return { entries, skipped, buildOnly };
}

/** A `<script>` or `<link>` in a manifest page, and the file in the Add On folder it loads. */
export interface PageReference {
  /** The page, as the manifest's `html` names it (without a query or fragment). */
  html: string;
  /** The whole tag. */
  tag: string;
  /** The `src` or `href` as written. */
  url: string;
  /** The file it loads, as a `/`-separated path relative to the Add On folder. */
  rel: string;
}

/**
 * The local scripts and stylesheets each `html` page of the manifest loads, in page order;
 * commented-out tags, absolute URLs and fragments are skipped. Pages that do not exist are
 * skipped too (readManifest reports them).
 */
export function pageReferences(dir: string, pages: string[]): PageReference[] {
  const refs: PageReference[] = [];
  for (const page of new Set(pages)) {
    const html = page.split(/[?#]/)[0]!;
    const path = join(dir, html);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    for (const [tag] of text.matchAll(/<(script|link)\b[^>]*>/gi)) {
      const ref = /\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
      const url = ref?.[1] ?? ref?.[2];
      if (!url || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url)) {
        refs.push({ html, tag, url: url ?? '', rel: '' });
        continue;
      }
      const rel = posix.normalize(posix.join(posix.dirname(html.split(sep).join('/')), decodeURI(url.split(/[?#]/)[0]!)));
      refs.push({ html, tag, url, rel });
    }
  }
  return refs;
}

/**
 * Problems with the local scripts and stylesheets each `html` page of the manifest loads:
 * `errors` for a file that is missing or that the pack leaves out (the page would break
 * wherever it is installed), `warnings` for a module script (blocked on Windows, which loads
 * Add Ons from `file://`).
 */
export function checkPageReferences(dir: string, pages: string[], packed: Set<string>): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const { html, tag, url, rel } of pageReferences(dir, pages)) {
    if (/^<script/i.test(tag) && /\stype\s*=\s*["']?module\b/i.test(tag)) {
      warnings.push(`${html}: ${tag} is a module script, which LUNA on Windows will not run (it loads Add Ons from file://). Bundle to a classic script instead.`);
    }
    if (!rel || packed.has(rel)) continue;
    errors.push(
      existsSync(join(dir, rel))
        ? `${html} loads ${url}, which the pack leaves out (a source, source map or build file). Load the built file instead.`
        : `${html} loads ${url}, which does not exist.${rel.startsWith('dist/') ? ' Run the build first (npm run build).' : ''}`,
    );
  }
  return { errors, warnings };
}

/**
 * Every Add On needs a `screenshot`: a manifest path, resolved like `html`, to a picture of it
 * for its listing. One that is missing is made with `ua-builder probe --mock --screenshot` (the
 * page on the mock engine, in headless Chrome) and, when the manifest names none, written as
 * `screenshot.png` (`screenshot-<id>.png` in the `add_ons` shape) and added to `manifest.json`.
 * Returns the paths it made, whether it changed the folder, a manifest error for a `screenshot`
 * that is not a path inside the folder, and a warning for each Add On it could not give one
 * (no Chrome, as on most build machines, or a page that does not load on the mock engine): that
 * Add On is still packed, without a screenshot.
 */
export async function ensureScreenshots(dir: string, addOns: ManifestEntry[]): Promise<{ made: string[]; changed: boolean; errors: string[]; warnings: string[] }> {
  const path = join(dir, 'manifest.json');
  const raw = JSON.parse(readFileSync(path, 'utf8')) as ManifestEntry & { add_ons?: ManifestEntry[] };
  const rawEntries = Array.isArray(raw.add_ons) ? raw.add_ons : [raw];
  const made: string[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  let named = false;
  for (const [i, e] of addOns.entries()) {
    const where = `entry ${i} (${e.id})`;
    if (e['screenshot'] !== undefined && (typeof e['screenshot'] !== 'string' || !e['screenshot'])) {
      errors.push(`${where}: "screenshot" must be a path to an image`);
      continue;
    }
    const rel = (e['screenshot'] as string | undefined) ?? (Array.isArray(raw.add_ons) ? `screenshot-${e.id}.png` : 'screenshot.png');
    if (isAbsolute(rel) || !resolve(dir, rel).startsWith(resolve(dir) + sep)) {
      errors.push(`${where}: "screenshot" must be a path inside the Add On folder, not ${JSON.stringify(rel)}`);
      continue;
    }
    if (!existsSync(join(dir, rel))) {
      const page = e.html ? pathToFileURL(join(dir, e.html.split(/[?#]/)[0]!)).href : e.url!;
      // probe prints its --expr result on stdout; pack only wants the file.
      const log = console.log;
      console.log = () => {};
      let code: number;
      try {
        code = await probe(parseArgs([page, '--mock', '--screenshot', join(dir, rel), '--expr', 'null']));
      } catch {
        code = 1;
      } finally {
        console.log = log;
      }
      if (code !== 0 || !existsSync(join(dir, rel))) {
        warnings.push(`${where}: no screenshot, and one could not be made (it needs Chrome, and the page to load on the mock engine). Packed without one; add a picture of the Add On to the folder and name it in manifest.json, for example "screenshot": "screenshot.png"`);
        continue;
      }
      made.push(rel);
    }
    if (e['screenshot'] === undefined) {
      rawEntries[i]!['screenshot'] = rel;
      named = true;
    }
  }
  if (named && !errors.length) {
    const text = readFileSync(path, 'utf8');
    const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? 2;
    writeFileSync(path, `${JSON.stringify(raw, null, indent)}\n`);
  }
  return { made, changed: made.length > 0 || named, errors, warnings };
}

/**
 * Makes a missing icon ({@link ensureIcons}), then a missing screenshot ({@link ensureScreenshots}),
 * in the Add On's folder, as `pack` and `eject-wasm` both do. `errors` are manifest mistakes that
 * stop the command (no screenshot is attempted after an icon error), `warnings` are for the
 * command to print, `made` is a line to print for each kind of image made, and `changed` says the
 * folder changed, so its files must be collected again.
 */
export async function ensureIconsAndScreenshots(dir: string, addOns: ManifestEntry[]): Promise<{ changed: boolean; errors: string[]; warnings: string[]; made: string[] }> {
  const icons = ensureIcons(dir, addOns);
  if (icons.errors.length) return { changed: false, errors: icons.errors, warnings: [], made: [] };
  const shots = await ensureScreenshots(dir, addOns);
  const made: string[] = [];
  if (icons.made.length) made.push(`Made ${icons.made.join(', ')} from what the Add On does, named in manifest.json as "icon". Replace it with your own square PNG (512 x 512) any time`);
  if (shots.made.length) made.push(`Made ${shots.made.join(', ')} with the page on the mock engine, named in manifest.json as "screenshot". Replace it with your own picture any time, or delete it to make a fresh one`);
  return { changed: icons.changed || shots.changed, errors: shots.errors, warnings: [...icons.warnings, ...shots.warnings], made };
}

/**
 * Validate the manifest, refresh the vendored SDK bundle if the Add On carries one, and zip
 * the folder into a `.lunaaddon` file for distribution: a zip holding the Add On folder
 * (`<folder>/manifest.json`), the same as zipping it in the Finder or Explorer and renaming
 * the `.zip`. Opening it in LUNA installs the Add On as a plain folder in LUNA's Add Ons
 * folder. Dotfiles and OS metadata files are left out at every depth (see {@link isJunk}), and
 * so are sources, source maps and build configs (see {@link isBuildOnly}; `--source-maps`
 * keeps the maps). Refuses when a page loads a script or stylesheet the zip would not hold.
 * Makes a missing icon and a missing screenshot, warning when it cannot make a screenshot (see
 * {@link ensureIconsAndScreenshots}).
 *
 * The hidden `--web` (wasm is not released) makes the `.lunaaddon` for the web too, when an entry
 * lists `"wasm"` in its `targets`: see {@link packWeb}. Without one, `--web` is a warning and the
 * pack is the plain one.
 */
export async function pack(args: Args): Promise<number> {
  // parseArgs takes the word after a flag as its value: "--web ./addon" would hide the folder.
  if (typeof args.flags['web'] === 'string') {
    console.error(`Not packed: --web takes no value (got "${args.flags['web']}"); put the Add On folder before it.`);
    return 1;
  }
  const dir = resolve(args.positional[0] ?? process.cwd());
  const { entries: addOns } = readManifest(dir);
  if (existsSync(join(dir, 'vendor', 'luna.global.js')) && !args.flags['no-vendor']) {
    vendorBundle(dir);
    console.log('Refreshed vendor/luna.global.js');
  }
  let out = resolve(flagString(args, 'out') ?? `${basename(dir)}.lunaaddon`);
  if (!out.endsWith('.lunaaddon')) out += '.lunaaddon';
  const top = basename(dir);
  if (args.flags['web'] === true) {
    if (addOns.some(declaresWasm)) return packWeb(args, dir, top, out);
    console.warn(`warning: --web packs for the web only an Add On that lists "${WASM_TARGET}" in its "targets", and none in manifest.json does; packing it for LUNA only.`);
  }
  const { entries, skipped, buildOnly } = collect(dir, top, !!args.flags['source-maps']);
  const packed = new Set(entries.filter((e) => e.data).map((e) => e.name.slice(top.length + 1)));
  const pages = addOns.flatMap((a) => (a.html ? [a.html] : []));
  const { errors, warnings } = checkPageReferences(dir, pages, packed);
  for (const w of warnings) console.warn(`warning: ${w}`);
  if (errors.length) {
    console.error(`Not packed; the Add On would not load:\n  - ${errors.join('\n  - ')}`);
    return 1;
  }
  const images = await ensureIconsAndScreenshots(dir, addOns);
  if (images.errors.length) {
    console.error(`Not packed; manifest.json is wrong:\n  - ${images.errors.join('\n  - ')}`);
    return 1;
  }
  for (const w of images.warnings) console.warn(`warning: ${w}`);
  rmSync(out, { recursive: true, force: true });
  writeFileSync(out, createZip(images.changed ? collect(dir, top, !!args.flags['source-maps']).entries : entries));
  console.log(`Packed ${addOns.length} Add On(s) -> ${out}`);
  for (const line of images.made) console.log(line);
  if (skipped) console.log(`Left out ${skipped} dotfile(s) and OS metadata file(s)`);
  if (buildOnly.length) {
    const shown = buildOnly.slice(0, 6).join(', ') + (buildOnly.length > 6 ? `, and ${buildOnly.length - 6} more` : '');
    console.log(`Left out sources, source maps and build configs: ${shown}${args.flags['source-maps'] ? '' : ' (--source-maps keeps the maps)'}`);
  }
  console.log(`Install by opening it in LUNA (double-click it), or run: ua-builder install ${basename(dir)}`);
  return 0;
}
