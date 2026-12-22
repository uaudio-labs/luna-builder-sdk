/**
 * The mock's model of Add On presets, `/presets/add_ons/<id>` (facts 293-296), kept out of
 * mock-port.ts so that file only wires it in. It follows deviced's
 * `services/preset/Preset_AddOnCommands.cpp`: user presets in folders the Add On makes,
 * read-only factory presets, names made unique in their folder as `Warm 1`, and data of at
 * most 1 MB as JSON.
 */
import { UAError } from './errors';
import type { CommandHandler, MockEngine } from './mock-port';

/** One preset the mock keeps, with its data. */
interface MockAddOnPreset {
  uid: string;
  name: string;
  folder: string;
  factory: boolean;
  version: number;
  data: unknown;
  addOnVersion: string;
}

/** What the mock keeps for one Add On id. */
export interface MockAddOnPresetStore {
  name: string;
  installed: boolean;
  /** Folders of user presets, as `A/B`, including empty ones. */
  folders: Set<string>;
  presets: Map<string, MockAddOnPreset>;
}

/** A factory preset for {@link MockEngine.addAddOnPresets}. */
export interface MockFactoryPreset {
  name: string;
  data: unknown;
  /** Its folder inside the factory presets, as `A/B`. */
  folder?: string;
  uid?: string;
}

const MAX_DATA_BYTES = 1024 * 1024;
export const MOCK_USER_PRESETS_ROOT = '/Users/mock/Documents/Universal Audio/Presets/Add Ons';
const factoryRoot = (id: string): string => `/Users/mock/Library/Application Support/Universal Audio/Add Ons/${id}/presets`;
const userRoot = (id: string): string => `${MOCK_USER_PRESETS_ROOT}/${id}`;

let uidCounter = 0;
function newUid(): string {
  uidCounter++;
  return `a0d0${uidCounter.toString(16).padStart(28, '0')}`;
}

/** `Preset_AddOnCommand::IsValidName` (fact 295). */
export function validAddOnPresetName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    new TextEncoder().encode(name).length <= 128 &&
    name !== '.' &&
    name !== '..' &&
    !name.startsWith('.') &&
    !/[. ]$/.test(name) &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u001f\u007f/\\:]/.test(name)
  );
}

function validFolder(folder: unknown): folder is string {
  return typeof folder === 'string' && (folder === '' || folder.split('/').every(validAddOnPresetName));
}

function fail(code: string, message: string, path: string): UAError {
  return new UAError(`uasrv.${code}`, `post ${path}: uasrv.${code} (${message})`, { cmd: 'post', path });
}

/** `UAStringUtils::GetUniqueName` with a space: `Warm`, `Warm 1`, `Warm 2`... */
function uniqueName(store: MockAddOnPresetStore, folder: string, name: string, self?: string): string {
  const taken = (candidate: string) => [...store.presets.values()].some((p) => !p.factory && p.folder === folder && p.uid !== self && p.name === candidate);
  if (!taken(name)) return name;
  for (let i = 1; ; i++) if (!taken(`${name} ${i}`)) return `${name} ${i}`;
}

const info = (p: MockAddOnPreset) => ({ uid: p.uid, name: p.name, folder: p.folder, factory: p.factory, version: p.version });
const withData = (p: MockAddOnPreset) => ({ ...info(p), add_on_version: p.addOnVersion, data: p.data });

function checkData(data: unknown, path: string): void {
  if (data === undefined) throw fail('missing_field', 'data is required', path);
  const text = JSON.stringify(data);
  if (text === undefined || new TextEncoder().encode(text).length > MAX_DATA_BYTES) throw fail('invalid_value', 'Preset data is larger than 1 MB', path);
}

/**
 * Publish (or refresh) one preset's node, as deviced's preset entry shows it (fact 293). With
 * `replace`, as LUNA sends a rename or a move, whose file changes (fact 296): `removed`, then
 * `added` under the same uid.
 */
export function publishAddOnPreset(engine: MockEngine, id: string, preset: MockAddOnPreset, replace = false): void {
  const root = preset.factory ? factoryRoot(id) : userRoot(id);
  const dir = preset.folder ? `${root}/${preset.folder}` : root;
  const path = `/presets/add_ons/${id}/presets/${preset.uid}`;
  const properties = { type: 'preset', uid: preset.uid, preset_name: preset.name, factory: preset.factory, version: preset.version, directory_path: dir, file_name: `${preset.name}.json`, preset_type: 7, favorite: false, description: '', image: '' };
  // Every property is read-only on an Add On preset (fact 296): changes go through the commands.
  if (replace) engine.removeNode(path);
  if (!engine.has(path)) {
    engine.addNode(path, { properties, readOnly: Object.keys(properties) });
    engine.addNode(`${path}/tags`, { properties: { type: 'tags' } });
  } else {
    for (const [key, value] of Object.entries(properties)) if (engine.value(path, key) !== value) engine.setValue(path, key, value);
  }
}

