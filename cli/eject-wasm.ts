import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';
import { ENGINE_HINT, FROM_LATEST, resolveEngine, resolveLinkedEngine, type Engine, type LinkedEngine } from './engine';
import { engineFiles, enginePluginIds, readEngineId } from './engine-build';
import { checkPageReferences, collect, ensureIconsAndScreenshots, isEjectOutput, pageReferences } from './pack';
import { bundlePath, devToolsPath, errorMessage, flagString, readManifest, sdkVersion, WASM_TARGET, type Args, type ManifestEntry, type ManifestPluginRequirement } from './util';
import { createZip, type ZipEntry } from './zip';

/** The engine's folder in the ejected site, beside the top-level page; each page names it with {@link engineUrlMeta}. */
const ENGINE_FOLDER = '__engine';

/** Read by `Luna.connect()` when the URL names no engine (src/client/detect.ts). */
export const ENGINE_META = '<meta name="luna-engine" content="wasm">';

/**
 * Added unless `--devtools` is passed: `?debug=1` then asks for nothing, since the panel isn't
 * there to load (src/client/devtools.ts).
 */
export const DEVTOOLS_OFF_META = '<meta name="luna-devtools" content="off">';

/**
 * `html` with `meta` as the first thing in its `<head>` (or after `<html>`, or at the top), so it
 * is in the document before any script runs. A page that already has a meta named `name` is
 * returned unchanged.
 */
function withMeta(html: string, name: string, meta: string): string {
  if (new RegExp(`<meta\\s[^>]*name\\s*=\\s*["']?${name}(?![\\w-])`, 'i').test(html)) return html;
  return firstInHead(html, meta);
}

/** `html` with `element` as the first thing in its `<head>` (or after `<html>`, or at the top). */
function firstInHead(html: string, element: string): string {
  for (const open of [/<head\b[^>]*>/i, /<html\b[^>]*>/i]) {
    const m = open.exec(html);
    if (!m) continue;
    const at = m.index + m[0].length;
    const indent = /^\r?\n([ \t]*)/.exec(html.slice(at))?.[1] ?? '';
    return `${html.slice(0, at)}\n${indent}${element}${html.slice(at)}`;
  }
  return `${element}\n${html}`;
}

/**
 * `html` with {@link ENGINE_META} first in its `<head>`. A page that already names an engine is
 * returned unchanged.
 */
export function withEngineMeta(html: string): string {
  return withMeta(html, 'luna-engine', ENGINE_META);
}

/**
 * The meta naming where page `rel` (a path in the site, such as `index.html` or `pages/mix.html`)
 * finds the engine. A carried engine is named relative to the page: `__engine/`, `../__engine/`.
 * A linked one (`--link-engine`) is `linked`, the engine folder's root-relative path on the remote
 * (`/apps/luna/wasm/1_0_0_10/`), the same for every page. Read by `Luna.connect()`
 * (src/client/detect.ts) in place of its default, the server's root `/__engine/`, so the site works
 * from any folder of a host, such as `https://host/sites/<site_id>/`.
 */
export function engineUrlMeta(rel: string, linked?: string): string {
  return `<meta name="luna-engine-url" content="${linked ?? `${'../'.repeat(rel.split('/').length - 1)}${ENGINE_FOLDER}/`}">`;
}

/** `html`, page `rel` of the site, with {@link engineUrlMeta} first in its `<head>`. */
export function withEngineUrl(html: string, rel: string, linked?: string): string {
  return withMeta(html, 'luna-engine-url', engineUrlMeta(rel, linked));
}

