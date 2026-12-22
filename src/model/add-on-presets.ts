/**
 * Add On presets: `/presets/add_ons/<id>` (facts 293-296). An Add On's presets are
 * its own JSON data, which LUNA stores and organizes but never reads: `loadPreset` hands the data
 * back and applies nothing.
 *
 * - **User presets** are files in `Documents/Universal Audio/Presets/Add Ons/<id>/`, in
 *   folders the Add On (or the user) makes. They survive updates and reinstalls of the Add On.
 * - **Factory presets** come with the Add On: the folder its manifest names in `"presets"`.
 *   They are read-only, and come and go with the Add On.
 *
 * The id is the manifest `id`. It is not a protection: any Add On can read and write any
 * id's presets, as with `luna.storage`. LUNA lists the installed Add Ons whose manifest entry
 * declares `"presets"` and the ids that have user presets; any other id answers
 * `uasrv.invalid_object`.
 *
 * @example
 * const presets = luna.presets.addOn('com.example.my-add-on');
 * await presets.watch().ready;
 * presets.list.onChange(() => render(presets.list.value));
 * const saved = await presets.save('Warm', { drive: 3, tone: 0.4 });
 * const { data } = await presets.loadPreset<{ drive: number; tone: number }>(saved.uid);
 */
import type { Client } from '../client/client';
import { Cell, derived, type Prop } from '../store/prop';
import { UAError } from '../wire/errors';
import type { Unsubscribe } from '../wire/port';
import { Collection } from './collection';
import { Node } from './node';

/** Largest `data` LUNA keeps, as JSON text: 1 MB (fact 294). */
export const MAX_ADD_ON_PRESET_BYTES = 1024 * 1024;

/** A preset as the commands report it. */
export interface AddOnPresetInfo {
  uid: string;
  name: string;
  /** Its folder inside the Add On's user or factory presets, as `"A/B"`; `''` for the top. */
  folder: string;
  /** A factory preset: it came with the Add On and can't be changed. */
  factory: boolean;
  /** 1 when saved, one more each time {@link AddOnPresets.update} replaces its data. */
  version: number;
}

/** A preset with its data, from {@link AddOnPresets.loadPreset} or {@link AddOnPresets.export}. */
export interface AddOnPresetData<T = unknown> extends AddOnPresetInfo {
  data: T;
  /** The Add On version that saved it, as given to `save`; `''` when none was. */
  addOnVersion: string;
}

/** One preset for {@link AddOnPresets.import}. */
export interface AddOnPresetImport {
  name: string;
  data: unknown;
  addOnVersion?: string;
}

/** Same rules as LUNA's (fact 295): a file or folder name that works on every computer. */
function checkName(name: unknown, what: string): string {
  const ok =
    typeof name === 'string' &&
    name.length > 0 &&
    new TextEncoder().encode(name).length <= 128 &&
    name !== '.' &&
    name !== '..' &&
    !name.startsWith('.') &&
    !/[. ]$/.test(name) &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u001f\u007f/\\:]/.test(name);
  if (!ok) throw new UAError('out_of_range', `${what}: "${String(name)}" is not a valid name (1-128 bytes, no / \\ : or control characters, not starting with "." or ending with "." or a space)`);
  return name as string;
}

function checkFolder(folder: string | undefined, what: string): string | undefined {
  if (folder === undefined || folder === '') return folder;
  if (typeof folder !== 'string') throw new UAError('out_of_range', `${what}: folder must be a string such as "Moods/Dark"`);
  for (const part of folder.split('/')) checkName(part, what);
  return folder;
}

function checkData(data: unknown, what: string): void {
  if (data === undefined) throw new UAError('out_of_range', `${what}: data is required (any JSON value)`);
  const text = JSON.stringify(data);
  if (text === undefined) throw new UAError('out_of_range', `${what}: data must be a JSON value`);
  if (new TextEncoder().encode(text).length > MAX_ADD_ON_PRESET_BYTES) throw new UAError('out_of_range', `${what}: data is larger than 1 MB as JSON`);
}

interface WireInfo {
  uid?: string;
  name?: string;
  folder?: string;
  factory?: boolean;
  version?: number;
  add_on_version?: string;
  data?: unknown;
}