function owned(store: MockAddOnPresetStore, uid: unknown, path: string, user: boolean): MockAddOnPreset {
  if (typeof uid !== 'string' || uid === '') throw fail('missing_field', 'uid is required', path);
  const preset = store.presets.get(uid.replaceAll('-', '').toLowerCase());
  if (!preset) throw fail('invalid_object', `No preset ${uid} for this Add On`, path);
  if (user && preset.factory) throw fail('read_only', "Factory presets can't be changed", path);
  return preset;
}

/** The commands deviced registers on `/presets/add_ons/<id>` (fact 294). */
export function addOnPresetCommands(id: string): Record<string, CommandHandler> {
  const base = `/presets/add_ons/${id}`;
  const store = (engine: MockEngine): MockAddOnPresetStore => {
    const s = engine.addOnPresetStores.get(id);
    if (!s) throw fail('invalid_object', 'No such Add On', base);
    return s;
  };
  const remove = (engine: MockEngine, uid: string) => {
    store(engine).presets.delete(uid);
    engine.removeNode(`${base}/presets/${uid}`);
  };
  const body = (data: unknown) => (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;

  return {
    save: (data, engine) => {
      const path = `${base}/save`;
      const s = store(engine);
      const b = body(data);
      checkData(b.data, path);
      const addOnVersion = typeof b.add_on_version === 'string' ? b.add_on_version : '';
      if (b.uid !== undefined) {
        const preset = owned(s, b.uid, path, true);
        preset.data = b.data;
        preset.addOnVersion = addOnVersion;
        preset.version++;
        publishAddOnPreset(engine, id, preset);
        return info(preset);
      }
      if (!validAddOnPresetName(b.name)) throw fail('invalid_value', 'Invalid preset name', path);
      const folder = b.folder ?? '';
      if (!validFolder(folder)) throw fail('invalid_value', 'Invalid folder', path);
      addFolders(s, folder);
      const preset: MockAddOnPreset = { uid: newUid(), name: uniqueName(s, folder, b.name), folder, factory: false, version: 1, data: b.data, addOnVersion };
      s.presets.set(preset.uid, preset);
      publishAddOnPreset(engine, id, preset);
      return info(preset);
    },
    load: (data, engine) => withData(owned(store(engine), body(data).uid, `${base}/load`, false)),
    rename: (data, engine) => {
      const path = `${base}/rename`;
      const b = body(data);
      const s = store(engine);
      const preset = owned(s, b.uid, path, true);
      if (!validAddOnPresetName(b.name)) throw fail('invalid_value', 'Invalid preset name', path);
      preset.name = uniqueName(s, preset.folder, b.name, preset.uid);
      publishAddOnPreset(engine, id, preset, true);
      return info(preset);
    },
    move: (data, engine) => {
      const path = `${base}/move`;
      const b = body(data);
      const s = store(engine);
      const preset = owned(s, b.uid, path, true);
      if (b.folder === undefined) throw fail('missing_field', 'folder is required', path);
      if (!validFolder(b.folder)) throw fail('invalid_value', 'Invalid folder', path);
      addFolders(s, b.folder);
      preset.folder = b.folder;
      preset.name = uniqueName(s, preset.folder, preset.name, preset.uid);
      publishAddOnPreset(engine, id, preset, true);
      return info(preset);
    },
    delete: (data, engine) => {
      const preset = owned(store(engine), body(data).uid, `${base}/delete`, true);
      remove(engine, preset.uid);
      return {};
    },
    new_folder: (data, engine) => {
      const path = `${base}/new_folder`;
      const b = body(data);
      const s = store(engine);
      if (!validAddOnPresetName(b.name)) throw fail('invalid_value', 'Invalid folder name', path);
      const parent = b.folder ?? '';
      if (!validFolder(parent)) throw fail('invalid_value', 'Invalid folder', path);
      const folder = parent ? `${parent}/${b.name}` : b.name;
      const presetThere = [...s.presets.values()].some((p) => !p.factory && p.folder === parent && p.name === b.name);
      if (s.folders.has(folder) || presetThere) throw fail('invalid_value', 'A folder or preset with that name already exists', path);
      addFolders(s, folder);
      return {};
    },
    rename_folder: (data, engine) => {
      const path = `${base}/rename_folder`;
      const b = body(data);
      const s = store(engine);
      if (!validAddOnPresetName(b.name)) throw fail('invalid_value', 'Invalid folder name', path);
      if (typeof b.folder !== 'string' || b.folder === '' || !validFolder(b.folder)) throw fail('invalid_value', 'Invalid folder', path);
      if (!s.folders.has(b.folder)) throw fail('invalid_object', 'No such folder', path);
      const parent = b.folder.includes('/') ? b.folder.slice(0, b.folder.lastIndexOf('/')) : '';
      const to = parent ? `${parent}/${b.name}` : b.name;
      if (s.folders.has(to)) throw fail('invalid_value', 'A folder or preset with that name already exists', path);
      const from = b.folder;
      const moved = (f: string) => (f === from ? to : f.startsWith(`${from}/`) ? to + f.slice(from.length) : f);
      s.folders = new Set([...s.folders].map(moved));
      for (const preset of s.presets.values()) {
        if (preset.factory) continue;
        const folder = moved(preset.folder);
        if (folder !== preset.folder) {
          preset.folder = folder;
          publishAddOnPreset(engine, id, preset, true);
        }
      }
      return {};
    },
    delete_folder: (data, engine) => {
      const path = `${base}/delete_folder`;
      const b = body(data);
      const s = store(engine);
      if (typeof b.folder !== 'string' || b.folder === '' || !validFolder(b.folder)) throw fail('invalid_value', 'Invalid folder', path);
      if (!s.folders.has(b.folder)) throw fail('invalid_object', 'No such folder', path);
      const gone = b.folder;
      const inside = (f: string) => f === gone || f.startsWith(`${gone}/`);
      s.folders = new Set([...s.folders].filter((f) => !inside(f)));
      for (const preset of [...s.presets.values()]) if (!preset.factory && inside(preset.folder)) remove(engine, preset.uid);
      return {};
    },
    import: (data, engine) => {
      const path = `${base}/import`;
      const b = body(data);
      const s = store(engine);
      if (!Array.isArray(b.presets)) throw fail('missing_field', 'presets is required', path);
      const folder = b.folder ?? '';
      if (!validFolder(folder)) throw fail('invalid_value', 'Invalid folder', path);
      // Every preset is checked before any is written.
      const incoming = b.presets.map((p) => body(p));
      for (const p of incoming) {
        if (p.data === undefined) throw fail('missing_field', 'Each preset needs data', path);
        if (!validAddOnPresetName(p.name)) throw fail('invalid_value', 'Invalid preset name', path);
        checkData(p.data, path);
      }
      addFolders(s, folder);
      const added = incoming.map((p) => {
        const preset: MockAddOnPreset = { uid: newUid(), name: uniqueName(s, folder, p.name as string), folder, factory: false, version: 1, data: p.data, addOnVersion: typeof p.add_on_version === 'string' ? p.add_on_version : '' };
        s.presets.set(preset.uid, preset);
        publishAddOnPreset(engine, id, preset);
        return info(preset);
      });
      return { presets: added };
    },
    export: (data, engine) => {
      const path = `${base}/export`;
      const s = store(engine);
      const uids = body(data).uids;
      if (Array.isArray(uids)) return { presets: uids.map((uid) => withData(owned(s, uid, path, false))) };
      return { presets: [...s.presets.values()].map(withData) };
    },
  };
}

function addFolders(store: MockAddOnPresetStore, folder: string): void {
  if (!folder) return;
  const parts = folder.split('/');
  for (let i = 1; i <= parts.length; i++) store.folders.add(parts.slice(0, i).join('/'));
}

/** Publish `/presets/add_ons/<id>` with its properties and commands. */
export function publishAddOn(engine: MockEngine, id: string, hasFactory: boolean): void {
  const s = engine.addOnPresetStores.get(id)!;
  const path = `/presets/add_ons/${id}`;
  const properties = { type: 'add_on', id, name: s.name, installed: s.installed, user_root: userRoot(id), factory_root: hasFactory ? factoryRoot(id) : '' };
  if (!engine.has(path)) {
    engine.addNode(path, { properties, readOnly: Object.keys(properties), commands: addOnPresetCommands(id) });
    engine.addNode(`${path}/presets`, { properties: { type: 'presets' } });
    engine.addNode(`${path}/tags`, { properties: { type: 'tags' } });
  } else {
    for (const [key, value] of Object.entries(properties)) if (engine.value(path, key) !== value) engine.setValue(path, key, value);
  }
}

/** A factory preset's uid: derived from the id and its place, as deviced does (fact 293). */
export function factoryPresetUid(id: string, folder: string, name: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const text = `add_on_factory_preset:${id}/${folder ? `${folder}/` : ''}${name}.json`;
  for (let i = 0; i < text.length; i++) {
    h1 = Math.imul(h1 ^ text.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ text.charCodeAt(i), 0x5bd1e995) >>> 0;
  }
  return `f${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`.padEnd(32, '0');
}

export function makeFactoryPreset(id: string, p: MockFactoryPreset): MockAddOnPreset {
  const folder = p.folder ?? '';
  return { uid: p.uid ?? factoryPresetUid(id, folder, p.name), name: p.name, folder, factory: true, version: 1, data: p.data, addOnVersion: '' };
}
