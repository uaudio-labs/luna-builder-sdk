/**
 * `luna.gui.serveMediaFile()` on the wasm engine. There is no `/gui` there (fact 103), and no
 * LUNA to serve a file: the files live in the engine's own file system, in the tab. So the SDK
 * reads the file out of the engine (its Emscripten `FS`) and hands the page a `blob:` URL,
 * with the same checks and error codes as LUNA's `serve_media_file` (fact 114, fact 266).
 */
import { UAError } from '../wire/errors';

/**
 * The part of the engine's Emscripten `FS` this uses (fact 266).
 *
 * @hidden
 */
export interface WasmFS {
  stat(path: string): { mode: number; size: number };
  isDir(mode: number): boolean;
  isFile(mode: number): boolean;
  readFile(path: string, opts?: { encoding?: 'binary' }): Uint8Array;
}

/** Extensions LUNA serves outside a blessed folder (fact 114), lower case, and their MIME types. */
const MEDIA_TYPES: Readonly<Record<string, string>> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  mid: 'audio/midi',
  midi: 'audio/midi',
};

const ascii = (bytes: Uint8Array, at: number, text: string): boolean =>
  [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));

/**
 * True when the first bytes carry the signature of the format `ext` names, as LUNA checks it
 * (fact 114): an ISO/QuickTime atom at offset 4, EBML, `OggS`, `RIFF`/`RF64` + `WAVE`, `FORM` +
 * `AIFF`/`AIFC`, `ID3` or an MPEG frame sync, `fLaC`, `MThd`.
 *
 * @hidden
 */
export function hasMediaSignature(ext: string, head: Uint8Array): boolean {
  switch (ext) {
    case 'mp4':
    case 'm4v':
    case 'mov':
    case 'm4a':
      return ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].some((t) => ascii(head, 4, t));
    case 'webm':
      return head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
    case 'ogv':
    case 'ogg':
    case 'oga':
    case 'opus':
      return ascii(head, 0, 'OggS');
    case 'wav':
      return (ascii(head, 0, 'RIFF') || ascii(head, 0, 'RF64')) && ascii(head, 8, 'WAVE');
    case 'aif':
    case 'aiff':
      return ascii(head, 0, 'FORM') && (ascii(head, 8, 'AIFF') || ascii(head, 8, 'AIFC'));
    case 'mp3':
      return ascii(head, 0, 'ID3') || (head[0] === 0xff && ((head[1] ?? 0) & 0xe0) === 0xe0);
    case 'flac':
      return ascii(head, 0, 'fLaC');
    case 'mid':
    case 'midi':
      return ascii(head, 0, 'MThd');
    default:
      return false;
  }
}

/** The `blob:` URL handed out for each path, so serving a path again releases the old copy. */
const served = new Map<string, string>();

/**
 * Serve `path` from the wasm engine's file system as a `blob:` URL, checked as LUNA's
 * `serve_media_file` checks it (fact 114). The wasm engine has no blessed folders, so only
 * audio, video and MIDI files are served. The whole file is copied into the page (no byte
 * ranges), and the URL works in this tab only. Serving the same path again gives a new URL
 * with the file's current contents and releases the previous one.
 *
 * @hidden
 */
export function serveWasmMediaFile(fs: WasmFS | undefined, addOnId: unknown, path: unknown): string {
  const fail = (code: string, why: string) => new UAError(code, `serve_media_file: ${why}`, { cmd: 'post', path: '/gui/serve_media_file' });
  if (addOnId === undefined || addOnId === null || path === undefined || path === null) throw fail('uasrv.missing_field', 'add_on_id and path are required');
  if (typeof addOnId !== 'string' || typeof path !== 'string') throw fail('uasrv.invalid_type', 'add_on_id and path must be strings');
  if (!path.startsWith('/')) throw fail('uasrv.invalid_value', 'path must be absolute');
  if (!fs) throw fail('uasrv.filesystem_error', 'this wasm engine does not expose its file system');
  let mode: number;
  try {
    mode = fs.stat(path).mode; // follows links, as LUNA judges the real file
  } catch {
    throw fail('uasrv.filesystem_error', 'no file at path');
  }
  if (fs.isDir(mode) || !fs.isFile(mode)) throw fail('uasrv.invalid_value', 'path is not a file');
  const ext = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
  const type = MEDIA_TYPES[ext];
  if (!type) throw fail('uasrv.invalid_value', 'not an audio, video or MIDI file');
  let bytes: Uint8Array;
  try {
    bytes = fs.readFile(path, { encoding: 'binary' });
  } catch {
    throw fail('uasrv.filesystem_error', 'the file could not be read');
  }
  if (!hasMediaSignature(ext, bytes.subarray(0, 12))) throw fail('uasrv.invalid_value', 'not an audio, video or MIDI file');
  const previous = served.get(path);
  if (previous) URL.revokeObjectURL(previous);
  // Copy out of the engine's heap: the Blob must not alias memory the engine may reuse.
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type }));
  served.set(path, url);
  return url;
}