function toInfo(w: WireInfo): AddOnPresetInfo {
  return { uid: w.uid ?? '', name: w.name ?? '', folder: w.folder ?? '', factory: w.factory === true, version: w.version ?? 1 };
}

function toData<T>(w: WireInfo): AddOnPresetData<T> {
  return { ...toInfo(w), data: (w.data ?? null) as T, addOnVersion: w.add_on_version ?? '' };
}

/** `child` as a path inside `root`, with `/` separators; `undefined` when it is not inside. */
function relativeFolder(child: string | undefined, root: string | undefined): string | undefined {
  if (!child || !root) return undefined;
  const c = child.replace(/\\/g, '/').replace(/\/+$/, '');
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '');
  if (c === r) return '';
  return c.startsWith(`${r}/`) ? c.slice(r.length + 1) : undefined;
}

/**
 * One preset in {@link AddOnPresets.list}. Its data is not here: {@link AddOnPresets.loadPreset}
 * reads it. Hold on to its `uid`, not to this object: a rename or a move makes a new object for
 * the same uid in the list and disposes this one (fact 296).
 *
 * @example
 * const uid = presets.list.items[0]?.uid.value;
 * if (uid) await presets.loadPreset(uid);
 */
export class AddOnPreset extends Node {
  /** The preset's uid, which {@link AddOnPresets.loadPreset} and the other commands take. */
  readonly uid: Prop<string>;
  readonly name: Prop<string>;
  /** A factory preset: it came with the Add On and can't be changed. */
  readonly factory: Prop<boolean>;
  readonly version: Prop<number>;
  /** Its folder inside the Add On's user or factory presets, as `"A/B"`; `''` for the top. */
  readonly folder: Prop<string>;

  /** @internal */
  constructor(client: Client, path: string, owner: AddOnPresets) {
    super(client, path);
    const uid = this.prop<string>('uid');
    this.uid = derived([uid], () => uid.value ?? this.id);
    this.name = this.prop<string>('preset_name');
    this.factory = this.prop<boolean>('factory');
    this.version = this.prop<number>('version');
    const directory = this.prop<string>('directory_path');
    this.folder = derived([directory, this.factory, owner.userRoot, owner.factoryRoot], () =>
      relativeFolder(directory.value, this.factory.value ? owner.factoryRoot.value : owner.userRoot.value),
    );
  }

  /** The preset as {@link AddOnPresetInfo}, from what is loaded. */
  get info(): AddOnPresetInfo {
    return { uid: this.uid.value ?? this.id, name: this.name.value ?? '', folder: this.folder.value ?? '', factory: this.factory.value === true, version: this.version.value ?? 1 };
  }
}

/**
 * The presets of one Add On id: `luna.presets.addOn(id)`. {@link list} follows LUNA once
 * {@link watch}ed; every command waits until the list it read shows the change.
 *
 * @example
 * const presets = luna.presets.addOn('com.example.my-add-on');
 * await presets.watch().ready;
 * for (const p of presets.list.value) console.log(p.folder.value, p.name.value, p.factory.value);
 */
export class AddOnPresets extends Node {
  /** The manifest id these presets belong to. */
  readonly addOnId: string;
  /**
   * True while an Add On with this id is installed and its manifest entry declares `"presets"`.
   * Its user presets stay when it is not.
   */
  readonly installed: Prop<boolean>;
  /** The folder holding its user presets, on this computer. */
  readonly userRoot: Prop<string>;
  /** Its factory presets folder, inside the installed Add On; `''` when it has none. */
  readonly factoryRoot: Prop<string>;
  /**
   * Whether LUNA lists this id once read: an installed Add On whose manifest entry declares
   * `"presets"`, or an id with user presets on disk (fact 293). Commands on an id it does not
   * list fail with `uasrv.invalid_object`.
   */
  readonly listed: Prop<boolean>;
  /** Every preset, user and factory, in no particular order: sort for display. */
  readonly list: Collection<AddOnPreset>;
  /** Bumped when LUNA removes this id's node and the store drops its cells, so the props move to new ones. */
  private readonly rebinds: Cell<number>;
  private watchers = 0;
  private readonly offEvent: Unsubscribe;
  private readonly offForget: Unsubscribe;