/** `text` safe inside a double-quoted HTML attribute. */
function attr(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * The session package uid an Add On's web session lives in: 32 hex digits from its `id`, the same
 * on every eject, so a reload of the hosted page reopens the session instead of making another.
 */
export function webSessionPackageUid(id: string): string {
  return createHash('sha256').update(`luna-web-session:${id.toLowerCase()}`).digest('hex').slice(0, 32);
}

/**
 * The meta asking `Luna.connect()` for an empty session on the wasm engine (src/client/web-session.ts),
 * for the manifest's `"web_session"` (`mode`, `"new"` or `"fresh"`): the package uid ({@link webSessionPackageUid}) and the
 * session's name, the Add On's.
 */
export function webSessionMeta(entry: Pick<ManifestEntry, 'id' | 'name'>, mode: 'new' | 'fresh' = 'new'): string {
  return `<meta name="luna-web-session" content="${mode}" data-package-uid="${webSessionPackageUid(entry.id)}" data-name="${attr(entry.name)}">`;
}

/**
 * The web session meta for each manifest page ({@link webSessionMeta}): from the first Add On
 * opening that page with a `web_session` (its own, else the top-level one). Paths are in
 * the site.
 */
export function pageWebSessions(manifest: Record<string, unknown>, addOns: ManifestEntry[]): Map<string, string> {
  const metas = new Map<string, string>();
  for (const a of addOns) {
    const session = a.web_session ?? (Array.isArray(manifest['add_ons']) ? manifest['web_session'] : undefined);
    if (!a.html || (session !== 'new' && session !== 'fresh')) continue;
    const page = sitePath(a.html);
    if (!metas.has(page)) metas.set(page, webSessionMeta(a, session));
  }
  return metas;
}

/** `html` with `meta` (a {@link webSessionMeta}) first in its `<head>`, unless it already has one. */
export function withWebSession(html: string, meta: string): string {
  return withMeta(html, 'luna-web-session', meta);
}

/**
 * The site's store name for the wasm engine's browser storage, from the manifest's first Add On
 * `id`: lower-cased, with anything but letters, digits, `.`, `_` and `-` made `-`, at most 128
 * characters. The same on every eject, so a re-ejected site keeps its sessions; Add Ons sharing a
 * manifest share it.
 */
export function engineStoreId(id: string): string {
  const name = id.toLowerCase().replace(/[^a-z0-9._-]/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 128);
  return name || webSessionPackageUid(id);
}

/**
 * What a site's pages name as their store ({@link engineStoreMeta}), from the manifest's top-level
 * `web_store`: its own, {@link engineStoreId} of the first Add On's `id`, unless it says
 * `"shared"`, which is `""`: the page then names no store, and the engine keeps its files in the
 * store every such page on the origin shares.
 */
export function siteStore(manifest: Record<string, unknown>, addOns: ManifestEntry[]): string {
  return manifest['web_store'] === 'shared' ? '' : engineStoreId(addOns[0]!.id);
}

/**
 * The meta naming the site's own store (empty for the shared one, see {@link siteStore}), read by `Luna.connect()` (src/client/detect.ts) and
 * passed to the engine, which then persists to `luna-engine-sites/<store>/` under a lock of its
 * own: tabs of different sites on one origin each save (SUB-833).
 */
export function engineStoreMeta(store: string): string {
  return `<meta name="luna-engine-store" content="${attr(store)}">`;
}

/** `html` with {@link engineStoreMeta} first in its `<head>`, unless it already names a store. */
export function withEngineStore(html: string, store: string): string {
  return withMeta(html, 'luna-engine-store', engineStoreMeta(store));
}

/** The entry of {@link pagePlugins}' lists that stands for the engine's default set. */
export const DEFAULT_PLUGINS = '@default';

/** One `requires_plugins` requirement, with its `plugin_id` as a list of the non-empty ids. */
export interface DeclaredPlugin {
  requirement: ManifestPluginRequirement;
  ids: string[];
}

/**
 * The plug-ins Add On `a` declares: its own `requires_plugins`, else the manifest's top-level one
 * (an entry's own `[]` declares none and replaces the top-level list). `undefined` when neither
 * is a list, which is not the same as `[]`: {@link pagePlugins} gives an undeclared Add On the
 * engine's default set, and a declared `[]` no plug-ins. Shared by {@link pluginCheck} and
 * {@link pagePlugins}, so the check and the meta read a manifest the same way.
 */
export function declaredPlugins(manifest: Record<string, unknown>, a: ManifestEntry): DeclaredPlugin[] | undefined {
  const list = Object.prototype.hasOwnProperty.call(a, 'requires_plugins') ? a.requires_plugins : manifest['requires_plugins'];
  if (!Array.isArray(list)) return undefined;
  return (list as ManifestPluginRequirement[]).map((requirement) => ({
    requirement,
    ids: (Array.isArray(requirement.plugin_id) ? requirement.plugin_id : [requirement.plugin_id]).filter((id): id is string => typeof id === 'string' && id !== ''),
  }));
}

/**
 * The plug-ins each manifest page has the engine load ({@link enginePluginsMeta}): every id in
 * the `requires_plugins` of the Add Ons opening that page (an entry's own list, else the top-level
 * one), optional ones included, sorted; when the engine lists its plug-ins (`engineIds`), only ids
 * it has. A declared `[]` makes an empty list, so the engine loads none. A page whose Add Ons
 * declare nothing is left out, so its engine loads its default set; when only some of them
 * declare, the list starts with {@link DEFAULT_PLUGINS}, keeping the default set for the others.
 * Paths are in the site.
 */
export function pagePlugins(manifest: Record<string, unknown>, addOns: ManifestEntry[], engineIds: string[] | undefined): Map<string, string[]> {
  const pages = new Map<string, { ids: Set<string>; declared: boolean; undeclared: boolean }>();
  for (const a of addOns) {
    if (!a.html) continue;
    const page = sitePath(a.html);
    const seen = pages.get(page) ?? { ids: new Set<string>(), declared: false, undeclared: false };
    pages.set(page, seen);
    const declared = declaredPlugins(manifest, a);
    if (!declared) {
      seen.undeclared = true;
      continue;
    }
    seen.declared = true;
    for (const { ids } of declared) {
      for (const id of ids) if (!engineIds || engineIds.includes(id)) seen.ids.add(id);
    }
  }
  const out = new Map<string, string[]>();
  for (const [page, { ids, declared, undeclared }] of pages) {
    if (declared) out.set(page, [...(undeclared ? [DEFAULT_PLUGINS] : []), ...[...ids].sort()]);
  }
  return out;
}

/**
 * The meta naming the plug-ins a page's engine loads ({@link pagePlugins}), read by
 * `Luna.connect()` (src/client/detect.ts) and passed to the engine, which then loads exactly
 * those; without it, the engine loads its default set (SUB-782).
 */
export function enginePluginsMeta(ids: string[]): string {
  return `<meta name="luna-engine-plugins" content="${attr(ids.join(','))}">`;
}

/** `html` with {@link enginePluginsMeta} first in its `<head>`, unless it already names plug-ins. */
export function withEnginePlugins(html: string, ids: string[]): string {
  return withMeta(html, 'luna-engine-plugins', enginePluginsMeta(ids));
}

/** `html` with {@link DEVTOOLS_OFF_META} first in its `<head>`. */
export function withDevToolsOff(html: string): string {
  return withMeta(html, 'luna-devtools', DEVTOOLS_OFF_META);
}

/**
 * True when `html` names its tab's icon: a `<link>` whose `rel` has the token `icon` (`icon`,
 * `shortcut icon`). `apple-touch-icon` alone doesn't count: the browser still asks for
 * `/favicon.ico`.
 */
export function hasIconLink(html: string): boolean {
  for (const [link] of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = /\srel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(link);
    if ((rel?.[1] ?? rel?.[2] ?? rel?.[3] ?? '').toLowerCase().split(/\s+/).includes('icon')) return true;
  }
  return false;
}

/**
 * The `<link rel="icon">` for page `rel` of the site (`index.html`, `public/mix.html`), naming
 * `icon`, the Add On's manifest icon as a path in the site, relative to the page: `icon.png`,
 * `../icon.png`. Without it a hosted page's browser asks for `/favicon.ico` at the root of the
 * origin, outside the site.
 */
export function iconLink(rel: string, icon: string): string {
  const href = posix.relative(posix.dirname(rel), icon).split('/').map(encodeURIComponent).join('/');
  return `<link rel="icon" href="${href}">`;
}

/** `html`, page `rel` of the site, with {@link iconLink} first in its `<head>`, unless it already names an icon ({@link hasIconLink}). */
export function withIconLink(html: string, rel: string, icon: string): string {
  return hasIconLink(html) ? html : firstInHead(html, iconLink(rel, icon));
}

/** The engine build in `dir` as zip entries under `<top>/__engine/`, with a folder entry for each folder. */
function engineEntries(dir: string, top: string): ZipEntry[] {
  const files = engineFiles(dir);
  const folders = new Set(['']);
  for (const f of files) {
    const parts = f.path.split('/');
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/'));
  }
  const name = (path: string): string => `${top}/${ENGINE_FOLDER}${path ? `/${path}` : ''}`;
  return [
    ...[...folders].sort().map((path): ZipEntry => ({ name: `${name(path)}/`, mtime: statSync(join(dir, ...path.split('/'))).mtime, mode: 0o40755 })),
    ...files.map((f): ZipEntry => ({ name: name(f.path), data: readFileSync(f.file), mtime: f.mtime, mode: 0o100000 | f.mode })),
  ];
}

/** True when an entry says it runs on the web: `"wasm"` in its `targets` (or as its `target`). */
export function declaresWasm(e: ManifestEntry): boolean {
  return e.target === WASM_TARGET || (Array.isArray(e.targets) && e.targets.includes(WASM_TARGET));
}

/**
 * The ejected copy of manifest text `text`, labelled with the engine it carries: its top-level
 * `wasm_version` is `version`, the engine's version as the remote names it (`1_0_0_10`; kept
 * where it was, else added last). It says which engine the folder holds. Without a `version` (a
 * local build) there is none. Indented as `text` was.
 */
export function pinnedManifest(text: string, version: string | undefined): string {
  const manifest = JSON.parse(text) as Record<string, unknown>;
  if (version === undefined) delete manifest['wasm_version'];
  else manifest['wasm_version'] = version;
  const indent = /^\{\r?\n([ \t]+)/.exec(text)?.[1] ?? '    ';
  return `${JSON.stringify(manifest, null, indent)}${text.endsWith('\n') ? '\n' : ''}`;
}

/** True when `path` is inside `dir` (or is it). */
function isInside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && !/^[a-z]:/i.test(rel));
}

