import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import * as nodePath from 'node:path';
import { join, resolve } from 'node:path';
import { ADD_ON_CATEGORIES, suggestAddOnCategories } from '../src/model/add-on-categories';
import { addOnClashes, bundlePath, categoryList, flagNumber, flagString, installedAddOns, isWindow, menuFor, packageRoot, sdkVersion, type Args } from './util';

/**
 * Template files stored without their leading dot, because `npm pack` leaves `.npmrc` and
 * `.gitignore` out of the package: an SDK installed from a package would scaffold without them.
 */
const DOTFILES: Record<string, string> = { npmrc: '.npmrc', gitignore: '.gitignore' };

/** Manifest fields only a `"window"` uses; a browser, app or editor scaffold leaves them out. */
const WINDOW_ONLY_FIELDS = ['floating', 'show_with_session', 'fixed_size', 'keep_aspect_ratio', 'width', 'height'];

/** Drop the named lines from the template's manifest and the comma they leave dangling. */
function withoutFields(manifest: string, fields: string[]): string {
  const kept = manifest.split('\n').filter((line) => !fields.some((f) => line.trimStart().startsWith(`"${f}":`)));
  return kept.join('\n').replace(/,(\s*\})\s*$/, '$1\n');
}

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function titleCase(name: string): string {
  return name.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

/**
 * The SDK's `file:` spec for a scaffold's package.json. npm resolves it against the
 * package.json, so a relative path keeps working when the Add On, or anything above both
 * it and the SDK (a home folder, a synced drive), moves. Cross-drive on Windows has no
 * relative form; only then is the absolute path written.
 */
export function builderPath(dir: string, root: string = packageRoot(), paths: Pick<typeof nodePath, 'relative' | 'isAbsolute' | 'sep'> = nodePath): string {
  const rel = paths.relative(dir, root);
  // Forward slashes either way: npm reads them on Windows too, and a raw `C:\Users` written
  // into package.json is invalid JSON (`\U` is no escape).
  return (paths.isAbsolute(rel) ? root : rel).split(paths.sep).join('/');
}

/** Copy the vendored script-tag bundle into an Add On folder. */
export function vendorBundle(target: string): void {
  const src = bundlePath();
  if (!src) throw new Error(`No SDK bundle under ${packageRoot()}. Run "npm run build" in the builder package.`);
  mkdirSync(join(target, 'vendor'), { recursive: true });
  cpSync(src, join(target, 'vendor', 'luna.global.js'));
  if (existsSync(`${src}.map`)) cpSync(`${src}.map`, join(target, 'vendor', 'luna.global.js.map'));
}

/** What `ua-builder install` does on this platform, for the next-steps text. */
export function installNote(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? "copy into LUNA's Add Ons folder; run it again after each change"
    : "link into LUNA's Add Ons folder, so edits are live";
}

export async function newAddOn(args: Args): Promise<number> {
  const name = args.positional[0];
  if (!name) {
    console.error('usage: ua-builder new <name> [--id com.x.y] [--name "Name"] [--manufacturer "Name"] [--description "Text"] [--categories "MIDI,Utility"] [--target window|app|page|browser|editor] [--no-floating] [--show-with-session] [--width N --height N] [--template add-on-basic|add-on-typescript] [--dir path]\n  --no-floating, --show-with-session, --width and --height apply to --target window only\n  app: stands on its own (its own sessions, no Timeline or Mixer needed); page: fills the LUNA window, relies on the rest of LUNA and always goes with the open session');
    return 2;
  }
  const dir = resolve(flagString(args, 'dir') ?? process.cwd(), name);
  if (existsSync(dir)) {
    console.error(`${dir} already exists`);
    return 1;
  }
  const target = flagString(args, 'target') ?? 'window';
  if (!['window', 'app', 'page', 'browser', 'editor'].includes(target)) {
    console.error(`unknown --target "${target}"; use window, app, page, browser or editor`);
    return 2;
  }
  const templates = join(packageRoot(), 'templates');
  const template = join(templates, flagString(args, 'template') ?? 'add-on-basic');
  if (!existsSync(template)) {
    console.error(`template not found: ${template}\navailable: ${readdirSync(templates).filter((t) => !t.startsWith('.')).join(', ')}`);
    return 1;
  }
  // A template with a tsconfig.json builds src/ into dist/ before the page can load.
  const typescript = existsSync(join(template, 'tsconfig.json'));
  const id = flagString(args, 'id') ?? `com.example.${slug(name)}`;
  // --title is the flag's old spelling, kept as an alias.
  const displayName = flagString(args, 'name') ?? flagString(args, 'title') ?? titleCase(name);
  const manufacturer = flagString(args, 'manufacturer');
  const description = flagString(args, 'description');
  // --category is accepted as an alias. Names match without case; the manifest gets them as listed.
  const categoriesFlag = flagString(args, 'categories') ?? flagString(args, 'category');
  let categories: string[] | undefined;
  if (categoriesFlag !== undefined) {
    categories = [];
    for (const raw of categoriesFlag.split(',').map((c) => c.trim()).filter(Boolean)) {
      const match = ADD_ON_CATEGORIES.find((c) => c.name.toLowerCase() === raw.toLowerCase());
      if (!match) {
        console.error(`unknown category "${raw}"; use one or more of ${categoryList()}, separated by commas`);
        return 2;
      }
      if (!categories.includes(match.name)) categories.push(match.name);
    }
    if (!categories.length) {
      console.error(`--categories needs one or more of ${categoryList()}`);
      return 2;
    }
  }
  const clashes = addOnClashes([{ id, name: displayName }], installedAddOns());
  if (clashes.length) {
    console.error(`An installed Add On already uses this identity:\n  - ${clashes.join('\n  - ')}\nPick another with --id com.x.y and/or --name "Name".`);
    return 1;
  }
  const replacements: Record<string, string> = {
    __NAME__: name,
    __SLUG__: slug(name),
    __ID__: id,
    __TITLE__: displayName,
    __MANUFACTURER__: JSON.stringify(manufacturer ?? '').slice(1, -1),
    __DESCRIPTION__: JSON.stringify(description ?? '').slice(1, -1),
    __CATEGORIES__: JSON.stringify(categories ?? []),
    __TARGET__: target,
    __FLOATING__: String(!args.flags['no-floating']),
    __SHOW_WITH_SESSION__: String(!!args.flags['show-with-session']),
    __WIDTH__: String(flagNumber(args, 'width', 900)),
    __HEIGHT__: String(flagNumber(args, 'height', 600)),
    __SDK_VERSION__: sdkVersion(),
    __BUILDER_PATH__: builderPath(dir),
  };
  for (const file of walk(template)) {
    const rel = file.slice(template.length + 1);
    const dest = join(dir, DOTFILES[rel] ?? rel);
    mkdirSync(join(dest, '..'), { recursive: true });
    let text = readFileSync(file, 'utf8');
    for (const [k, v] of Object.entries(replacements)) text = text.replaceAll(k, v);
    if (rel === 'manifest.json') {
      const omit = [...(isWindow(target) ? [] : WINDOW_ONLY_FIELDS), ...(manufacturer ? [] : ['manufacturer']), ...(description ? [] : ['description']), ...(categories ? [] : ['categories'])];
      if (omit.length) text = withoutFields(text, omit);
    }
    writeFileSync(dest, text);
  }
  vendorBundle(dir);
  if (target === 'page') {
    console.log('A "page" always goes with the open session: the session reopens on it, closing the session closes it, and it is disabled with no session open. Use --target app for an Add On that stands on its own.\n');
  }
  if (!categories) {
    const guess = suggestAddOnCategories(`${displayName} ${description ?? ''}`);
    console.log(`No --categories given, so manifest.json has none. Add a "categories" array with one or more of
${categoryList()}
(suggested from the name${description ? ' and description' : ''}: ${guess.map((g) => `"${g}"`).join(', ')}). See docs/MANIFEST.md.
`);
  }
  if (typescript) {
    console.log(`Created ${dir}

Next:
  cd ${name}
  npm install                 # TypeScript, Vite, vitest and the SDK
  npm test                    # runs against Luna.MockEngine, no LUNA needed
  npm run build               # src/ -> dist/main.js, the classic script index.html loads
  npx ua-builder serve        # http://localhost:8790/ (LUNA must be running for live data)
  npx ua-builder install      # ${installNote()}; it appears under ${menuFor(target)}
  npm run pack                # build, then a .lunaaddon without sources or source maps

Edit src/main.ts for the UI and src/logic.ts for the parts tests exercise; run npm run dev to
rebuild on save. See docs/QUICKSTART.md.`);
    return 0;
  }
  console.log(`Created ${dir}

Next:
  cd ${name}
  npm install                 # vitest + the SDK for tests
  npm test                    # runs against Luna.MockEngine, no LUNA needed
  npx ua-builder serve        # http://localhost:8790/ (LUNA must be running for live data)
  npx ua-builder install      # ${installNote()}; it appears under ${menuFor(target)}

Edit main.js for the UI and logic.js for the parts tests exercise. See docs/QUICKSTART.md.`);
  return 0;
}
