# ~~Class: PreferenceContext~~

The older name for one context of global storage, reached as
`luna.preferences.context(name)`. It reads and writes the same values as
`luna.storage.context(name)`, under `/preferences/<name>` (fact 232).

## Deprecated

Use `luna.storage.context(name)` ([GlobalStorageContext](GlobalStorageContext.md)), which also has
`remove(key)`. Values written either way are the same values.

## Example

```ts
// Before
const prefs = luna.preferences.context('com.example.my-add-on');
// Now
const store = luna.storage.context('com.example.my-add-on');
```

## Extends

- [`GlobalStorageContext`](GlobalStorageContext.md)

## Properties

| Property | Modifier | Type | Description | Inherited from |
| ------ | ------ | ------ | ------ | ------ |
| <a id="name"></a> ~~`name`~~ | `readonly` | `string` | The context's name, the `/preferences` context the values live in. | [`GlobalStorageContext`](GlobalStorageContext.md).[`name`](GlobalStorageContext.md#name) |

## Methods

### ~~get()~~

```ts
get<T>(key): Promise<T | undefined>;
```

The value stored under `key`, or `undefined` when there is none. LUNA reads a context
from disk only when a key in it is initialised (fact 232), so this initialises `key`
first; an existing value is kept.

#### Type Parameters

| Type Parameter | Default type |
| ------ | ------ |
| `T` | `unknown` |

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |

#### Returns

`Promise`\<`T` \| `undefined`\>

#### Example

```ts
const last = await store.get<string>('lastPreset');
```

#### Inherited from

[`GlobalStorageContext`](GlobalStorageContext.md).[`get`](GlobalStorageContext.md#get)

***

### ~~remove()~~

```ts
remove(key): Promise<void>;
```

Clear `key`, so [get](GlobalStorageContext.md#get) answers `undefined`. LUNA has no way to remove a key, so this
stores `null` (fact 267).

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |

#### Returns

`Promise`\<`void`\>

#### Example

```ts
await store.remove('lastPreset');
```

#### Inherited from

[`GlobalStorageContext`](GlobalStorageContext.md).[`remove`](GlobalStorageContext.md#remove)

***

### ~~set()~~

```ts
set(key, value): Promise<void>;
```

Store `value` (any JSON) under `key`, replacing what was there. LUNA writes it to disk at
once (fact 232). `undefined` and `null` clear it, as [remove](GlobalStorageContext.md#remove) does.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |
| `value` | `unknown` |

#### Returns

`Promise`\<`void`\>

#### Example

```ts
await store.set('lastPreset', preset.uid);
```

#### Inherited from

[`GlobalStorageContext`](GlobalStorageContext.md).[`set`](GlobalStorageContext.md#set)