/**
 * The default output folder's name: the manifest's `package_name` (else the Add On folder's
 * name), lower-cased with dashes for spaces, plus `-web`. "StudioLo" gives `studiolo-web`.
 */
export function ejectFolderName(packageName: unknown, dir: string): string {
  const named = typeof packageName === 'string' ? packageName.trim() : '';
  const base = named && !/[\\/]/.test(named) && named !== '.' && named !== '..' ? named : basename(dir);
  return `${base.toLowerCase().replace(/\s+/g, '-')}-web`;
}

/**
 * @hidden Wasm support is not released: this command stays out of `usage()` and the docs.
 *
 * Copy a built Add On, with a wasm engine build, into a folder a browser can run on its own:
 * the Add On's files (the same ones `ua-builder pack` ships, with the vendored SDK bundle
 * replaced by this SDK's), the engine in `__engine/`, a `serve.py` that serves it with the
 * cross-origin isolation headers the engine needs, and a README. Each manifest page gets
 * {@link ENGINE_META}, so it connects to the wasm engine wherever it is hosted. The dev tools
 * panel is left out, and the pages get {@link DEVTOOLS_OFF_META} so `?debug=1` asks for nothing:
 * an ejected folder is what gets published. `--devtools` copies this SDK's panel
 * (`luna-devtools.js`) in beside the engine instead, opened on `?debug=1`. Writes the
 * folder (default: {@link ejectFolderName} in the current directory, as `ua-builder pack` writes
 * its file) and a zip of it. Like `pack`, it makes a missing icon and screenshot in the Add On's
 * folder and names them in its `manifest.json` ({@link ensureIconsAndScreenshots}); nothing else
 * there is changed, and an output inside it is left out of later packs and ejects. Each page that names no
 * icon gets a `<link rel="icon">` to its Add On's icon ({@link withIconLink}), so a hosted page has
 * a favicon instead of asking for the origin's `/favicon.ico`. The engine is chosen as {@link resolveEngine} says: by
 * default the engine remote's latest of this SDK's major. The Add On is checked first, so a mistake
 * there costs no engine download. The ejected manifest's `wasm_version` names the version of
 * the engine it carries ({@link pinnedManifest}). The manifest's `requires_plugins` is checked
 * against the plug-ins the engine carries ({@link pluginCheck}): a missing required one stops the
 * eject unless `--allow-missing-plugins` is given, a missing optional one is a warning.
 *
 * `--link-engine` leaves the engine out: the pages load it from its version folder on the engine
 * remote, which must then be on the same origin as the site (the engine starts its workers from its
 * own URL, and browsers refuse workers from another origin). The engine is chosen as
 * {@link resolveLinkedEngine} says, and its folder checked complete without a download. No
 * `__engine/`, no `serve.py` (there is nothing to run locally), and `--devtools` is refused: the
 * panel loads from beside the engine, and the remote's folders don't carry it.
 */
export async function ejectWasm(args: Args): Promise<number> {
  // parseArgs takes the word after a flag as its value: "--link-engine ./addon" would hide the folder.
  for (const key of ['link-engine', 'devtools', 'allow-missing-plugins']) {
    if (typeof args.flags[key] === 'string') {
      console.error(`Not ejected: --${key} takes no value (got "${String(args.flags[key])}"); put the Add On folder before it.`);
      return 1;
    }
  }
  const link = args.flags['link-engine'] === true;
  const allowMissing = args.flags['allow-missing-plugins'] === true;
  if (link && args.flags['devtools'] === true) {
    console.error('Not ejected: --link-engine and --devtools can\'t be combined. The dev tools panel loads from beside the engine, and a linked engine\'s folder on the remote does not carry it. Eject without --link-engine to get the dev tools.');
    return 1;
  }
  const dir = resolve(args.positional[0] ?? process.cwd());
  const { manifest } = readManifest(dir);
  const out = resolve(flagString(args, 'out') ?? ejectFolderName(manifest['package_name'], dir));
  // Replacing the output deletes it first, so it must not be the Add On or hold it. Inside the
  // Add On is fine: a pack or an eject leaves an eject output out (see isEjectOutput).
  if (isInside(dir, out)) {
    console.error(`Not ejected: the output ${out} would replace the Add On folder ${dir}, or a folder holding it. Pass --out <folder>.`);
    return 1;
  }
  if (existsSync(out) && !isEjectOutput(out)) {
    console.error(`Not ejected: ${out} already exists and is not an earlier eject-wasm output. Remove it or pass --out <folder>.`);
    return 1;
  }
  const top = basename(out);
  const site = await prepareSite(dir, top, { command: 'eject', keepMaps: false });
  if (!site) return 1;

  if (link) {
    let linked: LinkedEngine;
    try {
      linked = await resolveLinkedEngine(args);
    } catch (err) {
      console.error(`Not ejected: ${errorMessage(err)}.`);
      return 1;
    }
    if (reportPlugins(site, linked.paths, { command: 'eject', allowMissing }) === undefined) return 1;
    return writeEject(out, site, { linked });
  }

  let resolved: Engine | undefined;
  try {
    resolved = await resolveEngine(args, { defaultRemote: true });
  } catch (err) {
    console.error(`Not ejected: ${errorMessage(err)}.`);
    return 1;
  }
  if (!resolved) {
    console.error(`Not ejected: no wasm engine found; ${ENGINE_HINT}.`);
    return 1;
  }
  let paths: string[];
  try {
    paths = engineFiles(resolved.dir).map((f) => f.path);
  } catch (err) {
    console.error(`Not ejected: ${errorMessage(err)}.`);
    return 1;
  }
  if (reportPlugins(site, paths, { command: 'eject', allowMissing }) === undefined) return 1;
  return writeEject(out, site, { carried: resolved, devtools: args.flags['devtools'] === true });
}

