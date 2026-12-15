/**
 * The listing icon `ua-builder pack` makes for an Add On that has none: a 512 x 512 PNG in UA
 * Universe's style (one flat object, in its accent colours, on a dark tile), drawn with no
 * dependencies and no browser, so it can always be made. The object shows what the Add On is
 * about: its name, description and categories are matched against {@link CONCEPTS}. Its id
 * varies the details (fader positions, waveform, colours), so no two icons are the same.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { ManifestEntry } from './util';
import { crc32 } from './zip';

/** The size of a made icon, and the smallest an Add On's own icon should be. */
export const ICON_SIZE = 512;
const MIN_ICON = 256;

/**
 * What an icon can show, each with the words that point to it and the categories it suits.
 * A word in the name counts three times (an earlier word a little more, to settle ties), one in
 * the description once, a category twice; the highest score wins, and `sliders` when nothing
 * matches.
 */
export const CONCEPTS = {
  faders: { words: 'mixer mix fader gain level volume bus aux send mastering loudness meter metering gainstaging', categories: ['Mixing & Mastering'] },
  knobs: { words: 'knob control controller eq equalizer compressor plugin insert preset parameter tone hardware surface automation uf8', categories: ['Control'] },
  waveform: { words: 'audio wave waveform clip edit editor trim fade crossfade comp comping vocal take warp slice chop glitch phase', categories: ['Editing'] },
  keys: { words: 'midi piano key keyboard chord scale arpeggio arpeggiator melody synth instrument transpose strum strummer drum', categories: ['MIDI', 'Create'] },
  markers: { words: 'marker flag arrange arranger arrangement section locator structure cue song', categories: [] },
  record: { words: 'record recording mic microphone input arm punch overdub', categories: ['Recording'] },
  play: { words: 'transport play playback video film monitor listen listening solo preview', categories: [] },
  tempo: { words: 'tempo bpm click metronome beat bar grid quantize time timing varispeed swing groove', categories: [] },
  search: { words: 'search find browse browser sample library discover finder', categories: [] },
  files: { words: 'import export file folder bounce render download upload convert share backup', categories: ['Import & Export'] },
  tracks: { words: 'session track list rename version snapshot note organize colour color show hide view', categories: ['Session Management', 'Workflow'] },
  ai: { words: 'ai assistant chat generate generative intelligence model gpt smart magic', categories: ['AI Tools'] },
  learn: { words: 'learn learning tutorial lesson teach education guide help tip newb beginner', categories: ['Education'] },
  sliders: { words: 'utility setting tool toolbox reset global setup', categories: ['Utility'] },
} as const;
export type IconConcept = keyof typeof CONCEPTS;

type AddOnText = { id: string; name: string; description?: string | string[] | undefined; categories?: string[] | undefined };

/** The concept an Add On's icon shows (see {@link CONCEPTS}). */
export function iconConcept(e: AddOnText): IconConcept {
  const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => w.replace(/(?<=..)(es|s)$/, ''));
  const name = words(e.name);
  const description = words([e.description ?? ''].flat().join(' '));
  let best: IconConcept = 'sliders';
  let bestScore = 0;
  for (const [concept, { words: list, categories }] of Object.entries(CONCEPTS) as [IconConcept, (typeof CONCEPTS)[IconConcept]][]) {
    const keys = new Set(list.split(' ').map((w) => w.replace(/(?<=..)(es|s)$/, '')));
    const score = name.reduce((sum, w, i) => sum + (keys.has(w) ? 3 - i / 100 : 0), 0) + description.filter((w) => keys.has(w)).length + ((categories as readonly string[]).some((c) => e.categories?.includes(c)) ? 2 : 0);
    if (score > bestScore) [best, bestScore] = [concept, score];
  }
  return best;
}

type RGB = [number, number, number];
/** A shape's signed distance in pixels: below 0 inside, above 0 outside. */
type Shape = (x: number, y: number) => number;

