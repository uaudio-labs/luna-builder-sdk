/** `ua-builder eject-wasm` copies a built Add On and a wasm engine into a folder a browser runs on its own. */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENGINE_META, DEVTOOLS_OFF_META, ejectFolderName, engineStoreId, engineStoreMeta, ejectWasm, engineUrlMeta, hasIconLink, iconLink, pageIcons, pageWebSessions, webSessionMeta, webSessionPackageUid, pinnedManifest, pluginCheck, sdkUpgradeWarning, withEngineMeta, withEngineUrl, withDevToolsOff, withIconLink } from '../../cli/eject-wasm';
import { pack } from '../../cli/pack';
import { bundlePath, devToolsPath, parseArgs, readManifest, sdkVersion, type Args, type ManifestEntry } from '../../cli/util';
import { fakeEngine, listingEngine, quietly, removeTemps, scaffold, temp } from '../helpers/cli';

// pack makes a missing screenshot with `ua-builder probe`; stand in for it, so no Chrome is needed.
const probeRun = vi.hoisted(() => vi.fn());
vi.mock('../../cli/probe', () => ({ probe: probeRun }));
beforeEach(() => {
  probeRun.mockReset().mockImplementation(async (args: Args) => {
    writeFileSync(String(args.flags['screenshot']), 'png');
    return 0;
  });
});

/** Run `run` with `cwd` as the current directory, where the default output goes. */
async function inDir<T>(cwd: string, run: () => Promise<T>): Promise<T> {
  const spy = vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  try {
    return await run();
  } finally {
    spy.mockRestore();
  }
}

/** Every file under `dir`, `/`-separated and relative to it. */
function files(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p).split('\\').join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

/** The names in a zip's central directory. */
function zipNames(zip: Buffer): string[] {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = zip.readUInt32LE(end + 16);
  const names: string[] = [];
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const nameLength = zip.readUInt16LE(at + 28);
    names.push(zip.toString('utf8', at + 46, at + 46 + nameLength));
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return names;
}

beforeAll(() => {
  if (!bundlePath() || !devToolsPath()) throw new Error('run "npm run build" first: the scaffold vendors dist/luna.global.js, and ejects copy dist/luna-devtools.js');
});

afterEach(removeTemps);