/** Which command is running, for its messages: `eject-wasm`, or `pack --web` ({@link packWeb}). */
type SiteCommand = 'eject' | 'pack';

/** "Not ejected" or "Not packed". */
function notDone(command: SiteCommand): string {
  return command === 'eject' ? 'Not ejected' : 'Not packed';
}

/** An Add On made ready for the web by {@link prepareSite}, before its pages are changed. */
export interface Site {
  /** The Add On folder's `manifest.json`, read after any icon or screenshot was named in it. */
  manifest: Record<string, unknown>;
  addOns: ManifestEntry[];
  /** The zip entries of the Add On folder, under `<top>/` ({@link collect}). */
  entries: ZipEntry[];
  top: string;
  /** The manifest's pages, as paths in the site. */
  pages: string[];
  icons: Map<string, string>;
  sessions: Map<string, string>;
  /** The vendored SDK bundles to replace ({@link sdkBundles}). */
  bundles: Set<string>;
  /** Dotfiles and OS metadata files left out ({@link collect}). */
  skipped: number;
  /** Sources, source maps and build configs left out ({@link collect}). */
  buildOnly: string[];
}

/**
 * The checks and preparation `eject-wasm` and `pack --web` share: collects the Add On folder
 * `dir` under `top`, refuses an Add On with no page or whose pages load what the zip would not
 * hold, makes a missing icon and screenshot in the folder ({@link ensureIconsAndScreenshots}),
 * and works out each page's icon, web session and SDK bundle. Warns about an entry without
 * `"wasm"` in its `targets`, a page loading no SDK bundle, and an SDK upgrade
 * ({@link sdkUpgradeWarning}); `pack` also about module scripts, which LUNA on Windows does not
 * run. Prints why and returns `undefined` when the command must stop.
 */
export async function prepareSite(dir: string, top: string, { command, keepMaps }: { command: SiteCommand; keepMaps: boolean }): Promise<Site | undefined> {
  const not = notDone(command);
  let { manifest, entries: addOns } = readManifest(dir, { quiet: true });
  let collected = collect(dir, top, keepMaps);
  let packed = new Set(collected.entries.filter((e) => e.data).map((e) => e.name.slice(top.length + 1)));
  const pages = [...new Set(addOns.flatMap((a) => (a.html ? [sitePath(a.html)] : [])))];
  if (!pages.length) {
    console.error(`${not}: no Add On in manifest.json has an "html" page to open.`);
    return undefined;
  }
  for (const a of addOns.filter((a) => a.html && !declaresWasm(a))) {
    console.warn(`warning: ${a.name} (${a.id}) does not list "${WASM_TARGET}" in its "targets"; add it to say it runs on the web.`);
  }
  const { errors, warnings } = checkPageReferences(dir, pages, packed);
  // A module script runs on the web; only an output LUNA installs needs the warning.
  for (const w of warnings.filter((w) => command === 'pack' || !/module script/.test(w))) console.warn(`warning: ${w}`);
  if (errors.length) {
    console.error(`${not}; the Add On would not load:\n  - ${errors.join('\n  - ')}`);
    return undefined;
  }
  // An Add On that is only ever ejected still gets the icon and screenshot LUNA lists it with,
  // made in its own folder as pack makes them: the author sees them, and later packs and ejects
  // reuse them.
  const images = await ensureIconsAndScreenshots(dir, addOns);
  if (images.errors.length) {
    console.error(`${not}; manifest.json is wrong:\n  - ${images.errors.join('\n  - ')}`);
    return undefined;
  }
  for (const w of images.warnings) console.warn(`warning: ${w}`);
  for (const line of images.made) console.log(line);
  if (images.changed) {
    ({ manifest, entries: addOns } = readManifest(dir, { quiet: true }));
    collected = collect(dir, top, keepMaps);
    packed = new Set(collected.entries.filter((e) => e.data).map((e) => e.name.slice(top.length + 1)));
  }
  const bundles = sdkBundles(dir, pages);
  for (const page of pages.filter((p) => !bundles.pages.has(p))) {
    console.warn(`warning: ${page} loads no luna.global.js, so the ${command === 'eject' ? 'ejected' : 'packed'} page keeps whatever SDK it carries. It runs on the web only if that SDK supports the wasm engine; vendor the SDK (vendor/luna.global.js) to have it replaced.`);
  }
  if (bundles.files.size) {
    const upgrade = sdkUpgradeWarning(manifest, addOns, sdkVersion(), command);
    if (upgrade) console.warn(`warning: ${upgrade}`);
  }
  return {
    manifest,
    addOns,
    entries: collected.entries,
    top,
    pages,
    icons: pageIcons(addOns, packed),
    sessions: pageWebSessions(manifest, addOns),
    bundles: bundles.files,
    skipped: collected.skipped,
    buildOnly: collected.buildOnly,
  };
}

/** The flags `pack --web` refuses, and why: each belongs to `eject-wasm`. */
const NOT_FOR_PACK: Record<string, string> = {
  engine: 'it links the engine published on the engine remote, and --engine names a local build (eject-wasm --engine carries one)',
  devtools: 'what it makes is published, so it never carries the dev tools (eject-wasm --devtools does)',
  'allow-missing-plugins': 'an Add On that requires a plug-in the wasm engine lacks is not packed for the web (eject-wasm --allow-missing-plugins ejects it anyway)',
  'link-engine': 'it always links the engine',
};