  /** @internal */
  constructor(client: Client, addOnId: string) {
    if (typeof addOnId !== 'string' || addOnId === '' || addOnId.includes('/')) throw new UAError('out_of_range', `presets.addOn(): "${String(addOnId)}" is not an Add On id`);
    super(client, `/presets/add_ons/${addOnId}`);
    this.addOnId = addOnId;
    // This object outlives its node: LUNA removes the id when an Add On without user presets is
    // uninstalled, and lists it again when it is reinstalled (fact 293). The store then drops the
    // node's cells, so the props read whichever cells the store holds now, not the first ones.
    this.rebinds = new Cell<number>(client.store.scheduler, 0);
    this.installed = this.liveProp<boolean>('installed');
    this.userRoot = this.liveProp<string>('user_root');
    this.factoryRoot = this.liveProp<string>('factory_root');
    this.listed = derived([this.userRoot], () => typeof this.userRoot.value === 'string');
    this.list = new Collection<AddOnPreset>(client, `${this.path}/presets`, (p) => new AddOnPreset(client, p, this), { levels: 2, commands: false, flatvalue: true });
    this.offForget = client.store.onForget(this.path, () => this.rebinds.update((this.rebinds.value ?? 0) + 1));
    // Listed again: read it, and its presets, while someone watches. Event listeners run before
    // the store applies the event, so read once it has.
    this.offEvent = client.store.onEvent((event) => {
      if (event.path !== this.path || event.operation !== 'added') return;
      queueMicrotask(() => {
        if (!this.disposed && this.watchers > 0) void this.refresh();
      });
    });
  }

  /** A prop that reads the store's current cell for `name`, and follows it across a rebind. */
  private liveProp<T>(name: string): Prop<T> {
    const store = this.client.store;
    const path = this.path;
    const rebinds = this.rebinds;
    return {
      get value() {
        return store.cell<T>(path, name).value;
      },
      onChange(listener) {
        let off = store.cell<T>(path, name).onChange(listener);
        const offRebind = rebinds.onChange(() => {
          off();
          off = store.cell<T>(path, name).onChange(listener);
          listener();
        });
        return () => {
          off();
          offRebind();
        };
      },
    };
  }

  protected override release(): void {
    this.offEvent();
    this.offForget();
    super.release();
  }