const box = (cx: number, cy: number, w: number, h: number, r = 0): Shape => (x, y) => {
  const qx = Math.abs(x - cx) - w / 2 + r;
  const qy = Math.abs(y - cy) - h / 2 + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const circle = (cx: number, cy: number, r: number): Shape => (x, y) => Math.hypot(x - cx, y - cy) - r;
const ring = (cx: number, cy: number, r: number, w: number): Shape => (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - w / 2;
const line = (ax: number, ay: number, bx: number, by: number, w: number): Shape => (x, y) => {
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy) - w / 2;
};
/** A ring of radius `r` from angle `from` clockwise through `sweep` (radians, 0 pointing right), with round ends. */
const arc = (cx: number, cy: number, r: number, w: number, from: number, sweep: number): Shape => (x, y) => {
  const t = (((Math.atan2(y - cy, x - cx) - from) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  if (t <= sweep) return Math.abs(Math.hypot(x - cx, y - cy) - r) - w / 2;
  const end = (a: number): number => Math.hypot(x - cx - r * Math.cos(a), y - cy - r * Math.sin(a));
  return Math.min(end(from), end(from + sweep)) - w / 2;
};
/** Any polygon, convex or not. */
const polygon = (points: number[][]): Shape => (x, y) => {
  let d = Infinity;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i] as [number, number];
    const [bx, by] = points[j] as [number, number];
    const [ex, ey, wx, wy] = [bx - ax, by - ay, x - ax, y - ay];
    const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey)));
    d = Math.min(d, Math.hypot(wx - ex * t, wy - ey * t));
    if (ay > y !== by > y && x < ax + ((y - ay) * ex) / ey) inside = !inside;
  }
  return inside ? -d : d;
};
const star = (cx: number, cy: number, r: number): Shape =>
  polygon(Array.from({ length: 8 }, (_, i) => [cx + Math.sin((i * Math.PI) / 4) * (i % 2 ? r * 0.3 : r), cy - Math.cos((i * Math.PI) / 4) * (i % 2 ? r * 0.3 : r)]));

// Universe's listing colours.
const INK: RGB = [0.93, 0.93, 0.94];
const STEEL: RGB = [0.45, 0.45, 0.48];
const PANEL: RGB = [0.2, 0.2, 0.22];
const HOLE: RGB = [0.09, 0.09, 0.1];
const RED: RGB = [0.92, 0.27, 0.22];
const ACCENTS: RGB[] = [[0.64, 0.38, 0.82], [0.93, 0.7, 0.23], [0.31, 0.66, 0.87], [0.36, 0.72, 0.45]];