/**
 * @hidden Wasm support is not released: `--web` stays out of `usage()` and the docs.
 *
 * `ua-builder pack --web`, for an Add On whose manifest lists `"wasm"` in `targets` (see
 * {@link declaresWasm}): one `.lunaaddon` that installs in LUNA and runs on the web. It is a
 * linked eject (`eject-wasm --link-engine`): the same checks ({@link prepareSite}), the pages
 * given the engine metas and linked to the engine on the remote ({@link resolveLinkedEngine};
 * `--engine-version` pins one, `--engine-remote` names the remote), the vendored SDK replaced,
 * and the manifest's `wasm_version` naming the engine. A required plug-in the engine lacks stops
 * it ({@link pluginCheck}). Unlike the eject, the top folder is `top`, the Add On folder's name,
 * as for a plain pack, so it installs over the same Add On; and it writes only the zip, with no
 * `README.txt`. LUNA opens the pages with `?port=`, so there they ignore the metas and talk to
 * LUNA. Refuses the eject-only flags ({@link NOT_FOR_PACK}).
 */
export async function packWeb(args: Args, dir: string, top: string, out: string): Promise<number> {
  for (const [key, why] of Object.entries(NOT_FOR_PACK)) {
    if (args.flags[key] !== undefined) {
      console.error(`Not packed: pack --web takes no --${key}: ${why}.`);
      return 1;
    }
  }
  const site = await prepareSite(dir, top, { command: 'pack', keepMaps: !!args.flags['source-maps'] });
  if (!site) return 1;
  let linked: LinkedEngine;
  try {
    linked = await resolveLinkedEngine(args);
  } catch (err) {
    console.error(`Not packed: ${errorMessage(err)}.`);
    return 1;
  }
  const plugins = reportPlugins(site, linked.paths, { command: 'pack', allowMissing: false });
  if (plugins === undefined) return 1;
  const files = siteFiles(site, { linked });
  rmSync(out, { recursive: true, force: true });
  writeFileSync(out, createZip(files));

  const first = site.addOns.find((a) => a.html)!;
  const version = first.version ?? (typeof site.manifest['version'] === 'string' ? site.manifest['version'] : '');
  const origin = new URL(linked.base).origin;
  console.log(`Packed ${first.name}${version ? ` ${version}` : ''} for LUNA and the web -> ${out}`);
  console.log(`  Manifest id: ${site.addOns.map((a) => a.id).join(', ')}`);
  console.log(`  SDK:         ${sdkVersion()}`);
  console.log(`  Wasm engine: ${linked.version} (${linked.engineId}), ${linked.from === FROM_LATEST ? 'the latest on the remote' : `pinned by --engine-version`}; linked, not included`);
  console.log(`  Plug-ins:    ${plugins}`);
  const store = siteStore(site.manifest, site.addOns);
  console.log(`  Web storage: ${store ? `its own (${store})` : 'shared with every page on the origin that has none of its own ("web_store": "shared")'}`);
  if (site.skipped) console.log(`Left out ${site.skipped} dotfile(s) and OS metadata file(s)`);
  if (site.buildOnly.length) {
    const shown = site.buildOnly.slice(0, 6).join(', ') + (site.buildOnly.length > 6 ? `, and ${site.buildOnly.length - 6} more` : '');
    console.log(`Left out sources, source maps and build configs: ${shown}${args.flags['source-maps'] ? '' : ' (--source-maps keeps the maps)'}`);
  }
  console.log(`Ready. Install it by opening it in LUNA (double-click it). For the web, Universal Audio hosts it: it runs only on ${origin}, where its engine is. This command makes the file only; it uploads nothing.`);
  return 0;
}

