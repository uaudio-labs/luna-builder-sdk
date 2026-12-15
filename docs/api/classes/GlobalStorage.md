# Class: GlobalStorage

`luna.storage`: global storage, JSON values kept on this computer across sessions, launches
and updates of the Add On (facts 232, 267). For data that belongs with a session, use
`session.storage`.

## Example

```ts
const store = luna.storage.context('com.example.my-add-on');
await store.set('theme', 'dark');
```

## Methods

### context()

```ts
context(name): GlobalStorageContext;
```

The context `name`: any name that is not empty and has no `/`. Contexts are shared, so
use your Add On's reverse-DNS id, or your id plus a suffix for each kind of data
(`com.example.my-add-on.presets`).

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |

#### Returns

[`GlobalStorageContext`](GlobalStorageContext.md)

#### Example

```ts
const store = luna.storage.context('com.example.my-add-on');
const presets = luna.storage.context('com.example.my-add-on.presets');
```