/** The shapes, back to front, that draw `concept`; `n` gives each Add On its own numbers in 0..1, `a` its accent order. */
function picture(concept: IconConcept, n: () => number, a: RGB[]): [Shape, RGB][] {
  const out: [Shape, RGB][] = [];
  const add = (shape: Shape, colour: RGB): void => void out.push([shape, colour]);
  switch (concept) {
    case 'faders':
      add(box(256, 256, 340, 330, 30), PANEL);
      for (const [i, x] of [168, 256, 344].entries()) {
        const y = 160 + n() * 190;
        add(line(x, 130, x, 382, 14), HOLE);
        add(line(x, y, x, 382, 14), a[i]!);
        add(box(x, y, 78, 38, 9), INK);
      }
      break;
    case 'knobs':
      for (const [i, x] of [150, 256, 362].entries()) {
        const value = 0.15 + n() * 0.8;
        const at = 0.75 * Math.PI + value * 1.5 * Math.PI;
        add(arc(x, 210, 62, 10, 0.75 * Math.PI, 1.5 * Math.PI), PANEL);
        add(arc(x, 210, 62, 10, 0.75 * Math.PI, value * 1.5 * Math.PI), a[i]!);
        add(circle(x, 210, 44), PANEL);
        add(line(x, 210, x + Math.cos(at) * 32, 210 + Math.sin(at) * 32, 9), INK);
      }
      add(box(256, 350, 340, 64, 14), PANEL);
      add(circle(124, 350, 13), a[0]!);
      add(line(162, 350, 300, 350, 10), STEEL);
      add(line(330, 350, 386, 350, 10), HOLE);
      break;
    case 'waveform': {
      const phase = n() * 6;
      for (let i = 0; i < 19; i++) {
        const x = 112 + i * 16;
        const h = 30 + 150 * Math.abs(Math.sin(i * 0.55 + phase) * Math.sin(i * 0.17 + 0.3)) + 30 * n();
        add(line(x, 256 - h / 2, x, 256 + h / 2, 9), a[Math.min(2, Math.floor(i / 6.4))]!);
      }
      const playhead = 180 + n() * 150;
      add(line(playhead, 132, playhead, 380, 5), INK);
      add(polygon([[playhead - 16, 118], [playhead + 16, 118], [playhead, 140]]), INK);
      break;
    }
    case 'keys': {
      const lit = Math.floor(n() * 7);
      const litBlack = [0, 1, 3, 4, 5][Math.floor(n() * 5)];
      for (let i = 0; i < 7; i++) add(box(118 + i * 46, 270, 42, 210, 7), i === lit ? a[1]! : INK);
      for (const i of [0, 1, 3, 4, 5]) add(box(141 + i * 46, 220, 28, 120, 5), i === litBlack ? a[0]! : HOLE);
      break;
    }
    case 'markers':
      add(line(96, 372, 416, 372, 8), STEEL);
      for (const [i, x] of [150, 260, 360].entries()) {
        const top = 140 + n() * 80;
        add(line(x, top, x, 372, 9), INK);
        add(polygon([[x, top - 4], [x + 76, top - 4], [x + 60, top + 26], [x + 76, top + 56], [x, top + 56]]), a[i]!);
      }
      break;
    case 'record':
      add(arc(256, 222, 84, 14, 0, Math.PI), STEEL);
      add(line(256, 306, 256, 360, 14), STEEL);
      add(line(200, 366, 312, 366, 16), STEEL);
      add(line(256, 156, 256, 226, 104), [0.78, 0.78, 0.8]);
      for (let y = 150; y <= 232; y += 18) add(line(218, y, 294, y, 5), STEEL);
      add(circle(376, 134, 26), RED);
      break;
    case 'play':
      add(box(256, 236, 330, 220, 24), PANEL);
      add(polygon([[226, 180], [226, 292], [318, 236]]), a[1]!);
      add(line(112, 392, 400, 392, 10), HOLE);
      add(line(112, 392, 140 + n() * 220, 392, 10), a[2]!);
      break;
    case 'tempo': {
      const swing = (n() - 0.5) * 0.9;
      add(polygon([[166, 396], [346, 396], [300, 116], [212, 116]]), a[0]!.map((c) => c * 0.75) as RGB);
      add(polygon([[200, 340], [312, 340], [290, 150], [222, 150]]), HOLE);
      for (let y = 170; y < 330; y += 24) add(line(244, y, 268, y, 4), STEEL);
      add(box(256, 396, 220, 30, 9), STEEL);
      add(line(256, 352, 256 + Math.sin(swing) * 210, 352 - Math.cos(swing) * 210, 12), INK);
      add(box(256 + Math.sin(swing) * 130, 352 - Math.cos(swing) * 130, 48, 34, 8), a[1]!);
      add(circle(256, 352, 16), INK);
      break;
    }
    case 'search':
      for (let i = 0; i < 5; i++) {
        const h = 30 + n() * 90;
        add(line(186 + i * 26, 226 - h / 2, 186 + i * 26, 226 + h / 2, 12), a[i % 3]!);
      }
      add(ring(238, 226, 104, 24), INK);
      add(line(316, 304, 392, 380, 34), INK);
      break;
    case 'files':
      add(box(186, 156, 120, 60, 14), a[2]!.map((c) => c * 0.7) as RGB);
      add(box(256, 268, 330, 230, 22), a[2]!);
      add(line(256, 330, 256, 222, 20), INK);
      add(line(256, 210, 210, 256, 20), INK);
      add(line(256, 210, 302, 256, 20), INK);
      break;
    case 'tracks': {
      const active = Math.floor(n() * 3);
      for (const [i, y] of [166, 256, 346].entries()) {
        const on = i === active;
        add(box(256, y, 340, 70, 14), PANEL);
        if (on) add(box(92, y, 10, 70, 4), a[1]!);
        add(circle(136, y, 16), a[i]!);
        add(line(178, y, 250 + n() * 90, y, 12), on ? INK : STEEL);
      }
      break;
    }
    case 'ai':
      add(star(222, 280, 132), a[0]!);
      add(star(360, 152, 58), a[1]!);
      add(star(370, 370, 34), a[2]!);
      break;
    case 'learn':
      for (let i = 0; i < 7; i++) {
        const t = Math.PI + (i * Math.PI) / 6;
        add(line(256 + Math.cos(t) * 132, 216 + Math.sin(t) * 132, 256 + Math.cos(t) * 162, 216 + Math.sin(t) * 162, 12), [0.74, 0.56, 0.18]);
      }
      add(circle(256, 216, 96), [0.93, 0.7, 0.23]);
      add(box(256, 318, 92, 46, 10), STEEL);
      add(line(226, 360, 286, 360, 14), STEEL);
      add(line(238, 386, 274, 386, 14), STEEL);
      break;
    case 'sliders':
      for (const [i, y] of [168, 256, 344].entries()) {
        const x = 150 + n() * 212;
        add(line(120, y, 392, y, 12), PANEL);
        add(line(120, y, x, y, 12), a[i]!);
        add(circle(x, y, 30), INK);
        add(circle(x, y, 11), HOLE);
      }
      break;
  }
  return out;
}

