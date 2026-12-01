/**
 * @internal Undo timing (fact 251). LUNA records a touched control write's undo entry about
 * 100 ms after the touch is released, so an `undo` sent at once undoes the step before it; and
 * it answers `undo`/`redo` before pushing the values it restored. A one-shot write announces
 * the entry it expects here, and `Session.undo()`/`redo()` wait for it first, then for LUNA's
 * pushes of what the undo changed.
 */
import type { Client } from '../client/client';
import type { Store } from '../store/store';

/** Longest wait for an expected undo entry, or for an undo's pushes, in ms. */
export const UNDO_WAIT_MS = 2000;
/** How long the session's pushes must pause before an undo counts as delivered, in ms. */
export const UNDO_QUIET_MS = 50;
/** Pushes that stream on their own (playback, meters) and say nothing about an undo. */
const STREAMING = /\/(location|location_history|device_sample|record_mute)$|\/meters\//;

const pending = new WeakMap<Client, Map<string, Promise<void>>>();

/**
 * Note that LUNA is about to record an undo entry for a write to a session whose `undo_uid`
 * read `before` when the write began; an `undo` waits for it ({@link undoEntriesRecorded}).
 */
export function expectUndoEntry(client: Client, sessionUid: string, before: unknown): void {
  if (before === undefined) return; // the session's undo state is not followed: nothing to wait on
  const cell = client.store.cell<unknown>(`/sessions/${sessionUid}`, 'undo_uid');
  const entry = new Promise<void>((resolve) => {
    if (cell.value !== before) return resolve();
    const done = () => {
      clearTimeout(timer);
      off();
      resolve();
    };
    const timer = setTimeout(done, UNDO_WAIT_MS);
    (timer as { unref?: () => void }).unref?.();
    const off = client.store.onEvent((e) => {
      if (e.path === `/sessions/${sessionUid}/undo_uid` && e.data !== before) queueMicrotask(done);
    }) as () => void;
  });
  const bySession = pending.get(client) ?? new Map<string, Promise<void>>();
  pending.set(client, bySession);
  const all = Promise.all([bySession.get(sessionUid), entry]).then(() => undefined);
  bySession.set(sessionUid, all);
  void all.then(() => {
    if (bySession.get(sessionUid) === all) bySession.delete(sessionUid);
  });
}

/** Resolve once every undo entry this client expects on the session has been recorded (or timed out). */
export function undoEntriesRecorded(client: Client, sessionUid: string): Promise<void> {
  return pending.get(client)?.get(sessionUid) ?? Promise.resolve();
}

/**
 * Start following a session's pushes around an `undo`/`redo`. `settled()` resolves once LUNA
 * has moved `undo_uid` and the session's pushes (other than playback and meters) have paused
 * for {@link UNDO_QUIET_MS}, or after {@link UNDO_WAIT_MS}.
 */
export function followUndo(store: Store, sessionPath: string): { settled: () => Promise<void>; stop: () => void } {
  let moved = false;
  let last = Date.now();
  const off = store.onEvent((e) => {
    if (!e.path.startsWith(`${sessionPath}/`) || STREAMING.test(e.path)) return;
    last = Date.now();
    if (e.path === `${sessionPath}/undo_uid`) moved = true;
  }) as () => void;
  const settled = () =>
    new Promise<void>((resolve) => {
      const deadline = Date.now() + UNDO_WAIT_MS;
      const check = () => {
        const now = Date.now();
        if (now >= deadline || (moved && now - last >= UNDO_QUIET_MS)) resolve();
        else setTimeout(check, 10);
      };
      check();
    });
  return { settled, stop: off };
}
