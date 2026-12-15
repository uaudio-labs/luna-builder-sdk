/**
 * A session's undo history: `/sessions/<uid>/undo_queues/<uid>`, one node per entry (fact 281).
 * LUNA lists the applied entries and the redoable ones, sorted by `rowid`, after an `origin`
 * root (uid all zeros, rowid 1). Names are LUNA's own (`Set Marker`, `Volume Change`) or the
 * label of the transaction that made the entry, so entries from every client appear.
 *
 * @example
 * await session.undoHistory.load();
 * const draw = () => list.replaceChildren(...session.undoHistory.items.map((e) => {
 *   const row = document.createElement('li');
 *   row.textContent = e.name.value ?? '';
 *   row.className = e.state.value ?? '';            // 'done' | 'current' | 'redo'
 *   row.onclick = () => void session.undoTo(e.id);
 *   return row;
 * }));
 * session.undoHistory.onChange(draw);
 * session.undoUid.onChange(draw);
 * draw();
 */
import type { Client } from '../client/client';
import { derived, type Prop } from '../store/prop';
import type { Collection } from './collection';
import { Node } from './node';

/** The uid of the `origin` entry every undo history starts with. */
export const UNDO_ORIGIN_UID = '00000000000000000000000000000000';

/** Where an entry stands against the session's current position. */
export type UndoEntryState = 'done' | 'current' | 'redo';

export class UndoEntry extends Node {
  /** LUNA's row id: increases with each new entry and is never reused. */
  readonly rowid: Prop<number>;
  /** What the entry did, as LUNA's Edit menu would say it (`'Volume Change'`), or a transaction's label. */
  readonly name: Prop<string>;
  /**
   * `'current'` for the entry `session.undoUid` names (the origin when it is `null`), `'done'`
   * for those before it and `'redo'` for those an undo left to redo. `undefined` until both
   * this entry and the current one are known.
   *
   * @example
   * entry.state.onChange(() => row.classList.toggle('redo', entry.state.value === 'redo'));
   */
  readonly state: Prop<UndoEntryState>;

  /** @internal */
  constructor(client: Client, path: string, current: Prop<number>) {
    super(client, path);
    this.rowid = this.prop<number>('rowid');
    this.name = this.prop<string>('name');
    this.state = derived<UndoEntryState>([this.rowid, current], () => {
      const mine = this.rowid.value;
      const at = current.value;
      if (mine === undefined || at === undefined) return undefined;
      return mine < at ? 'done' : mine === at ? 'current' : 'redo';
    }, { distinct: true });
  }

  /** True for the `origin` entry the history starts with: undoing to it undoes everything. */
  get isOrigin(): boolean {
    return this.id === UNDO_ORIGIN_UID;
  }
}

/**
 * @internal The rowid of the entry `undoUid` names, the origin's when it is `null`, following
 * both; `undefined` while that entry is not listed (not loaded yet).
 */
export function currentUndoRowid(history: () => Collection<UndoEntry>, undoUid: Prop<string | null>): Prop<number> {
  const members: Prop<unknown> = { value: undefined, onChange: (l) => history().onChange(l) };
  return derived<number>([undoUid, members], () => {
    const uid = undoUid.value;
    if (uid === undefined) return undefined;
    const entry = history().byId(uid ?? UNDO_ORIGIN_UID);
    return entry?.rowid.value;
  }, { distinct: true });
}
