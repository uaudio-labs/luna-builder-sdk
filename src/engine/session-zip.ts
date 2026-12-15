/**
 * Zipping an open session for the user to keep, on the wasm engine (fact 257). The
 * session lives in the tab's file system there, so this is the one way it leaves the browser.
 * The engine does the work (`Module.UADownload`); this names the session, applies the limits
 * and turns the engine's failures into `Luna.Error`s.
 */
import { UAError, Unsupported } from '../wire/errors';

/**
 * The part of the engine's `Module.UADownload` this uses (fact 257).
 *
 * @hidden
 */
export interface WasmDownload {
  FEATURES?: { sessionOptions?: number };
  downloadSession(options: {
    save: false;
    sessionUID: string;
    exclude: string[];
    maxBytes: number;
    filename: string;
    onProgress?: (done: number, total: number, name: string) => void;
  }): Promise<{ blob: Blob; filename: string; packageUID: string; skipped: string[]; bytes: number }>;
  saveBlob(blob: Blob, filename: string): void;
}

/**
 * Folders directly inside a `.luna` package that {@link Client.zipSession} leaves out by
 * default: LUNA rebuilds `renders/` (clip renderings), and its own Save as Template leaves out
 * `versions/` and `session_commits/`. A folder of the same name deeper down is kept.
 *
 * @hidden
 */
export const SESSION_ZIP_EXCLUDE: readonly string[] = ['renders', 'versions', 'session_commits'];

/**
 * The largest session {@link Client.zipSession} zips by default, in bytes (600 MiB). The
 * ZIP is built in memory beside the session's own copy: zipping 550 MiB took a Safari tab
 * to about 3.3 GB, and WebKit ends a background tab at 4 GiB.
 *
 * @hidden
 */
export const SESSION_ZIP_MAX_BYTES = 600 * 1024 * 1024;

/** @hidden */
export interface ZipSessionOptions {
  /** Folders directly inside the `.luna` package to leave out. Default {@link SESSION_ZIP_EXCLUDE}. */
  exclude?: readonly string[];
  /** Refuse a session whose files add up to more than this, in bytes. Default {@link SESSION_ZIP_MAX_BYTES}. */
  maxBytes?: number;
  /** The ZIP's file name. Default: the session's name, as `<name>.zip`. */
  filename?: string;
  /** Called as the engine reads each file: files done, files in all, and the file's name. */
  onProgress?: (done: number, total: number, name: string) => void;
}

/**
 * A session zipped by {@link Client.zipSession}, held in memory until saved.
 *
 * @hidden
 */
export interface SessionZip {
  /** The name the browser saves it under. */
  readonly filename: string;
  /** The ZIP: the session's `.luna` package folder, minus the excluded folders. */
  readonly blob: Blob;
  /** The ZIP's size in bytes. */
  readonly bytes: number;
  /** The package that was zipped (`session.sessionPackageUid`). */
  readonly packageUid: string;
  /**
   * Hand the ZIP to the browser as a download. Synchronous: call it from a click handler
   * before any `await`, or the browser may not count the download as the user's.
   */
  save(): void;
}

/** What {@link zipSession} needs to know about the session. */
export interface ZipTarget {
  uid: string;
  name: string | undefined;
  packageUid: string | undefined;
}

/** `<name>.zip`, without the characters file systems refuse. */
export function sessionZipFilename(name: string | undefined): string {
  const clean = (name ?? '').replace(/[/\\:*?"<>|]/g, '').trim() || 'Session';
  return `${clean}.zip`;
}

/**
 * Zip `session` through the engine's `UADownload`. Rejects with `Luna.Unsupported` when the
 * engine has no session options, and with a `Luna.Error` coded `too_large` (over `maxBytes`),
 * `incomplete` (the engine could not read a file, so the ZIP would have holes) or the engine's
 * own failure otherwise.
 */
export async function zipSession(download: WasmDownload | undefined, session: ZipTarget, options: ZipSessionOptions = {}): Promise<SessionZip> {
  // An engine without the options ignores them: it would zip the focused session, whole and
  // unbounded, so it is unsupported rather than used.
  if (!download?.FEATURES?.sessionOptions) throw new Unsupported('this wasm engine cannot zip a session (no UADownload session options)');
  const maxBytes = options.maxBytes ?? SESSION_ZIP_MAX_BYTES;
  let summary: Awaited<ReturnType<WasmDownload['downloadSession']>>;
  try {
    summary = await download.downloadSession({
      save: false,
      sessionUID: session.uid,
      exclude: [...(options.exclude ?? SESSION_ZIP_EXCLUDE)],
      maxBytes,
      filename: options.filename ?? sessionZipFilename(session.name),
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
    });
  } catch (e) {
    const err = e as { code?: unknown; message?: unknown; bytes?: unknown } | null;
    if (err?.code === 'too_large') {
      const size = typeof err.bytes === 'number' ? ` (${err.bytes} bytes)` : '';
      throw new UAError('too_large', `the session is too large to zip${size}: the limit is ${maxBytes} bytes`);
    }
    const message = typeof err?.message === 'string' ? err.message : String(e);
    throw new UAError(typeof err?.code === 'string' ? err.code : 'zip_failed', `the engine could not zip the session: ${message}`);
  }
  if (session.packageUid && summary.packageUID !== session.packageUid) {
    throw new UAError('zip_failed', `the engine zipped package ${summary.packageUID}, not the session's ${session.packageUid}`);
  }
  if (summary.skipped.length > 0) {
    throw new UAError('incomplete', `the engine could not read ${summary.skipped.length} file(s) of the session: ${summary.skipped.join(', ')}`);
  }
  const { blob, filename } = summary;
  return {
    filename,
    blob,
    bytes: blob.size,
    packageUid: summary.packageUID,
    save: () => download.saveBlob(blob, filename),
  };
}
