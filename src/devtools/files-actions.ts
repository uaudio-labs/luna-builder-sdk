/**
 * The dev tools' Files actions, with no DOM: download the workspace database, list what is
 * kept in the browser's Origin Private File System, and reset the file system. Ported from LUNA
 * Play Web's Engine Tools. Each resolves with the text the panel shows as the result.
 */
import type { ShellFS } from './files-shell';

/** The parts of the engine's Emscripten module these use. */
export interface EngineFS extends ShellFS {
  analyzePath(path: string): { exists: boolean };
  readFile(path: string): Uint8Array;
  writeFile(path: string, data: Uint8Array): void;
  mkdir(path: string): void;
  unlink(path: string): void;
  rmdir(path: string): void;
}

export interface EngineModule {
  FS?: EngineFS;
  UADownload?: {
    zipFolder(path: string): Promise<{ blob: Blob }>;
    saveBlob(blob: Blob, filename: string): void;
  };
  UAPersist?: {
    OPFS_DIR: string;
    LEGACY_OPFS_DIR?: string;
    status(): { mode: string };
    list?(): Promise<{ entries: { path: string; bytes: number }[]; bytes: number; legacyPending?: boolean }>;
    erase(): Promise<void>;
  };
}

/** Where the engine keeps the workspace database inside its file system. */
export const WORKSPACE_DB_DIR = '/home/web_user/Universal Audio/universal_audio';
/** Staging folder for the zip: outside /home/web_user, so the OPFS mirror never picks it up. */
const WORKSPACE_DB_STAGE = '/tmp/workspace_db';

export function humanBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The workspace database and its WAL file, zipped together. The .db is never sent alone: the
 * database is WAL SQLite, so recent commits live in workspace.db-wal until a checkpoint, and the
 * bare .db is often nearly empty. SQLite replays the WAL on open when the two sit side by side.
 * The -shm file is a rebuildable index and is left out.
 */
export async function downloadWorkspaceDB(mod: EngineModule | undefined): Promise<string> {
  const FS = mod?.FS;
  if (!FS || !mod?.UADownload) throw new Error('the engine file system is not available yet');
  const names = ['workspace.db', 'workspace.db-wal'].filter((name) => FS.analyzePath(`${WORKSPACE_DB_DIR}/${name}`).exists);
  if (!names.includes('workspace.db')) throw new Error(`no workspace.db at ${WORKSPACE_DB_DIR}: has the engine booted?`);
  try {
    FS.mkdir(WORKSPACE_DB_STAGE);
  } catch {
    // already there
  }
  try {
    const sizes: string[] = [];
    for (const name of names) {
      const data = FS.readFile(`${WORKSPACE_DB_DIR}/${name}`);
      FS.writeFile(`${WORKSPACE_DB_STAGE}/${name}`, data);
      sizes.push(`${name}  (${humanBytes(data.length)})`);
    }
    const zipped = await mod.UADownload.zipFolder(WORKSPACE_DB_STAGE);
    mod.UADownload.saveBlob(zipped.blob, 'workspace_db.zip');
    return [
      'workspace_db.zip',
      '',
      `source     ${WORKSPACE_DB_DIR}`,
      ...sizes.map((size) => `packed     ${size}`),
      `archive    ${humanBytes(zipped.blob.size)}`,
      '',
      names.length === 1
        ? 'note: there was no workspace.db-wal: the .db is checkpointed and complete on its own'
        : 'extract both files to one folder before opening: recent commits live in the WAL until a checkpoint, and SQLite replays it from beside the .db',
    ].join('\n');
  } finally {
    // The staged copies are needed only while zipping.
    try {
      for (const name of FS.readdir(WORKSPACE_DB_STAGE)) {
        if (name !== '.' && name !== '..') FS.unlink(`${WORKSPACE_DB_STAGE}/${name}`);
      }
      FS.rmdir(WORKSPACE_DB_STAGE);
    } catch {
      // never staged
    }
  }
}

/**
 * Everything the engine has stored in the browser's Origin Private File System. Reads the store
 * itself rather than the mirror's bookkeeping, so it answers in a read-only tab too.
 */
export async function listOPFSFiles(mod: EngineModule | undefined): Promise<string> {
  const persist = mod?.UAPersist;
  if (!persist?.list) throw new Error('this engine build has no UAPersist.list: it predates it, or was built without persistence');
  const result = await persist.list();
  const dir = `${persist.OPFS_DIR}/`;
  const pending =
    result.legacyPending && persist.LEGACY_OPFS_DIR
      ? `\n${persist.LEGACY_OPFS_DIR}/ still exists: migration pending; the sessions stored there are copied here by the next writer tab's boot\n`
      : '';
  if (result.entries.length === 0) return `OPFS ${dir} is empty${pending || ': nothing stored yet, or the store was erased.'}`;
  const fileCount = result.entries.filter((entry) => !entry.path.endsWith('/')).length;
  const lines = result.entries.map((entry) => (entry.path.endsWith('/') ? `${entry.path}  (empty dir)` : `${entry.path}  (${humanBytes(entry.bytes)})`));
  return (
    `OPFS ${dir}: ${fileCount} file${fileCount === 1 ? '' : 's'}, ${humanBytes(result.bytes)} total\n` +
    pending +
    'paths are relative to the store root, which mirrors /home/web_user\n\n' +
    lines.join('\n')
  );
}

/**
 * Erase the OPFS store and reload into an empty file system. The reload is the point: the
 * in-memory file system lives as long as the page, and the engine boots once, so a reload is
 * the only way to an empty running file system. `UAPersist.erase()` also stops persisting, so
 * nothing is written back before the reload. Resolves with a message when the reset doesn't go
 * ahead; otherwise the page reloads.
 */
export async function resetFileSystem(
  mod: EngineModule | undefined,
  confirm: (message: string) => boolean,
  reload: () => void,
): Promise<string | undefined> {
  const persist = mod?.UAPersist;
  if (!persist) throw new Error('this engine keeps nothing in the browser (no UAPersist)');
  // Erasing the store under another tab's live mirror would leave it half re-created by that
  // tab's next write.
  if (persist.status().mode === 'readonly') throw new Error('another tab holds the write lock: close it and retry');
  if (
    !confirm(
      'Erase everything the LUNA engine has stored in this browser for this site, and reload with an empty file system?\n\n' +
        'Any session you have not downloaded will be lost.',
    )
  ) {
    return 'reset cancelled';
  }
  await persist.erase();
  reload();
  return undefined;
}