/** A manifest page or path as a `/`-separated path in the site, without a query or fragment. */
function sitePath(path: string): string {
  return posix.normalize(path.split(/[?#]/)[0]!.split(sep).join('/'));
}

/**
 * The icon each manifest page names in its tab ({@link withIconLink}): the manifest `icon` of the
 * first Add On opening that page, when the eject carries it (`packed`). Paths are in the site.
 */
export function pageIcons(addOns: ManifestEntry[], packed: Set<string>): Map<string, string> {
  const icons = new Map<string, string>();
  for (const a of addOns) {
    const icon = typeof a['icon'] === 'string' && a['icon'] ? sitePath(a['icon']) : undefined;
    if (!a.html || !icon || !packed.has(icon)) continue;
    const page = sitePath(a.html);
    if (!icons.has(page)) icons.set(page, icon);
  }
  return icons;
}

/**
 * `[major, minor, patch, release, build]` of a version such as `3.1.2`, `3.1.3-beta.1` or
 * `3.1.3.42`, where `release` is 1 for a release and 0 for a prerelease (which comes before its
 * release), and `build` is the installer's build number (0 when there is none), or `undefined`
 * when `v` is not one. An installed SDK, and every Add On it makes, carries the build number:
 * the installer stamps `package.json` with it, and Updates of one version differ only there.
 */
function versionParts(v: unknown): number[] | undefined {
  const m = typeof v === 'string' ? /^\s*v?(\d+)\.(\d+)(?:\.(\d+)(?:\.(\d+))?)?(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?\s*$/.exec(v) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0), m[5] ? 0 : 1, Number(m[4] ?? 0)] : undefined;
}

/** Negative when version `a` comes before `b`, positive after, 0 the same (both as {@link versionParts} reads them). */
function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < 5; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/**
 * The warning an eject gives when it upgrades the Add On's SDK, or `undefined` when it does not.
 * The eject replaces the vendored SDK bundle with `current`'s ({@link sdkBundles}), so an Add On
 * built against an older SDK gets every change since without notice. Each entry is built against
 * its own `sdk_version`, or the top-level one; the oldest counts. A missing or unreadable one is
 * an unknown version, warned about too. Same or newer: no warning. `command` names what upgrades
 * it: `eject-wasm`, or `pack --web`.
 */
export function sdkUpgradeWarning(manifest: Record<string, unknown>, addOns: ManifestEntry[], current: string, command: SiteCommand = 'eject'): string | undefined {
  const now = versionParts(current);
  if (!now) return undefined;
  const declared = addOns.map((a) => (a as { sdk_version?: unknown }).sdk_version ?? manifest['sdk_version']);
  const test = `Test the ${command === 'eject' ? 'ejected folder' : 'packed Add On'} in LUNA as well as on the web, and read the CHANGELOG entries`;
  const bad = declared.findIndex((v) => !versionParts(v));
  if (bad >= 0 || !declared.length) {
    const v = declared[bad];
    const said = v === undefined || v === null ? 'names no "sdk_version"' : `has "sdk_version": ${JSON.stringify(v)}, which is not a version`;
    return `manifest.json ${said}, so the SDK the Add On was built against is unknown. The ${command} upgrades it to ${current}: its SDK bundle is replaced, which may change how it behaves. ${test} up to ${current}.`;
  }
  const oldest = declared.reduce((a, b) => (compareVersions(versionParts(b)!, versionParts(a)!) < 0 ? b : a)) as string;
  if (compareVersions(versionParts(oldest)!, now) >= 0) return undefined;
  return `the Add On was built against SDK ${oldest}, and the ${command} upgrades it to ${current}: its SDK bundle is replaced, and changes since ${oldest} may change how it behaves. ${test} from ${oldest} to ${current}.`;
}

/** What {@link pluginCheck} found: the requirements the engine does not meet, by whether they stop the eject. */
export interface PluginCheck {
  /** Required (not `optional`) plug-ins the engine lacks: one line each. */
  missing: string[];
  /** `optional` ones it lacks: one line each. */
  optional: string[];
  /** True when the Add On requires plug-ins but the engine lists none, so nothing was checked. */
  unchecked: boolean;
  /** True when the Add On declares any plug-in, required or optional. */
  declared: boolean;
}

/**
 * Checks the manifest's `requires_plugins` against the plug-ins the wasm engine carries
 * (`engineIds`, from {@link enginePluginIds}; `undefined` when it lists none). Each entry needs its
 * own list, or the top-level one when it has none (an entry's `[]` needs nothing). A requirement
 * is met when any of its ids is in the engine; `min_version` is not checked, since the engine
 * publishes no plug-in versions. An Add On that declares no plug-ins is not checked at all.
 */
export function pluginCheck(manifest: Record<string, unknown>, addOns: ManifestEntry[], engineIds: string[] | undefined): PluginCheck {
  const unmet = new Map<string, { ids: string[]; optional: boolean; by: string[] }>();
  let declared = false;
  for (const a of addOns) {
    for (const { requirement: r, ids } of declaredPlugins(manifest, a) ?? []) {
      if (!ids.length) continue;
      declared = true;
      if (!engineIds || ids.some((id) => engineIds.includes(id))) continue;
      const label = typeof r.name === 'string' && r.name ? `${r.name} (${ids.join(' or ')})` : ids.join(' or ');
      const seen = unmet.get(label) ?? { ids, optional: true, by: [] };
      seen.optional &&= r.optional === true;
      if (!seen.by.includes(a.name)) seen.by.push(a.name);
      unmet.set(label, seen);
    }
  }
  const lines = (optional: boolean): string[] =>
    [...unmet].filter(([, u]) => u.optional === optional).map(([label, u]) => `${label}, ${optional ? 'optional for' : 'required by'} ${u.by.join(', ')}`);
  return { missing: lines(false), optional: lines(true), unchecked: declared && !engineIds, declared };
}

/** What each page's engine loads on the web ({@link pagePluginLines}). */
export interface PagePluginReport {
  /** One line per page: `index.html loads uaudio_luna_channel`. */
  lines: string[];
  /** One per page whose Add Ons declare plug-ins but none the engine has, so it loads none. */
  warnings: string[];
}

/**
 * What each of the site's pages has the wasm engine load ({@link pagePlugins}), in words: the
 * engine's default set, a list, or no plug-ins. A declared list replaces the default set, so a
 * page whose Add Ons declare only plug-ins the engine lacks (a third-party one, say) loads none
 * at all; that gets a warning, since it is rarely meant. A declared `[]` is taken as meant.
 */
export function pagePluginLines(site: Pick<Site, 'manifest' | 'addOns' | 'pages'>, engineIds: string[] | undefined): PagePluginReport {
  const loads = pagePlugins(site.manifest, site.addOns, engineIds);
  const asked = pagePlugins(site.manifest, site.addOns, undefined);
  const lines: string[] = [];
  const warnings: string[] = [];
  for (const page of site.pages) {
    const ids = loads.get(page);
    const named = (ids ?? []).filter((id) => id !== DEFAULT_PLUGINS);
    let what: string;
    if (!ids) what = 'the engine\'s default set (its Add Ons declare no "requires_plugins")';
    else if (!ids.length) what = 'no plug-ins';
    else if (ids.includes(DEFAULT_PLUGINS)) what = `the engine's default set${named.length ? ` and ${named.join(', ')}` : ''}`;
    else what = `only ${named.join(', ')}`;
    lines.push(`On the web, ${page} loads ${what}`);
    const wanted = asked.get(page) ?? [];
    if (ids && !ids.length && wanted.length) {
      warnings.push(`on the web, ${page} loads no plug-ins: the wasm engine has none of the ones its Add Ons declare (${wanted.join(', ')}), and a declared "requires_plugins" replaces the engine's default set. Add the plug-ins the page inserts, LUNA Channel (uaudio_luna_channel) among them if it uses the console.`);
    }
  }
  return { lines, warnings };
}

/**
 * Prints what {@link pluginCheck} found for the engine whose files are `paths`, and what each page
 * loads on the web ({@link pagePluginLines}), and returns a one-line summary of the check, or
 * `undefined` when the command must stop: a required plug-in is missing and `allowMissing`
 * (`eject-wasm --allow-missing-plugins`) is not set.
 */
function reportPlugins(site: Site, paths: string[], { command, allowMissing }: { command: SiteCommand; allowMissing: boolean }): string | undefined {
  const { manifest, addOns } = site;
  const engineIds = enginePluginIds(paths);
  const { missing, optional, unchecked, declared } = pluginCheck(manifest, addOns, engineIds);
  if (unchecked) console.warn('warning: the wasm engine lists no plug-ins, so the Add On\'s "requires_plugins" was not checked against it.');
  for (const line of optional) console.warn(`warning: the wasm engine does not have ${line}; on the web it runs without it.`);
  const optionalNote = optional.length ? `; it lacks ${optional.length} optional one(s)` : '';
  if (!missing.length || allowMissing) {
    const { lines, warnings } = pagePluginLines(site, engineIds);
    for (const line of warnings) console.warn(`warning: ${line}`);
    for (const line of lines) console.log(line);
  }
  if (!missing.length) {
    if (!declared) return 'none required';
    if (unchecked) return 'not checked: the wasm engine lists no plug-ins';
    return `the wasm engine has every required one${optionalNote}`;
  }
  const has = `The wasm engine has: ${engineIds!.join(', ')}.`;
  if (allowMissing) {
    for (const line of missing) console.warn(`warning: the wasm engine does not have ${line}; ejected anyway (--allow-missing-plugins).`);
    return `the wasm engine lacks ${missing.length} required one(s), ejected anyway${optionalNote}`;
  }
  const escape = command === 'eject' ? ' Pass --allow-missing-plugins to eject anyway, if the Add On works on the web without them.' : ' Take "wasm" out of "targets" (or leave out --web) to pack it for LUNA only.';
  console.error(`${notDone(command)}; the wasm engine does not have plug-ins the Add On requires:\n  - ${missing.join('\n  - ')}\n${has}${escape}`);
  return undefined;
}

/** What {@link writeEject} puts in the site: a carried engine (with the dev tools if asked), or a linked one. */
export type EjectEngine = { carried: Engine; devtools: boolean; linked?: undefined } | { linked: LinkedEngine; carried?: undefined };

/**
 * The vendored SDK bundles the manifest's pages load: every local `<script>` whose file is named
 * `luna.global.js`, wherever it sits (`vendor/luna.global.js` in the templates, but an Add On
 * that shares its page with a web build may keep it elsewhere). `files` are their paths in the
 * Add On folder, `pages` the pages that load one.
 */
export function sdkBundles(dir: string, pages: string[]): { files: Set<string>; pages: Set<string> } {
  const files = new Set<string>();
  const loading = new Set<string>();
  for (const { html, tag, rel } of pageReferences(dir, pages)) {
    if (!rel || !/^<script/i.test(tag) || rel.split('/').pop() !== 'luna.global.js') continue;
    files.add(rel);
    loading.add(html.split(sep).join('/'));
  }
  return { files, pages: loading };
}

/**
 * The site's files as zip entries under `<top>/`: the Add On's entries with each page given its
 * metas (its site's store, {@link engineStoreMeta}, and its plug-ins, {@link enginePluginsMeta}, among them), its web session meta ({@link pageWebSessions}) and its icon link ({@link pageIcons}),
 * each vendored SDK bundle ({@link sdkBundles}) replaced by this SDK's and the manifest pinned
 * ({@link pinnedManifest}), then, for a carried engine, the engine and the dev tools if asked.
 * Changes `site.entries` in place.
 *
 * @throws Error when a carried engine's files can't be read.
 */
export function siteFiles(site: Site, how: EjectEngine): ZipEntry[] {
  const { carried, linked } = how;
  const { top } = site;
  const engine = carried ? engineEntries(carried.dir, top) : [];
  const engineVersion = linked ? linked.version : carried.version;
  // The dev tools panel, which the SDK loads from beside the engine on ?debug=1. Out unless
  // --devtools asks for it, so a published folder never carries it by accident.
  const wantTools = carried !== undefined && how.devtools;
  const toolsPath = wantTools ? devToolsPath() : undefined;
  if (wantTools && !toolsPath) console.warn('warning: this SDK has no luna-devtools.js (run "npm run build" in the SDK), so the ejected folder has no dev tools.');

  const sdkBundle = bundlePath();
  const store = siteStore(site.manifest, site.addOns);
  const plugins = pagePlugins(site.manifest, site.addOns, enginePluginIds(linked ? linked.paths : engineFiles(carried.dir).map((f) => f.path)));
  for (const e of site.entries) {
    const rel = e.name.slice(top.length + 1);
    if (site.pages.includes(rel) && e.data) {
      // The icon link goes in first, so it ends up after the metas the SDK reads.
      const icon = site.icons.get(rel);
      const page = icon ? withIconLink(e.data.toString('utf8'), rel, icon) : e.data.toString('utf8');
      const session = site.sessions.get(rel);
      const ids = plugins.get(rel);
      const withSession = session ? withWebSession(page, session) : page;
      const withPlugins = ids ? withEnginePlugins(withSession, ids) : withSession;
      const html = withEngineUrl(withEngineMeta(withEngineStore(withPlugins, store)), rel, linked?.path);
      e.data = Buffer.from(toolsPath ? html : withDevToolsOff(html), 'utf8');
    }
    // A vendored SDK the pages load is replaced by this one, which has the wasm engine support.
    if (site.bundles.has(rel) && e.data && sdkBundle) e.data = readFileSync(sdkBundle);
    if (rel === 'manifest.json' && e.data) e.data = Buffer.from(pinnedManifest(e.data.toString('utf8'), engineVersion), 'utf8');
  }
  return [
    ...site.entries,
    ...engine.filter((e) => e.name !== `${top}/${ENGINE_FOLDER}/luna-devtools.js`),
    ...(toolsPath ? [{ name: `${top}/${ENGINE_FOLDER}/luna-devtools.js`, data: readFileSync(toolsPath), mtime: statSync(toolsPath).mtime, mode: 0o100644 }] : []),
  ];
}

/**
 * Writes the ejected folder `out` (named `site.top`) and its zip: the {@link siteFiles}, a README,
 * and for a carried engine a `serve.py`. Returns the exit code.
 */
function writeEject(out: string, site: Site, how: EjectEngine): number {
  const { carried, linked } = how;
  const { top, addOns, manifest, pages } = site;
  let files: ZipEntry[];
  try {
    files = siteFiles(site, how);
  } catch (err) {
    console.error(`Not ejected: ${errorMessage(err)}.`);
    return 1;
  }
  const engineDir = carried?.dir;
  const engineId = linked ? linked.engineId : readEngineId(carried.dir);
  const engineVersion = linked ? linked.version : carried.version;
  const first = addOns.find((a) => a.html)!;
  const name = first.name;
  const version = first.version ?? (typeof manifest['version'] === 'string' ? manifest['version'] : '');
  const now = new Date();
  const file = (rel: string, text: string, mode = 0o644): ZipEntry => ({ name: `${top}/${rel}`, data: Buffer.from(text, 'utf8'), mtime: now, mode: 0o100000 | mode });
  const all = linked
    ? [...files, file('README.txt', linkedReadme(name, linked))]
    : [...files, file('serve.py', servePy(pages[0]!), 0o755), file('README.txt', readme(name, pages[0]!))];

  rmSync(out, { recursive: true, force: true });
  for (const e of all) {
    const path = join(dirname(out), ...e.name.split('/'));
    if (!e.data) mkdirSync(path, { recursive: true });
    else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, e.data, { mode: e.mode & 0o777 });
    }
  }
  const zip = `${out}.zip`;
  writeFileSync(zip, createZip(all));

  const label = `${name}${version ? ` ${version}` : ''}`;
  if (linked) {
    const origin = new URL(linked.base).origin;
    console.log(`Ejected ${label}, linked to wasm engine ${linked.engineId} (version ${linked.version}) at ${linked.path}, chosen by ${linked.from}; the engine is not included`);
    console.log(`  ${out}`);
    console.log(`  ${zip}`);
    console.log(`Host it on ${origin}, the engine remote's origin: its pages load the engine from ${linked.url}`);
    return 0;
  }
  if (engineId === undefined) console.warn(`warning: ${engineDir} has no engine_id in its build.json, so the ejected folder cannot say which engine build it carries.`);
  console.log(`Ejected ${label} with wasm engine ${engineId ?? '?'}${engineVersion ? ` (version ${engineVersion})` : ''}, chosen by ${carried.from}`);
  console.log(`  ${out}`);
  console.log(`  ${zip}`);
  console.log(`Run it: python3 "${join(realpathSync(out), 'serve.py')}"`);
  return 0;
}