function hash(text: string): number {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
  return h >>> 0;
}

/** How much larger than drawn in {@link picture} the object is, about the centre. */
const SCALE = 1.15;

/** An RGB image as a PNG file. */
function png(size: number, rgb: Buffer): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rows = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) rgb.copy(rows, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** The width and height of a PNG, or undefined when `data` is not one. */
export function pngSize(data: Buffer): { width: number; height: number } | undefined {
  if (data.length < 24 || data.readUInt32BE(0) !== 0x89504e47 || data.toString('ascii', 12, 16) !== 'IHDR') return undefined;
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

/**
 * The icon PNG for an Add On: its {@link iconConcept} drawn on a dark tile, square to the edges
 * (Universe rounds the corners itself), with numbers and colours from its id.
 */
export function addOnIcon(e: AddOnText): Buffer {
  let seed = hash(e.id);
  const n = (): number => {
    seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) >>> 0;
    seed = (seed ^ (seed >>> 12)) >>> 0;
    return (seed % 10007) / 10007;
  };
  const shift = hash(e.id) % ACCENTS.length;
  const accents = [...ACCENTS.slice(shift), ...ACCENTS.slice(0, shift)];
  const shapes = picture(iconConcept(e), n, accents);
  const out = Buffer.alloc(ICON_SIZE * ICON_SIZE * 3);
  const at = (shape: Shape, x: number, y: number): number => shape((x - 256) / SCALE + 256, (y - 256) / SCALE + 256) * SCALE;
  // Draw in 16 px blocks, each with only the shapes that reach it: a shape further from a
  // block's centre than half its diagonal (plus the 1 px edge) cannot cover any of its pixels.
  for (let by = 0; by < ICON_SIZE; by += 16) {
    for (let bx = 0; bx < ICON_SIZE; bx += 16) {
      const near = shapes.filter(([shape]) => at(shape, bx + 8, by + 8) < 12.5);
      for (let y = by; y < by + 16; y++) {
        for (let x = bx; x < bx + 16; x++) {
          // Ground: charcoal, lighter at the top, with a soft light behind the object.
          const t = y / ICON_SIZE;
          const light = 0.05 * Math.exp(-((x - 256) ** 2 + (y - 200) ** 2) / 40000);
          const colour = [0.19 - 0.11 * t + light, 0.19 - 0.11 * t + light, 0.2 - 0.11 * t + light];
          for (const [shape, fill] of near) {
            const cover = Math.max(0, Math.min(1, 0.5 - at(shape, x + 0.5, y + 0.5)));
            if (cover > 0) for (let k = 0; k < 3; k++) colour[k] = colour[k]! + (fill[k]! - colour[k]!) * cover;
          }
          for (let k = 0; k < 3; k++) out[(y * ICON_SIZE + x) * 3 + k] = Math.round(Math.max(0, Math.min(1, colour[k]!)) * 255);
        }
      }
    }
  }
  return png(ICON_SIZE, out);
}

/**
 * Every Add On gets an `icon`, so its listing never shows a blank card. When the manifest names
 * none, one is made that shows what the Add On does (see {@link addOnIcon}), written as `icon.png` (`icon-<id>.png` in the
 * `add_ons` shape; a file already there is used as it is) and added to `manifest.json`. A named
 * icon that is missing is made at that path when it ends in `.png`. Returns the paths it made,
 * whether it changed the folder, a manifest error for an `icon` that is not a path inside the
 * folder, and a warning for an icon of the Add On's own that is not a square PNG of at least
 * 256 px, which listings may not show.
 */
export function ensureIcons(dir: string, addOns: ManifestEntry[]): { made: string[]; changed: boolean; errors: string[]; warnings: string[] } {
  const path = join(dir, 'manifest.json');
  const raw = JSON.parse(readFileSync(path, 'utf8')) as ManifestEntry & { add_ons?: ManifestEntry[]; categories?: string[]; description?: string | string[] };
  const rawEntries = Array.isArray(raw.add_ons) ? raw.add_ons : [raw];
  const made: string[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  let named = false;
  for (const [i, e] of addOns.entries()) {
    const where = `entry ${i} (${e.id})`;
    if (e['icon'] !== undefined && e['icon'] !== '' && typeof e['icon'] !== 'string') {
      errors.push(`${where}: "icon" must be a path to a PNG`);
      continue;
    }
    const rel = (e['icon'] as string | undefined) || (Array.isArray(raw.add_ons) ? `icon-${e.id}.png` : 'icon.png');
    if (isAbsolute(rel) || !resolve(dir, rel).startsWith(resolve(dir) + sep)) {
      errors.push(`${where}: "icon" must be a path inside the Add On folder, not ${JSON.stringify(rel)}`);
      continue;
    }
    if (existsSync(join(dir, rel))) {
      const size = pngSize(readFileSync(join(dir, rel)));
      if (!size || size.width !== size.height || size.width < MIN_ICON) {
        warnings.push(`${where}: the icon ${rel} is ${size ? `${size.width} x ${size.height}` : 'not a PNG'}; listings need a square PNG of at least ${MIN_ICON} px (${ICON_SIZE} x ${ICON_SIZE} is best). Delete it and remove "icon" from manifest.json to have one made`);
      }
    } else if (/\.png$/i.test(rel)) {
      writeFileSync(join(dir, rel), addOnIcon({ id: e.id, name: e.name, description: e.description ?? raw.description, categories: e.categories ?? raw.categories }));
      made.push(rel);
    } else {
      warnings.push(`${where}: the icon ${rel} does not exist; add it, or remove "icon" from manifest.json to have one made`);
    }
    if (!e['icon']) {
      rawEntries[i]!['icon'] = rel;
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
