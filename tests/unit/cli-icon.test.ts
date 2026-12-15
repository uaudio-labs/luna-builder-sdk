/** `ua-builder pack` gives every Add On an icon: its own when it has one, a made one when not. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ICON_SIZE, addOnIcon, iconConcept, pngSize } from '../../cli/icon';
import { pack } from '../../cli/pack';
import { bundlePath, parseArgs } from '../../cli/util';
import { quietly, removeTemps, scaffold } from '../helpers/cli';

// pack also makes a missing screenshot with `ua-builder probe`; stand in for it, so no Chrome is needed.
vi.mock('../../cli/probe', () => ({
  probe: async (args: { flags: Record<string, unknown> }) => (writeFileSync(String(args.flags['screenshot']), 'png'), 0),
}));

beforeAll(() => {
  if (!bundlePath()) throw new Error('run "npm run build" first: the scaffold vendors dist/luna.global.js');
});

afterEach(removeTemps);

async function packed(argv: string[] = []): Promise<{ parent: string; dir: string; code: number; log: string; manifest: Record<string, unknown> }> {
  const { parent, dir } = await scaffold('--categories', 'MIDI', ...argv);
  return { parent, dir, ...(await repack(parent, dir)) };
}

async function repack(parent: string, dir: string): Promise<{ code: number; log: string; manifest: Record<string, unknown> }> {
  const { result: code, out: log } = await quietly(() => pack(parseArgs([dir, '--out', join(parent, 'demo.lunaaddon')])));
  return { code, log, manifest: JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) };
}

describe('Add On icons', () => {
  it('draws a square 512 px PNG, opaque to the edges, its own for each Add On', () => {
    const a = addOnIcon({ id: 'com.x.frosty-faders', name: 'Frosty Faders', categories: ['Mixing & Mastering'] });
    expect(pngSize(a)).toEqual({ width: ICON_SIZE, height: ICON_SIZE });
    expect(a[25], 'RGB, no alpha: Universe rounds the corners itself').toBe(2);
    expect(addOnIcon({ id: 'com.x.frosty-faders', name: 'Frosty Faders', categories: ['Mixing & Mastering'] })).toEqual(a);
    expect(addOnIcon({ id: 'com.y.big-faders', name: 'Big Faders', categories: ['Mixing & Mastering'] }), 'same concept, other details').not.toEqual(a);
  });

  it('pictures what the Add On does, from its name, then its description, then its category', () => {
    const concept = (name: string, description?: string, ...categories: string[]) => iconConcept({ id: 'x', name, description, categories });
    expect(concept('Frosty Faders')).toBe('faders');
    expect(concept('MIDI List Editor')).toBe('keys');
    expect(concept('Floating Markers')).toBe('markers');
    expect(concept('Recording Level', undefined, 'Recording'), 'a tie goes to the category').toBe('record');
    expect(concept('Glow Job', 'Exports every stem to a folder')).toBe('files');
    expect(concept('Studiolo', undefined, 'AI Tools')).toBe('ai');
    expect(concept('Zorp')).toBe('sliders');
    for (const name of ['Frosty Faders', 'Zorp', 'Sample Browser', 'LUNA Newb', 'Varispeed', 'Track Notes', 'Video Window', 'UF8 Control', 'Assistant']) {
      expect(pngSize(addOnIcon({ id: name, name }))?.width, name).toBe(ICON_SIZE);
    }
  });

  it('makes icon.png when the manifest names none, names it there and packs it', async () => {
    const { parent, dir, code, log, manifest } = await packed();
    expect(code, log).toBe(0);
    expect(manifest['icon']).toBe('icon.png');
    expect(pngSize(readFileSync(join(dir, 'icon.png')))).toEqual({ width: ICON_SIZE, height: ICON_SIZE });
    expect(readFileSync(join(parent, 'demo.lunaaddon')).includes('demo/icon.png')).toBe(true);
    expect(log).toContain('Made icon.png from what the Add On does, named in manifest.json as "icon"');

    const made = readFileSync(join(dir, 'icon.png'));
    expect((await repack(parent, dir)).log).not.toContain('Made icon.png');
    expect(readFileSync(join(dir, 'icon.png')), 'kept on the next pack').toEqual(made);
  });

  it('names an icon.png already in the folder without replacing it', async () => {
    const { parent, dir } = await scaffold();
    const own = addOnIcon({ id: 'own', name: 'Own Faders' });
    writeFileSync(join(dir, 'icon.png'), own);
    const { code, log, manifest } = await repack(parent, dir);
    expect(code, log).toBe(0);
    expect(manifest['icon']).toBe('icon.png');
    expect(readFileSync(join(dir, 'icon.png'))).toEqual(own);
    expect(log).not.toContain('warning: entry 0');
  });

  it('warns about an icon of its own that is not a square PNG of at least 256 px, and keeps it', async () => {
    const { parent, dir } = await scaffold();
    const manifest = join(dir, 'manifest.json');
    writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('"html"', '"icon": "art/logo.svg",\n    "html"'));
    mkdirSync(join(dir, 'art'));
    writeFileSync(join(dir, 'art', 'logo.svg'), '<svg/>');
    let out = await repack(parent, dir);
    expect(out.code, out.log).toBe(0);
    expect(out.log).toContain('the icon art/logo.svg is not a PNG; listings need a square PNG of at least 256 px');
    expect(out.manifest['icon']).toBe('art/logo.svg');

    const small = Buffer.from(addOnIcon({ id: 'x', name: 'X' }));
    small.writeUInt32BE(128, 16);
    small.writeUInt32BE(128, 20);
    writeFileSync(join(dir, 'icon.png'), small);
    writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('art/logo.svg', 'icon.png'));
    out = await repack(parent, dir);
    expect(out.log).toContain('the icon icon.png is 128 x 128');
  });

  it('makes a named PNG icon that is missing at its path', async () => {
    const { parent, dir } = await scaffold();
    const manifest = join(dir, 'manifest.json');
    writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('"html"', '"icon": "listing.png",\n    "html"'));
    const { code, log } = await repack(parent, dir);
    expect(code, log).toBe(0);
    expect(pngSize(readFileSync(join(dir, 'listing.png')))?.width).toBe(ICON_SIZE);
  });

  it('names an icon per Add On in the add_ons shape', async () => {
    const { parent, dir } = await scaffold();
    const manifest = join(dir, 'manifest.json');
    const entry = JSON.parse(readFileSync(manifest, 'utf8'));
    writeFileSync(manifest, JSON.stringify({ add_ons: [entry, { ...entry, id: `${entry.id}.two`, title: 'Second One' }] }, null, 2));
    const { code, log } = await repack(parent, dir);
    expect(code, log).toBe(0);
    const written = JSON.parse(readFileSync(manifest, 'utf8'));
    expect(written.add_ons.map((e: { icon: string }) => e.icon)).toEqual([`icon-${entry.id}.png`, `icon-${entry.id}.two.png`]);
    for (const e of written.add_ons) expect(existsSync(join(dir, e.icon))).toBe(true);
  });

  it('refuses an icon path outside the Add On folder', async () => {
    const { parent, dir } = await scaffold();
    const manifest = join(dir, 'manifest.json');
    writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('"html"', '"icon": "../outside.png",\n    "html"'));
    const { code, log } = await repack(parent, dir);
    expect(code).toBe(1);
    expect(log).toContain('"icon" must be a path inside the Add On folder');
    expect(existsSync(join(parent, 'outside.png'))).toBe(false);
    expect(existsSync(join(parent, 'demo.lunaaddon'))).toBe(false);
  });
});