describe('ua-builder eject-wasm', () => {
  it('tells the engine meta and the tools-off meta apart', () => {
    const toolsOff = withDevToolsOff('<head></head>');
    expect(toolsOff).toBe(`<head>\n${DEVTOOLS_OFF_META}</head>`);
    // A page that turns the tools off still gets the engine meta, and the reverse.
    expect(withEngineMeta(toolsOff)).toContain(ENGINE_META);
    expect(withDevToolsOff(withEngineMeta('<head></head>'))).toContain(DEVTOOLS_OFF_META);
    expect(withDevToolsOff(toolsOff)).toBe(toolsOff);
  });

  it('puts the engine meta first in <head>, and leaves a page that names an engine alone', () => {
    expect(withEngineMeta('<!doctype html>\n<html>\n<head lang="en">\n  <script src="a.js"></script>\n</head>\n</html>')).toBe(
      `<!doctype html>\n<html>\n<head lang="en">\n  ${ENGINE_META}\n  <script src="a.js"></script>\n</head>\n</html>`,
    );
    expect(withEngineMeta('<html><body></body></html>')).toBe(`<html>\n${ENGINE_META}<body></body></html>`);
    expect(withEngineMeta('<script></script>')).toBe(`${ENGINE_META}\n<script></script>`);
    const named = '<head><meta name="luna-engine" content="luna"></head>';
    expect(withEngineMeta(named)).toBe(named);
  });

  it('names the engine folder relative to each page, so the site works from any folder of its host', () => {
    expect(engineUrlMeta('index.html')).toBe('<meta name="luna-engine-url" content="__engine/">');
    expect(engineUrlMeta('pages/mix.html')).toBe('<meta name="luna-engine-url" content="../__engine/">');
    expect(engineUrlMeta('a/b/c.html')).toBe('<meta name="luna-engine-url" content="../../__engine/">');
    const named = '<head><meta name="luna-engine-url" content="https://cdn/engine/"></head>';
    expect(withEngineUrl(named, 'index.html')).toBe(named);
  });

  it("labels the manifest with the engine's version at the top level, in place", () => {
    const flat = '{\n  "id": "a",\n  "wasm_version": "3.2",\n  "html": "index.html"\n}\n';
    expect(pinnedManifest(flat, '3.2.0')).toBe('{\n  "id": "a",\n  "wasm_version": "3.2.0",\n  "html": "index.html"\n}\n');
    expect(JSON.parse(pinnedManifest('{"id":"a"}', '3.3.0'))).toEqual({ id: 'a', wasm_version: '3.3.0' });
    const pkg = JSON.stringify({ package_name: 'P', wasm_version: '3.0.0', add_ons: [{ id: 'a' }, { id: 'b' }] }, null, 4);
    expect(JSON.parse(pinnedManifest(pkg, '3.2.0'))).toEqual({ package_name: 'P', wasm_version: '3.2.0', add_ons: [{ id: 'a' }, { id: 'b' }] });
    // A local build has no engine version, so nothing claims one.
    expect(JSON.parse(pinnedManifest(pkg, undefined))).toEqual({ package_name: 'P', add_ons: [{ id: 'a' }, { id: 'b' }] });
    expect(pinnedManifest(pkg, '3.2.0')).toMatch(/^\{\n {4}"package_name"/);
  });

  it('names the output after the package name', () => {
    expect(ejectFolderName('StudioLo', '/x/src')).toBe('studiolo-web');
    expect(ejectFolderName(' My Add On ', '/x/src')).toBe('my-add-on-web');
    expect(ejectFolderName(undefined, '/x/Video Window')).toBe('video-window-web');
    expect(ejectFolderName('a/b', '/x/src')).toBe('src-web');
    expect(ejectFolderName('..', '/x/src')).toBe('src-web');
  });

  it('writes the Add On, the engine, serve.py and a README in the current directory, and a zip of it', async () => {
    const { parent, dir } = await scaffold();
    const before = new Map(files(dir).map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
    const { result: code, out: log } = await inDir(parent, () => quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine()]))));
    expect(code, log).toBe(0);

    const out = join(parent, 'demo-web');
    const written = files(out);
    for (const f of ['manifest.json', 'index.html', 'main.js', 'vendor/luna.global.js', 'serve.py', 'README.txt']) expect(written, f).toContain(f);
    expect(written.filter((f) => f.startsWith('__engine/'))).toEqual([
      '__engine/build.json',
      '__engine/luna-engine.js',
      '__engine/luna-engine.wasm',
      '__engine/plugins/uaudio_luna_channel.lunacomponent/plugin.wasm',
    ]);
    expect(written.some((f) => f.endsWith('.map'))).toBe(false);
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain(ENGINE_META);
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain(engineUrlMeta('index.html'));
    // No dev tools unless asked for, and ?debug=1 asks for nothing: the page says they are off.
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain(DEVTOOLS_OFF_META);
    expect(readFileSync(join(out, 'vendor', 'luna.global.js'))).toEqual(readFileSync(bundlePath()!));
    expect(readFileSync(join(out, 'serve.py'), 'utf8')).toContain('PAGE = "index.html"');
    expect(statSync(join(out, 'serve.py')).mode & 0o100).toBeTruthy();
    expect(log).toMatch(/Ejected .* with wasm engine abc123/);

    const zipped = zipNames(readFileSync(`${out}.zip`)).filter((n) => !n.endsWith('/'));
    expect(zipped.sort()).toEqual(written.map((f) => `demo-web/${f}`));

    // The Add On's own folder gains only the icon and screenshot it lacked, named in its manifest.
    expect(files(dir)).toEqual([...before.keys(), 'icon.png', 'screenshot.png'].sort());
    for (const [f, text] of before) if (f !== 'manifest.json') expect(readFileSync(join(dir, f), 'utf8'), f).toBe(text);
    expect(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))).toEqual({ ...JSON.parse(before.get('manifest.json')!), icon: 'icon.png', screenshot: 'screenshot.png' });
  });

  it("carries the files a local build's build.json lists, one outside plugins/ included", async () => {
    const { parent, dir } = await scaffold();
    const engine = listingEngine({ 'luna-engine.worker.js': '// worker' });
    const { result: code, out: log } = await inDir(parent, () => quietly(() => ejectWasm(parseArgs([dir, '--engine', engine]))));
    expect(code, log).toBe(0);
    expect(files(join(parent, 'demo-web')).filter((f) => f.startsWith('__engine/'))).toEqual([
      '__engine/build.json',
      '__engine/luna-engine.js',
      '__engine/luna-engine.wasm',
      '__engine/luna-engine.worker.js',
      '__engine/plugins/uaudio_luna_channel.lunacomponent/plugin.wasm',
    ]);
  });

  it('leaves the dev tools out by default, in the folder and the zip', async () => {
    const { parent, dir } = await scaffold();
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    expect(files(join(parent, 'site')).filter((f) => f.includes('luna-devtools'))).toEqual([]);
    expect(zipNames(readFileSync(join(parent, 'site.zip'))).filter((n) => n.includes('luna-devtools'))).toEqual([]);
    const page = readFileSync(join(parent, 'site', 'index.html'), 'utf8');
    expect(page).toContain(ENGINE_META);
    expect(page).toContain(DEVTOOLS_OFF_META);
  });

  it('copies in the dev tools with --devtools', async () => {
    const { parent, dir } = await scaffold();
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site'), '--devtools'])));
    expect(code, log).toBe(0);
    expect(readFileSync(join(parent, 'site', '__engine', 'luna-devtools.js'))).toEqual(readFileSync(devToolsPath()!));
    expect(zipNames(readFileSync(join(parent, 'site.zip')))).toContain('site/__engine/luna-devtools.js');
    // The page doesn't turn them off, so ?debug=1 opens them.
    expect(readFileSync(join(parent, 'site', 'index.html'), 'utf8')).not.toContain('luna-devtools');
  });

  it('ejects a built TypeScript Add On as its built page', async () => {
    const { parent, dir } = await scaffold('--template', 'add-on-typescript');
    mkdirSync(join(dir, 'dist'));
    writeFileSync(join(dir, 'dist', 'main.js'), '(function(){})();');
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    const written = files(join(parent, 'site'));
    expect(written).toContain('dist/main.js');
    expect(written.some((f) => f.startsWith('src/') || f.endsWith('.ts'))).toBe(false);
    expect(existsSync(join(parent, 'site.zip'))).toBe(true);
  });

  it('replaces the SDK bundle the page loads wherever it sits, and leaves other copies alone', async () => {
    // Shaped like an Add On that shares its page with a web build: the page in public/, the SDK
    // under addons/luna/vendor/ (Listening Booth).
    const { parent, dir } = await scaffold();
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, html: 'public/page.html' }, null, 2));
    mkdirSync(join(dir, 'public'));
    writeFileSync(join(dir, 'public', 'page.html'), '<!doctype html><html><head></head><body>\n<!-- <script src="../vendor/luna.global.js"></script> -->\n<script src="../addons/luna/vendor/luna.global.js"></script>\n<script src="../main.js"></script>\n</body></html>');
    mkdirSync(join(dir, 'addons', 'luna', 'vendor'), { recursive: true });
    writeFileSync(join(dir, 'addons', 'luna', 'vendor', 'luna.global.js'), '/* an older SDK */');
    writeFileSync(join(dir, 'vendor', 'luna.global.js'), '/* not loaded by any page */');
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    const out = join(parent, 'site');
    expect(readFileSync(join(out, 'addons', 'luna', 'vendor', 'luna.global.js'))).toEqual(readFileSync(bundlePath()!));
    expect(readFileSync(join(out, 'vendor', 'luna.global.js'), 'utf8')).toBe('/* not loaded by any page */');
    expect(readFileSync(join(out, 'public', 'page.html'), 'utf8')).toContain(engineUrlMeta('public/page.html'));
    expect(log).not.toMatch(/loads no luna\.global\.js/);
  });

  it('warns when a page loads no vendored SDK, since its own SDK cannot be replaced', async () => {
    const { parent, dir } = await scaffold();
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    writeFileSync(join(dir, 'index.html'), html.replace('<script src="vendor/luna.global.js"></script>', ''));
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    expect(log).toMatch(/warning: index\.html loads no luna\.global\.js/);
  });

  it('refuses, writing nothing, when the engine folder holds no engine', async () => {
    const { parent, dir } = await scaffold();
    const { result: code, out: log } = await inDir(parent, () => quietly(() => ejectWasm(parseArgs([dir, '--engine', temp()]))));
    expect(code).toBe(1);
    expect(log).toMatch(/--engine .* holds no luna-engine\.js/);
    expect(existsSync(join(parent, 'demo-web'))).toBe(false);
    expect(existsSync(join(parent, 'demo-web.zip'))).toBe(false);
  });

  it('leaves an output inside the Add On out of later ejects and packs', async () => {
    const { parent, dir } = await scaffold();
    const engine = fakeEngine();
    expect((await inDir(dir, () => quietly(() => ejectWasm(parseArgs([dir, '--engine', engine]))))).result).toBe(0);
    expect(existsSync(join(dir, 'demo-web', 'serve.py'))).toBe(true);

    expect((await inDir(dir, () => quietly(() => ejectWasm(parseArgs([dir, '--engine', engine]))))).result).toBe(0);
    expect(files(join(dir, 'demo-web')).some((f) => f.startsWith('demo-web/'))).toBe(false);

    const lunaaddon = join(parent, 'demo.lunaaddon');
    expect((await quietly(() => pack(parseArgs([dir, '--out', lunaaddon])))).result).toBe(0);
    expect(zipNames(readFileSync(lunaaddon)).some((n) => n.includes('demo-web') || n.includes('__engine'))).toBe(false);
  });

  it('refuses an output that is or holds the Add On, and a folder that is not an earlier eject', async () => {
    const { parent, dir } = await scaffold();
    const engine = fakeEngine();
    for (const out of [dir, parent]) {
      const holding = await quietly(() => ejectWasm(parseArgs([dir, '--engine', engine, '--out', out])));
      expect(holding.result, out).toBe(1);
      expect(holding.out).toMatch(/would replace the Add On folder/);
    }
    expect(existsSync(join(dir, 'manifest.json'))).toBe(true);

    mkdirSync(join(parent, 'mine'));
    writeFileSync(join(parent, 'mine', 'notes.txt'), 'keep');
    const taken = await quietly(() => ejectWasm(parseArgs([dir, '--engine', engine, '--out', join(parent, 'mine')])));
    expect(taken.result).toBe(1);
    expect(readFileSync(join(parent, 'mine', 'notes.txt'), 'utf8')).toBe('keep');

    // An earlier eject is replaced: nothing stale survives.
    const again = () => inDir(parent, () => quietly(() => ejectWasm(parseArgs([dir, '--engine', engine]))));
    expect((await again()).result).toBe(0);
    writeFileSync(join(parent, 'demo-web', 'stale.txt'), 'x');
    expect((await again()).result).toBe(0);
    expect(existsSync(join(parent, 'demo-web', 'stale.txt'))).toBe(false);
  });

  it('makes a missing icon and screenshot in the Add On, as pack does, and ejects them', async () => {
    const { parent, dir } = await scaffold();
    const { result: code, out: log } = await inDir(parent, () => quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine()]))));
    expect(code, log).toBe(0);
    expect(probeRun).toHaveBeenCalledOnce();
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    expect([manifest.icon, manifest.screenshot]).toEqual(['icon.png', 'screenshot.png']);
    for (const f of ['icon.png', 'screenshot.png']) {
      expect(readFileSync(join(parent, 'demo-web', f)), f).toEqual(readFileSync(join(dir, f)));
      expect(zipNames(readFileSync(join(parent, 'demo-web.zip')))).toContain(`demo-web/${f}`);
    }
    const ejected = JSON.parse(readFileSync(join(parent, 'demo-web', 'manifest.json'), 'utf8'));
    expect([ejected.icon, ejected.screenshot]).toEqual(['icon.png', 'screenshot.png']);
    expect(log).toContain('Made icon.png from what the Add On does');
    expect(log).toContain('Made screenshot.png with the page on the mock engine');
    // The page names the icon, so a hosted copy has a favicon.
    expect(readFileSync(join(parent, 'demo-web', 'index.html'), 'utf8')).toContain('<link rel="icon" href="icon.png">');
  });

  it('keeps an icon and screenshot the Add On already has', async () => {
    const { parent, dir } = await scaffold();
    mkdirSync(join(dir, 'art'));
    writeFileSync(join(dir, 'art', 'mine.png'), 'mine');
    writeFileSync(join(dir, 'art', 'shot.png'), 'shot');
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, icon: 'art/mine.png', screenshot: 'art/shot.png' }, null, 4));
    const before = readFileSync(join(dir, 'manifest.json'), 'utf8');

    const { result: code, out: log } = await inDir(parent, () => quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine()]))));
    expect(code, log).toBe(0);
    expect(probeRun).not.toHaveBeenCalled();
    expect(log).not.toMatch(/Made /);
    expect(readFileSync(join(dir, 'manifest.json'), 'utf8')).toBe(before);
    expect(existsSync(join(dir, 'icon.png')) || existsSync(join(dir, 'screenshot.png'))).toBe(false);
    expect(readFileSync(join(parent, 'demo-web', 'art', 'mine.png'), 'utf8')).toBe('mine');
    expect(readFileSync(join(parent, 'demo-web', 'art', 'shot.png'), 'utf8')).toBe('shot');
    expect(readFileSync(join(parent, 'demo-web', 'index.html'), 'utf8')).toContain('<link rel="icon" href="art/mine.png">');
  });

  it('still ejects, with the warning pack gives, when a screenshot cannot be made', async () => {
    probeRun.mockResolvedValue(1);
    const { parent, dir } = await scaffold();
    const { result: code, out: log } = await inDir(parent, () => quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine()]))));
    expect(code, log).toBe(0);
    expect(log).toMatch(/warning: entry 0 \(.*\): no screenshot, and one could not be made/);
    expect(existsSync(join(parent, 'demo-web', 'index.html'))).toBe(true);
    expect(existsSync(join(parent, 'demo-web', 'screenshot.png'))).toBe(false);
    expect(existsSync(join(parent, 'demo-web', 'icon.png'))).toBe(true);
  });

  it('refuses, writing nothing, when the manifest names an icon outside the Add On', async () => {
    const { parent, dir } = await scaffold();
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, icon: '../elsewhere.png' }, null, 4));
    const { result: code, out: log } = await inDir(parent, () => quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine()]))));
    expect(code).toBe(1);
    expect(log).toMatch(/Not ejected; manifest.json is wrong:[\s\S]*"icon" must be a path inside the Add On folder/);
    expect(existsSync(join(parent, 'demo-web'))).toBe(false);
  });

  it("links a page in a subfolder to its Add On's icon by a relative path", async () => {
    const { parent, dir } = await scaffold();
    mkdirSync(join(dir, 'public'));
    writeFileSync(join(dir, 'public', 'page.html'), '<!DOCTYPE html>\n<html>\n<head>\n  <title>Page</title>\n  <script src="../vendor/luna.global.js"></script>\n</head>\n<body></body>\n</html>\n');
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, html: 'public/page.html' }, null, 4));
    const { result: code, out: log } = await inDir(parent, () => quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine()]))));
    expect(code, log).toBe(0);
    const page = readFileSync(join(parent, 'demo-web', 'public', 'page.html'), 'utf8');
    expect(page).toContain('<link rel="icon" href="../icon.png">');
    expect(existsSync(join(parent, 'demo-web', 'public', '..', 'icon.png'))).toBe(true);
  });

  it('leaves a page that already names its icon alone', async () => {
    const { parent, dir } = await scaffold();
    const index = readFileSync(join(dir, 'index.html'), 'utf8').replace('<title>', '<link rel="shortcut icon" href="tab.png">\n  <title>');
    writeFileSync(join(dir, 'index.html'), index);
    writeFileSync(join(dir, 'tab.png'), 'tab');
    const { result: code, out: log } = await inDir(parent, () => quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine()]))));
    expect(code, log).toBe(0);
    const page = readFileSync(join(parent, 'demo-web', 'index.html'), 'utf8');
    expect(page).toContain('<link rel="shortcut icon" href="tab.png">');
    expect(page.match(/<link\b[^>]*\bicon\b/g)).toHaveLength(1);
  });

  it('tells a page that names its icon from one that does not', () => {
    for (const html of ['<link rel="icon" href="a.png">', "<LINK HREF='a.ico' REL='Shortcut Icon'>", '<link href=a.svg rel=icon type="image/svg+xml">']) expect(hasIconLink(html), html).toBe(true);
    for (const html of ['<head></head>', '<link rel="apple-touch-icon" href="a.png">', '<link rel="stylesheet" href="icon.css">', '<meta name="icon" content="x">']) expect(hasIconLink(html), html).toBe(false);
  });

  it('names the icon relative to the page, and puts the link first in <head>', () => {
    expect(iconLink('index.html', 'icon.png')).toBe('<link rel="icon" href="icon.png">');
    expect(iconLink('public/listening-booth.html', 'icon.png')).toBe('<link rel="icon" href="../icon.png">');
    expect(iconLink('a/b/page.html', 'a/art/my icon.png')).toBe('<link rel="icon" href="../art/my%20icon.png">');
    expect(withIconLink('<html><head>\n  <title>x</title></head></html>', 'index.html', 'icon.png')).toBe('<html><head>\n  <link rel="icon" href="icon.png">\n  <title>x</title></head></html>');
    const named = '<head><link rel="icon" href="mine.png"></head>';
    expect(withIconLink(named, 'index.html', 'icon.png')).toBe(named);
  });

  it("gives each page the icon of the first Add On opening it, when the eject carries it", () => {
    const entry = (id: string, html: string, icon?: string): ManifestEntry => ({ id, name: id, html, ...(icon ? { icon } : {}) }) as ManifestEntry;
    const icons = pageIcons(
      [entry('a', 'index.html', 'icon-a.png'), entry('b', 'index.html?mode=b', 'icon-b.png'), entry('c', './public/c.html#top', './icon-c.png'), entry('d', 'd.html', 'gone.png'), entry('e', 'e.html')],
      new Set(['index.html', 'icon-a.png', 'icon-b.png', 'icon-c.png', 'public/c.html', 'd.html', 'e.html']),
    );
    expect([...icons]).toEqual([['index.html', 'icon-a.png'], ['public/c.html', 'icon-c.png']]);
  });

  /** Give the scaffold at `dir` only a top-level `sdk_version`, which every entry falls back to (none for `undefined`). */
  function setSdkVersion(dir: string, version: string | undefined): void {
    const path = join(dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown> & { add_ons?: Record<string, unknown>[] };
    for (const e of [manifest, ...(manifest.add_ons ?? [])]) delete e['sdk_version'];
    if (version !== undefined) manifest['sdk_version'] = version;
    writeFileSync(path, JSON.stringify(manifest, null, 2));
  }

  it('warns, and still ejects, when the Add On was built against an older SDK', async () => {
    const { parent, dir } = await scaffold();
    setSdkVersion(dir, '3.1.1');
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    expect(log).toContain(`warning: the Add On was built against SDK 3.1.1, and the eject upgrades it to ${sdkVersion()}`);
    expect(log).toMatch(/Test the ejected folder in LUNA as well as on the web/);
    expect(existsSync(join(parent, 'site', 'index.html'))).toBe(true);
  });

  it('gives no SDK warning when the Add On was built against this SDK', async () => {
    const { parent, dir } = await scaffold();
    setSdkVersion(dir, sdkVersion());
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    expect(log).not.toMatch(/built against|sdk_version/);
  });

  it('warns that the SDK is unknown when the manifest names no sdk_version', async () => {
    const { parent, dir } = await scaffold();
    setSdkVersion(dir, undefined);
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    expect(log).toContain('warning: manifest.json names no "sdk_version", so the SDK the Add On was built against is unknown');
  });

  it('gives no SDK warning when no page loads a vendored SDK, since none is replaced', async () => {
    const { parent, dir } = await scaffold();
    setSdkVersion(dir, '3.1.1');
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    writeFileSync(join(dir, 'index.html'), html.replace('<script src="vendor/luna.global.js"></script>', ''));
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    expect(log).not.toMatch(/built against/);
  });

  it('compares sdk_version with the ejecting SDK: oldest entry counts, top level is the default', () => {
    const entry = (sdk_version?: string): ManifestEntry => ({ id: 'a', name: 'A', ...(sdk_version === undefined ? {} : { sdk_version }) }) as ManifestEntry;
    expect(sdkUpgradeWarning({}, [entry('3.1.2')], '3.1.2')).toBeUndefined();
    expect(sdkUpgradeWarning({}, [entry('3.2.0')], '3.1.2')).toBeUndefined();
    expect(sdkUpgradeWarning({}, [entry('3.1.1')], '3.1.2')).toMatch(/built against SDK 3\.1\.1, and the eject upgrades it to 3\.1\.2/);
    expect(sdkUpgradeWarning({}, [entry('3.1.10')], '3.1.9')).toBeUndefined();
    expect(sdkUpgradeWarning({}, [entry('3.1.3-beta.1')], '3.1.3')).toMatch(/built against SDK 3\.1\.3-beta\.1/);
    expect(sdkUpgradeWarning({}, [entry('3.1.2'), entry('3.0.0')], '3.1.2')).toMatch(/built against SDK 3\.0\.0/);
    expect(sdkUpgradeWarning({ sdk_version: '3.1.1' }, [entry()], '3.1.2')).toMatch(/built against SDK 3\.1\.1/);
    expect(sdkUpgradeWarning({ sdk_version: '3.1.1' }, [entry('3.1.2')], '3.1.2')).toBeUndefined();
    expect(sdkUpgradeWarning({}, [entry('3.1.2'), entry()], '3.1.2')).toMatch(/names no "sdk_version"/);
    // The SDK's early four-part versions, as older Add Ons declare them.
    expect(sdkUpgradeWarning({}, [entry('0.2.1.0')], '3.1.3')).toMatch(/built against SDK 0\.2\.1\.0, and the eject upgrades it to 3\.1\.3/);
    expect(sdkUpgradeWarning({}, [entry('__SDK_VERSION__')], '3.1.2')).toMatch(/"sdk_version": "__SDK_VERSION__", which is not a version/);
  });

  it('reads the build number an installed SDK carries (3.1.3.42), in the ejecting SDK and in sdk_version', () => {
    const entry = (sdk_version: string): ManifestEntry => ({ id: 'a', name: 'A', sdk_version }) as ManifestEntry;
    expect(sdkUpgradeWarning({}, [entry('3.1.3.42')], '3.1.3.42')).toBeUndefined();
    expect(sdkUpgradeWarning({}, [entry('3.1.3.43')], '3.1.3.42')).toBeUndefined();
    expect(sdkUpgradeWarning({}, [entry('3.1.3.42')], '3.1.3')).toBeUndefined();
    expect(sdkUpgradeWarning({}, [entry('3.1.1')], '3.1.3.0')).toMatch(/built against SDK 3\.1\.1, and the eject upgrades it to 3\.1\.3\.0/);
    expect(sdkUpgradeWarning({}, [entry('3.1.2.7')], '3.1.3.0')).toMatch(/built against SDK 3\.1\.2\.7/);
    // Updates of one version differ only in the build number.
    expect(sdkUpgradeWarning({}, [entry('3.1.3.5')], '3.1.3.7')).toMatch(/built against SDK 3\.1\.3\.5, and the eject upgrades it to 3\.1\.3\.7/);
    expect(sdkUpgradeWarning({}, [entry('3.1.3')], '3.1.3.7')).toMatch(/built against SDK 3\.1\.3,/);
    expect(sdkUpgradeWarning({}, [entry('3.1.3.0.1')], '3.1.3.0')).toMatch(/which is not a version/);
  });

  /** Give the scaffold at `dir` a top-level `requires_plugins`. */
  function requirePlugins(dir: string, requires: unknown[]): void {
    const path = join(dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    manifest['requires_plugins'] = requires;
    writeFileSync(path, JSON.stringify(manifest, null, 2));
  }

  const ATR = { name: 'Ampex ATR-102', plugin_id: 'uaudio_ampex_atr-102_tape' };

  it('refuses, writing nothing, when the engine lacks a plug-in the Add On requires', async () => {
    const { parent, dir } = await scaffold();
    requirePlugins(dir, [ATR]);
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code).toBe(1);
    expect(log).toMatch(/Not ejected; the wasm engine does not have plug-ins the Add On requires:\n {2}- Ampex ATR-102 \(uaudio_ampex_atr-102_tape\), required by /);
    expect(log).toContain('The wasm engine has: uaudio_luna_channel.');
    expect(log).toContain('--allow-missing-plugins');
    expect(existsSync(join(parent, 'site'))).toBe(false);
  });

  it('ejects with a warning instead when --allow-missing-plugins is given', async () => {
    const { parent, dir } = await scaffold();
    requirePlugins(dir, [ATR]);
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site'), '--allow-missing-plugins'])));
    expect(code, log).toBe(0);
    expect(log).toMatch(/warning: the wasm engine does not have Ampex ATR-102 \(uaudio_ampex_atr-102_tape\), required by .*; ejected anyway \(--allow-missing-plugins\)\./);
    expect(existsSync(join(parent, 'site', 'index.html'))).toBe(true);
  });

  it('only warns about a missing optional plug-in', async () => {
    const { parent, dir } = await scaffold();
    requirePlugins(dir, [{ ...ATR, optional: true }]);
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    expect(log).toMatch(/warning: the wasm engine does not have Ampex ATR-102 \(uaudio_ampex_atr-102_tape\), optional for .*; on the web it runs without it\./);
    // It was the only one declared, so the page loads nothing at all, and the eject says so.
    expect(log).toMatch(/warning: on the web, index\.html loads no plug-ins: the wasm engine has none of the ones its Add Ons declare \(uaudio_ampex_atr-102_tape\)/);
    expect(log).toContain('On the web, index.html loads no plug-ins');
  });

  it('says nothing when the engine has one of the ids a requirement lists, or the Add On requires none', async () => {
    for (const requires of [[{ name: 'LUNA Channel', plugin_id: ['com.uaud.au.lchn', 'uaudio_luna_channel'], min_version: '99.0' }], undefined]) {
      const { parent, dir } = await scaffold();
      if (requires) requirePlugins(dir, requires);
      const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
      expect(code, log).toBe(0);
      expect(log).not.toMatch(/plug-in/);
    }
  });

  it("names the required plug-ins the engine has in the page's luna-engine-plugins meta: an empty one for [], none when nothing is declared", async () => {
    const cases: [unknown[] | undefined, string | undefined, string][] = [
      [[{ name: 'LUNA Channel', plugin_id: ['com.uaud.au.lchn', 'uaudio_luna_channel'] }, { ...ATR, optional: true }], '<meta name="luna-engine-plugins" content="uaudio_luna_channel">', 'loads only uaudio_luna_channel'],
      [[], '<meta name="luna-engine-plugins" content="">', 'loads no plug-ins'],
      [undefined, undefined, 'loads the engine\'s default set'],
    ];
    for (const [requires, meta, loads] of cases) {
      const { parent, dir } = await scaffold();
      if (requires) requirePlugins(dir, requires);
      const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
      expect(code, log).toBe(0);
      expect(log).toContain(`On the web, index.html ${loads}`);
      const html = readFileSync(join(parent, 'site', 'index.html'), 'utf8');
      if (meta) expect(html).toContain(meta);
      else expect(html).not.toContain('luna-engine-plugins');
    }
  });

  it('says the check was skipped when the engine lists no plug-ins', async () => {
    const { parent, dir } = await scaffold();
    requirePlugins(dir, [ATR]);
    const engine = fakeEngine();
    rmSync(join(engine, 'plugins'), { recursive: true });
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', engine, '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    expect(log).toContain('warning: the wasm engine lists no plug-ins, so the Add On\'s "requires_plugins" was not checked against it.');
  });

  it('checks each Add On against its own requires_plugins, or the top-level one', () => {
    const a = { id: 'a', name: 'A' } as ManifestEntry;
    const b = { id: 'b', name: 'B', requires_plugins: [] } as unknown as ManifestEntry;
    const c = { id: 'c', name: 'C', requires_plugins: [{ plugin_id: 'uaudio_qi_eq' }, { plugin_id: 'com.x.vst3.y', optional: true }] } as unknown as ManifestEntry;
    const top = { requires_plugins: [ATR] };
    expect(pluginCheck(top, [a, b, c], ['uaudio_gate', 'uaudio_qi_eq'])).toEqual({
      missing: ['Ampex ATR-102 (uaudio_ampex_atr-102_tape), required by A'],
      optional: ['com.x.vst3.y, optional for C'],
      unchecked: false,
      declared: true,
    });
    // One requirement shared by several Add Ons is one line; required by any of them makes it required.
    const d = { id: 'd', name: 'D', requires_plugins: [{ ...ATR, optional: true }] } as unknown as ManifestEntry;
    expect(pluginCheck(top, [a, d, { ...a, id: 'e', name: 'E' }], ['uaudio_gate']).missing).toEqual(['Ampex ATR-102 (uaudio_ampex_atr-102_tape), required by A, D, E']);
    expect(pluginCheck(top, [a], undefined)).toEqual({ missing: [], optional: [], unchecked: true, declared: true });
    expect(pluginCheck({}, [a], undefined)).toEqual({ missing: [], optional: [], unchecked: false, declared: false });
  });

  it("prints the manifest's notes once, though it reads the manifest again after making images", async () => {
    const { parent, dir } = await scaffold();
    const path = join(dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown> & { add_ons?: Record<string, unknown>[] };
    for (const e of [manifest, ...(manifest.add_ons ?? [])]) delete e['categories'];
    writeFileSync(path, JSON.stringify(manifest, null, 2));
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    expect(log).toMatch(/Made icon\.png/);
    expect(log.match(/has no "categories"/g)).toHaveLength(1);
  });

  /** Set `web_session` on the scaffold at `dir`: on its entry, or at the top level of the `add_ons` shape when `top`. */
  function webSession(dir: string, value: unknown, top = false): void {
    const path = join(dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown> & { add_ons?: Record<string, unknown>[] };
    if (top || !manifest.add_ons) manifest['web_session'] = value;
    else manifest.add_ons[0]!['web_session'] = value;
    writeFileSync(path, JSON.stringify(manifest, null, 2));
  }

  it('asks for a web session in each page whose Add On says "web_session": "new"', async () => {
    const { parent, dir } = await scaffold();
    webSession(dir, 'new');
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    const { entries } = readManifest(dir);
    const page = readFileSync(join(parent, 'site', 'index.html'), 'utf8');
    expect(page).toContain(webSessionMeta(entries[0]!));
    expect(page).toContain(`data-package-uid="${webSessionPackageUid(entries[0]!.id)}"`);
    // In the head ahead of any script, so the SDK reads it when the page connects.
    expect(page.indexOf('luna-web-session')).toBeLessThan(page.indexOf('<script'));
  });

  it('passes "web_session": "fresh" on to the page', async () => {
    const { parent, dir } = await scaffold();
    webSession(dir, 'fresh');
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    const { entries } = readManifest(dir);
    expect(readFileSync(join(parent, 'site', 'index.html'), 'utf8')).toContain(webSessionMeta(entries[0]!, 'fresh'));
    expect(webSessionMeta(entries[0]!, 'fresh')).toContain('content="fresh"');
  });

  it('asks for no web session without "web_session"', async () => {
    const { parent, dir } = await scaffold();
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    expect(readFileSync(join(parent, 'site', 'index.html'), 'utf8')).not.toContain('luna-web-session');
  });

  it("names one store, the first Add On's, in every page of a manifest with several", async () => {
    const { parent, dir } = await scaffold();
    const path = join(dir, 'manifest.json');
    const entry = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    writeFileSync(join(dir, 'score.html'), readFileSync(join(dir, 'index.html')));
    writeFileSync(path, JSON.stringify({ add_ons: [{ ...entry, id: 'com.example.Editor' }, { ...entry, id: 'com.example.score', html: 'score.html', icon: undefined, screenshot: undefined }] }, null, 2));
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    const meta = engineStoreMeta(engineStoreId('com.example.Editor'));
    expect(meta).toBe('<meta name="luna-engine-store" content="com.example.editor">');
    for (const page of ['index.html', 'score.html']) expect(readFileSync(join(parent, 'site', page), 'utf8'), page).toContain(meta);
  });

  it('names no store, so the engine keeps the shared one, with "web_store": "shared"', async () => {
    const { parent, dir } = await scaffold();
    const path = join(dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    writeFileSync(path, JSON.stringify({ ...manifest, web_store: 'shared' }, null, 2));
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    expect(readFileSync(join(parent, 'site', 'index.html'), 'utf8')).toContain('<meta name="luna-engine-store" content="">');
  });

  it('reads "web_store" at the top level of a manifest of several Add Ons, for all of their pages', async () => {
    const { parent, dir } = await scaffold();
    const path = join(dir, 'manifest.json');
    const entry = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    writeFileSync(join(dir, 'score.html'), readFileSync(join(dir, 'index.html')));
    const two = [{ ...entry, id: 'com.example.editor' }, { ...entry, id: 'com.example.score', html: 'score.html', icon: undefined, screenshot: undefined }];
    writeFileSync(path, JSON.stringify({ web_store: 'shared', add_ons: two }, null, 2));
    const { result: code, out: log } = await quietly(() => ejectWasm(parseArgs([dir, '--engine', fakeEngine(), '--out', join(parent, 'site')])));
    expect(code, log).toBe(0);
    for (const page of ['index.html', 'score.html']) expect(readFileSync(join(parent, 'site', page), 'utf8'), page).toContain('<meta name="luna-engine-store" content="">');
    // Not on one Add On of several: they share their pages, so they share a store.
    writeFileSync(path, JSON.stringify({ add_ons: [{ ...two[0], web_store: 'shared' }, two[1]] }, null, 2));
    expect(() => readManifest(dir)).toThrow(/entry 0 \(com\.example\.editor\): "web_store" goes at the top level of manifest\.json/);
  });

  it('refuses a "web_store" other than "own" or "shared"', async () => {
    const { dir } = await scaffold();
    const path = join(dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    writeFileSync(path, JSON.stringify({ ...manifest, web_store: 'mine' }, null, 2));
    expect(() => readManifest(dir)).toThrow(/top level: "web_store" can only be "own", "shared", not "mine"/);
    writeFileSync(path, JSON.stringify({ ...manifest, web_store: 'own' }, null, 2));
    expect(() => readManifest(dir)).not.toThrow();
  });

  it('refuses a "web_session" other than "new" or "fresh"', async () => {
    const { dir } = await scaffold();
    webSession(dir, 'demo.luna');
    expect(() => readManifest(dir)).toThrow(/"web_session" can only be "new", "fresh", not "demo\.luna"/);
  });

  it('gives each Add On a fixed package uid and its own name, entry first, then the top level', () => {
    expect(webSessionPackageUid('com.example.a')).toMatch(/^[0-9a-f]{32}$/);
    expect(webSessionPackageUid('com.example.a')).toBe(webSessionPackageUid('COM.Example.A'));
    expect(webSessionPackageUid('com.example.a')).not.toBe(webSessionPackageUid('com.example.b'));
    expect(webSessionMeta({ id: 'a', name: 'Rock & "Roll"' })).toContain('data-name="Rock &amp; &quot;Roll&quot;"');
    const a = { id: 'a', name: 'A', html: 'a.html' } as ManifestEntry;
    const b = { id: 'b', name: 'B', html: './b.html', web_session: 'new' } as ManifestEntry;
    expect([...pageWebSessions({ add_ons: [a, b] }, [a, b]).keys()]).toEqual(['b.html']);
    expect([...pageWebSessions({ add_ons: [a, b], web_session: 'new' }, [a, b]).keys()]).toEqual(['a.html', 'b.html']);
    // A single-entry manifest is its own entry; its web_session is read from the entry.
    expect(pageWebSessions({}, [a]).size).toBe(0);
  });
});