/** The folder's server: stdlib only, so any Python 3 runs it. */
function servePy(page: string): string {
  return `#!/usr/bin/env python3
"""Serve this folder so a browser can run the Add On on the LUNA wasm engine.

The engine needs SharedArrayBuffer, which browsers give only to pages served with
cross-origin isolation headers, so opening the page from disk or with a plain
\`python3 -m http.server\` does not work. This adds those headers.

    python3 serve.py [--port 8790] [--no-browser]

Then open the URL it prints (it opens it for you unless --no-browser). Ctrl-C to stop.
"""

import argparse
import functools
import http.server
import json
import os
import webbrowser

ROOT = os.path.dirname(os.path.abspath(__file__))
PAGE = ${JSON.stringify(page)}


class IsolatedHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.js': 'text/javascript',
        '.wasm': 'application/wasm',
    }

    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


def describe():
    """'StudioLo 0.1.2 on wasm engine 9b50e6a9eff5', from the two manifests."""
    def load(*parts):
        try:
            with open(os.path.join(ROOT, *parts)) as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}
    manifest = load('manifest.json')
    addon = next((a for a in manifest.get('add_ons') or [] if a.get('html')), manifest)
    engine = load('${ENGINE_FOLDER}', 'build.json')
    return '%s %s on wasm engine %s' % (
        addon.get('name') or addon.get('title') or 'Add On',
        addon.get('version') or manifest.get('version') or '?',
        engine.get('engine_id', '?'))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--port', type=int, default=8790)
    parser.add_argument('--no-browser', action='store_true')
    args = parser.parse_args()

    handler = functools.partial(IsolatedHandler, directory=ROOT)
    for port in range(args.port, args.port + 20):
        try:
            httpd = http.server.ThreadingHTTPServer(('localhost', port), handler)
            break
        except OSError:
            continue
    else:
        raise SystemExit('ports %d-%d are all in use; pass --port' % (args.port, args.port + 19))

    url = 'http://localhost:%d/%s' % (port, PAGE)
    print(describe(), flush=True)
    print('Open %s in Chrome. Ctrl-C to stop.' % url, flush=True)
    if not args.no_browser:
        webbrowser.open(url)
    with httpd:
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
`;
}