  /**
   * Follow this Add On's presets: {@link list} and the props update as presets are saved,
   * renamed or removed, by this page or anyone else. Call `release` when done.
   *
   * @example
   * const { ready, release } = presets.watch();
   * await ready;
   */
  override watch(): { ready: Promise<void>; release: Unsubscribe } {
    const w = super.watch({ recursive: true });
    this.watchers++;
    const ready = w.ready.then(() => this.list.load());
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      this.watchers--;
      w.release();
    };
    return { ready, release };
  }

  /**
   * Every preset, user and factory, read now: for a one-off listing without {@link watch}.
   *
   * @example
   * const all = await presets.read();
   * const mine = all.filter((p) => !p.factory);
   */
  async read(): Promise<AddOnPresetInfo[]> {
    await this.refresh();
    return this.list.items.map((p) => p.info);
  }

  /**
   * Save `data` (any JSON value, at most 1 MB as JSON) as a new user preset. A name already
   * used in the folder gets a number: `Warm 1`. `folder` (`"A/B"`) is made when missing.
   *
   * @example
   * const saved = await presets.save('Warm', { drive: 3 }, { folder: 'Guitar', addOnVersion: '1.2.0' });
   */
  async save(name: string, data: unknown, options: { folder?: string; addOnVersion?: string } = {}): Promise<AddOnPresetInfo> {
    checkName(name, 'save');
    checkData(data, 'save');
    const folder = checkFolder(options.folder, 'save');
    const reply = (await this.command('save', { name, data, ...(folder ? { folder } : {}), ...(options.addOnVersion ? { add_on_version: options.addOnVersion } : {}) })) as WireInfo;
    await this.refresh();
    return toInfo(reply);
  }

  /**
   * Replace a user preset's data, keeping its name, folder and uid. Its version goes up by one.
   *
   * @example
   * await presets.update(preset.uid, { drive: 4 });
   */
  async update(uid: string, data: unknown, options: { addOnVersion?: string } = {}): Promise<AddOnPresetInfo> {
    checkData(data, 'update');
    const reply = (await this.command('save', { uid, data, ...(options.addOnVersion ? { add_on_version: options.addOnVersion } : {}) })) as WireInfo;
    await this.refresh();
    return toInfo(reply);
  }

  /**
   * A preset's data, user or factory. Nothing is applied: the Add On applies it.
   *
   * @example
   * const { data, addOnVersion } = await presets.loadPreset<MySettings>(uid);
   */
  async loadPreset<T = unknown>(uid: string): Promise<AddOnPresetData<T>> {
    return toData<T>((await this.command('load', { uid })) as WireInfo);
  }

  /** Rename a user preset. A name already used in its folder gets a number. */
  async rename(uid: string, name: string): Promise<AddOnPresetInfo> {
    checkName(name, 'rename');
    const reply = (await this.command('rename', { uid, name })) as WireInfo;
    await this.refresh();
    return toInfo(reply);
  }

  /** Move a user preset to `folder` (`"A/B"`, made when missing; `''` for the top). */
  async move(uid: string, folder: string): Promise<AddOnPresetInfo> {
    checkFolder(folder, 'move');
    const reply = (await this.command('move', { uid, folder })) as WireInfo;
    await this.refresh();
    return toInfo(reply);
  }

  /** Delete a user preset. Factory presets can't be deleted (`uasrv.read_only`). */
  async delete(uid: string): Promise<void> {
    await this.command('delete', { uid });
    await this.refresh();
  }

  /** Make a folder of user presets, in `parent` (`"A/B"`) or at the top. */
  async newFolder(name: string, parent?: string): Promise<void> {
    checkName(name, 'newFolder');
    checkFolder(parent, 'newFolder');
    await this.command('new_folder', { name, ...(parent ? { folder: parent } : {}) });
  }

  /** Rename a folder of user presets. Its presets keep their uids. */
  async renameFolder(folder: string, name: string): Promise<void> {
    checkFolder(folder, 'renameFolder');
    checkName(name, 'renameFolder');
    await this.command('rename_folder', { folder, name });
    await this.refresh();
  }

  /** Delete a folder of user presets, and every preset in it. */
  async deleteFolder(folder: string): Promise<void> {
    checkFolder(folder, 'deleteFolder');
    await this.command('delete_folder', { folder });
    await this.refresh();
  }

  /**
   * Add presets as new user presets, each with a new uid: for presets the user brought in
   * from a file or from another computer. All are checked before any is written.
   *
   * @example
   * const added = await presets.import(JSON.parse(text).presets, { folder: 'Imported' });
   */
  async import(presets: readonly AddOnPresetImport[], options: { folder?: string } = {}): Promise<AddOnPresetInfo[]> {
    if (!Array.isArray(presets) || presets.length === 0) throw new UAError('out_of_range', 'import: presets must be a non-empty array');
    for (const p of presets) {
      checkName(p?.name, 'import');
      checkData(p?.data, 'import');
    }
    const folder = checkFolder(options.folder, 'import');
    const reply = (await this.command('import', {
      presets: presets.map((p) => ({ name: p.name, data: p.data, ...(p.addOnVersion ? { add_on_version: p.addOnVersion } : {}) })),
      ...(folder ? { folder } : {}),
    })) as { presets?: WireInfo[] };
    await this.refresh();
    return (reply?.presets ?? []).map(toInfo);
  }

  /**
   * Presets with their data, for the Add On to save to a file or share: the ones in `uids`,
   * or every one, factory presets included. Nothing is written to disk.
   *
   * @example
   * const all = await presets.export();
   * download(JSON.stringify({ presets: all.filter((p) => !p.factory) }));
   */
  async export<T = unknown>(uids?: readonly string[]): Promise<AddOnPresetData<T>[]> {
    const reply = (await this.command('export', uids ? { uids: [...uids] } : {})) as { presets?: WireInfo[] };
    return (reply?.presets ?? []).map((p) => toData<T>(p));
  }

  /** Read the list again, so it shows a change before the push about it lands. */
  private async refresh(): Promise<void> {
    await this.client.store.load(this.path, { levels: 1, commands: false, flatvalue: true }).catch(() => undefined);
    await this.client.store.load(`${this.path}/presets`, { levels: 2, commands: false, flatvalue: true }).catch(() => undefined);
    await this.list.membersReady();
  }
}
