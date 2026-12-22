# Class: AddOnPresets

The presets of one Add On id: `luna.presets.addOn(id)`. [list](#list) follows LUNA once
[watch](#watch)ed; every command waits until the list it read shows the change.

## Example

```ts
const presets = luna.presets.addOn('com.example.my-add-on');
await presets.watch().ready;
for (const p of presets.list.value) console.log(p.folder.value, p.name.value, p.factory.value);
```

## Extends

- [`Node`](Node.md)

## Properties

| Property | Modifier | Type | Description | Inherited from |
| ------ | ------ | ------ | ------ | ------ |
| <a id="addonid"></a> `addOnId` | `readonly` | `string` | The manifest id these presets belong to. | - |
| <a id="client"></a> `client` | `readonly` | [`Client`](Client.md) | - | [`Node`](Node.md).[`client`](Node.md#client) |
| <a id="factoryroot"></a> `factoryRoot` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string`\> | Its factory presets folder, inside the installed Add On; `''` when it has none. | - |
| <a id="installed"></a> `installed` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`boolean`\> | True while an Add On with this id is installed and its manifest entry declares `"presets"`. Its user presets stay when it is not. | - |
| <a id="list"></a> `list` | `readonly` | [`Collection`](Collection.md)\<[`AddOnPreset`](AddOnPreset.md)\> | Every preset, user and factory, in no particular order: sort for display. | - |
| <a id="listed"></a> `listed` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`boolean`\> | Whether LUNA lists this id once read: an installed Add On whose manifest entry declares `"presets"`, or an id with user presets on disk (fact 293). Commands on an id it does not list fail with `uasrv.invalid_object`. | - |
| <a id="path"></a> `path` | `readonly` | `string` | Engine path of this object, for example `/sessions/<uid>/tracks/<id>`. | [`Node`](Node.md).[`path`](Node.md#path) |
| <a id="userroot"></a> `userRoot` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string`\> | The folder holding its user presets, on this computer. | - |

## Accessors

### disposed

#### Get Signature

```ts
get disposed(): boolean;
```

True once the engine removed this node or its owner was disposed. A disposed object's
props stop updating and its commands reject with [Disposed](Disposed.md).

##### Returns

`boolean`

#### Inherited from

[`Node`](Node.md).[`disposed`](Node.md#disposed)

***

### id

#### Get Signature

```ts
get id(): string;
```

Last path segment: the uid or name the engine addresses this node by.

##### Returns

`string`

#### Inherited from

[`Node`](Node.md).[`id`](Node.md#id)

## Methods

### command()

```ts
command<R>(name, payload?): Promise<R>;
```

Invoke any command on this node by name. Prefer a typed method when one exists.

#### Type Parameters

| Type Parameter | Default type |
| ------ | ------ |
| `R` | `unknown` |

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `payload?` | `unknown` |

#### Returns

`Promise`\<`R`\>

#### Inherited from

[`Node`](Node.md).[`command`](Node.md#command)

***

### commandEnabled()

```ts
commandEnabled(command): Prop<boolean>;
```

Whether LUNA would take `command` on this node now (`<command>/enabled`, fact 234), as
LUNA greys out its own menu items: `false` for `paste` with nothing copied, for example.
Follows LUNA from the first call until this node is disposed. `undefined` until read, and
for a command that publishes no enabled state (most are always enabled).

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `command` | `string` |

#### Returns

[`Prop`](../interfaces/Prop.md)\<`boolean`\>

#### Example

```ts
const canPaste = session.context.commandEnabled('paste');
canPaste.onChange(() => (pasteButton.disabled = canPaste.value === false));
```

#### Inherited from

[`Node`](Node.md).[`commandEnabled`](Node.md#commandenabled)

***

### delete()

```ts
delete(uid): Promise<void>;
```

Delete a user preset. Factory presets can't be deleted (`uasrv.read_only`).

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `uid` | `string` |

#### Returns

`Promise`\<`void`\>

***

### deleteFolder()

```ts
deleteFolder(folder): Promise<void>;
```

Delete a folder of user presets, and every preset in it.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `folder` | `string` |

#### Returns

`Promise`\<`void`\>

***

### export()

```ts
export<T>(uids?): Promise<AddOnPresetData<T>[]>;
```

Presets with their data, for the Add On to save to a file or share: the ones in `uids`,
or every one, factory presets included. Nothing is written to disk.

#### Type Parameters

| Type Parameter | Default type |
| ------ | ------ |
| `T` | `unknown` |

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `uids?` | readonly `string`[] |

#### Returns

`Promise`\<[`AddOnPresetData`](../interfaces/AddOnPresetData.md)\<`T`\>[]\>

#### Example

```ts
const all = await presets.export();
download(JSON.stringify({ presets: all.filter((p) => !p.factory) }));
```

***

### import()

```ts
import(presets, options): Promise<AddOnPresetInfo[]>;
```

Add presets as new user presets, each with a new uid: for presets the user brought in
from a file or from another computer. All are checked before any is written.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `presets` | readonly [`AddOnPresetImport`](../interfaces/AddOnPresetImport.md)[] |
| `options` | \{ `folder?`: `string`; \} |
| `options.folder?` | `string` |

#### Returns

`Promise`\<[`AddOnPresetInfo`](../interfaces/AddOnPresetInfo.md)[]\>

#### Example

```ts
const added = await presets.import(JSON.parse(text).presets, { folder: 'Imported' });
```

***

### load()

```ts
load(options?): Promise<void>;
```

Fetch this node's properties (and child names) once. Later calls return the same promise,
until it rejects: a call after a failed fetch fetches again.
Pushes keep the cells current afterwards as long as an ancestor is watched.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options?` | [`GetOptions`](../interfaces/GetOptions.md) |

#### Returns

`Promise`\<`void`\>

#### Inherited from

[`Node`](Node.md).[`load`](Node.md#load)

***

### loadPreset()

```ts
loadPreset<T>(uid): Promise<AddOnPresetData<T>>;
```

A preset's data, user or factory. Nothing is applied: the Add On applies it.

#### Type Parameters

| Type Parameter | Default type |
| ------ | ------ |
| `T` | `unknown` |

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `uid` | `string` |

#### Returns

`Promise`\<[`AddOnPresetData`](../interfaces/AddOnPresetData.md)\<`T`\>\>

#### Example

```ts
const { data, addOnVersion } = await presets.loadPreset<MySettings>(uid);
```

***

### move()

```ts
move(uid, folder): Promise<AddOnPresetInfo>;
```

Move a user preset to `folder` (`"A/B"`, made when missing; `''` for the top).

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `uid` | `string` |
| `folder` | `string` |

#### Returns

`Promise`\<[`AddOnPresetInfo`](../interfaces/AddOnPresetInfo.md)\>

***

### newFolder()

```ts
newFolder(name, parent?): Promise<void>;
```

Make a folder of user presets, in `parent` (`"A/B"`) or at the top.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `parent?` | `string` |

#### Returns

`Promise`\<`void`\>

***

### onDispose()

```ts
onDispose(listener): Unsubscribe;
```

Called once when this object is disposed. Returns an unsubscribe.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `listener` | () => `void` |

#### Returns

[`Unsubscribe`](../type-aliases/Unsubscribe.md)

#### Example

```ts
track.onDispose(() => row.remove());
```

#### Inherited from

[`Node`](Node.md).[`onDispose`](Node.md#ondispose)

***

### property()

```ts
property<T>(name): WritableProp<T>;
```

Any property of this node by its engine name, for properties the typed surface does not
cover yet. Prefer a typed member when one exists.

#### Type Parameters

| Type Parameter | Default type |
| ------ | ------ |
| `T` | `unknown` |

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |

#### Returns

[`WritableProp`](../interfaces/WritableProp.md)\<`T`\>

#### Example

```ts
track.property<number>('latency_override').value
await track.property<string>('comments').set('take 3')
```

#### Inherited from

[`Node`](Node.md).[`property`](Node.md#property)

***

### read()

```ts
read(): Promise<AddOnPresetInfo[]>;
```

Every preset, user and factory, read now: for a one-off listing without [watch](#watch).

#### Returns

`Promise`\<[`AddOnPresetInfo`](../interfaces/AddOnPresetInfo.md)[]\>

#### Example

```ts
const all = await presets.read();
const mine = all.filter((p) => !p.factory);
```

***

### reload()

```ts
reload(options?): Promise<void>;
```

Fetch again, ignoring the once-only cache of [load](Node.md#load).

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options?` | [`GetOptions`](../interfaces/GetOptions.md) |

#### Returns

`Promise`\<`void`\>

#### Inherited from

[`Node`](Node.md).[`reload`](Node.md#reload)

***

### rename()

```ts
rename(uid, name): Promise<AddOnPresetInfo>;
```

Rename a user preset. A name already used in its folder gets a number.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `uid` | `string` |
| `name` | `string` |

#### Returns

`Promise`\<[`AddOnPresetInfo`](../interfaces/AddOnPresetInfo.md)\>

***

### renameFolder()

```ts
renameFolder(folder, name): Promise<void>;
```

Rename a folder of user presets. Its presets keep their uids.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `folder` | `string` |
| `name` | `string` |

#### Returns

`Promise`\<`void`\>

***

### save()

```ts
save(
   name, 
   data, 
options): Promise<AddOnPresetInfo>;
```

Save `data` (any JSON value, at most 1 MB as JSON) as a new user preset. A name already
used in the folder gets a number: `Warm 1`. `folder` (`"A/B"`) is made when missing.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `data` | `unknown` |
| `options` | \{ `addOnVersion?`: `string`; `folder?`: `string`; \} |
| `options.addOnVersion?` | `string` |
| `options.folder?` | `string` |

#### Returns

`Promise`\<[`AddOnPresetInfo`](../interfaces/AddOnPresetInfo.md)\>

#### Example

```ts
const saved = await presets.save('Warm', { drive: 3 }, { folder: 'Guitar', addOnVersion: '1.2.0' });
```

***

### update()

```ts
update(
   uid, 
   data, 
options): Promise<AddOnPresetInfo>;
```

Replace a user preset's data, keeping its name, folder and uid. Its version goes up by one.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `uid` | `string` |
| `data` | `unknown` |
| `options` | \{ `addOnVersion?`: `string`; \} |
| `options.addOnVersion?` | `string` |

#### Returns

`Promise`\<[`AddOnPresetInfo`](../interfaces/AddOnPresetInfo.md)\>

#### Example

```ts
await presets.update(preset.uid, { drive: 4 });
```

***

### watch()

```ts
watch(): object;
```

Follow this Add On's presets: [list](#list) and the props update as presets are saved,
renamed or removed, by this page or anyone else. Call `release` when done.

#### Returns

`object`

| Name | Type |
| ------ | ------ |
| `ready` | `Promise`\<`void`\> |
| `release` | [`Unsubscribe`](../type-aliases/Unsubscribe.md) |

#### Example

```ts
const { ready, release } = presets.watch();
await ready;
```

#### Overrides

[`Node`](Node.md).[`watch`](Node.md#watch)