function readme(name: string, page: string): string {
  const title = `${name} in the browser (LUNA wasm engine)`;
  return `${title}
${'='.repeat(title.length)}

${name} is a LUNA Add On. This folder runs it in a web browser on the LUNA
engine compiled to WebAssembly, with no LUNA install needed.

Requirements
- Chrome (desktop).
- Python 3. On a Mac, run \`python3 --version\` in Terminal; if macOS offers to
  install the developer tools, accept, then try again.

Start
1. Open Terminal and run:
       python3 <path to this folder>/serve.py
   (Type \`python3 \`, drag serve.py onto the Terminal window, press Return.)
2. Chrome opens http://localhost:8790/${page}. If another browser opens, copy
   that URL into Chrome.
3. Leave Terminal open while it runs. Ctrl-C in Terminal stops the server.

The page must be opened from that URL. Opening ${page} directly does not work.

Using it
- Click anywhere on the page once: browsers keep audio off until you do.
- The engine starts with no session. Create or open one in the Add On.
- Recording asks to use the microphone when a track is armed; allow it. To undo
  a denial, use the site settings icon at the left of Chrome's address bar.

What's in here
- serve.py: a local web server that adds the headers the engine needs.
- ${ENGINE_FOLDER}/: the LUNA wasm engine and the plug-ins it can load
  (${ENGINE_FOLDER}/build.json names the engine build).
- Everything else: the Add On.

Sessions are kept in Chrome's storage for the page's address (port included),
not in this folder. If serve.py reports a different port, earlier sessions
are not visible there.
`;
}

function linkedReadme(name: string, linked: LinkedEngine): string {
  const title = `${name} in the browser (LUNA wasm engine)`;
  return `${title}
${'='.repeat(title.length)}

${name} is a LUNA Add On. This folder runs it in a web browser on the LUNA
engine compiled to WebAssembly, with no LUNA install needed.

The engine is not included. The pages load wasm engine ${linked.version} from
${linked.path} on the server that hosts them, so this folder runs only when it
is hosted on the same origin as the engine remote:

    ${new URL(linked.base).origin}

(${linked.url} must stay there.) Opening it from disk or serving it on any
other host does not work. To try the Add On on your own computer, eject it
again without --link-engine, which includes the engine and a local server.

Hosting it
- Upload the whole folder, for example to ${new URL(linked.base).origin}/sites/<site id>/.
- The server must send the cross-origin isolation headers the engine needs
  (Cross-Origin-Opener-Policy: same-origin and
  Cross-Origin-Embedder-Policy: require-corp) with every page.
- Send these files with Cache-Control: no-cache, so a browser never runs a
  stale copy after an update.

Using it
- Click anywhere on the page once: browsers keep audio off until you do.
- The engine starts with no session. Create or open one in the Add On.
- Recording asks to use the microphone when a track is armed; allow it.
`;
}
