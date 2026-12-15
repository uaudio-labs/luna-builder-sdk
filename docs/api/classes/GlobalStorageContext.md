# Class: GlobalStorageContext

One context of global storage: keys of JSON values under `/preferences/<name>`. Get one
with `luna.storage.context(name)`.

## Example

```ts
const store = luna.storage.context('com.example.my-add-on');
await store.set('lastTemplate', { uid: template.uid });
const last = await store.get<{ uid: string }>('lastTemplate');
await store.remove('lastTemplate');
```

## Extended by

- [`PreferenceContext`](PreferenceContext.md)

## Properties

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="name"></a> `name` | `readonly` | `string` | The context's name, the `/preferences` context the values live in. |

## Methods

### get()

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

***

### remove()

```ts
remove(key): Promise<void>;
```

Clear `key`, so [get](#get) answers `undefined`. LUNA has no way to remove a key, so this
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

***

### set()

```ts
set(key, value): Promise<void>;
```

Store `value` (any JSON) under `key`, replacing what was there. LUNA writes it to disk at
once (fact 232). `undefined` and `null` clear it, as [remove](#remove) does.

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
