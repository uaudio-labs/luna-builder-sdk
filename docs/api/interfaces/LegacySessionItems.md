# Interface: LegacySessionItems

The Collection methods `luna.sessions.items` still carries from before 3.1.3, when it was the
Collection. Each is deprecated: use the same method on `luna.sessions`.

## Properties

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="items"></a> ~~`items`~~ | `readonly` | readonly [`Session`](../classes/Session.md)[] | **Deprecated** `luna.sessions.items` is the array itself. |
| <a id="value"></a> ~~`value`~~ | `readonly` | readonly [`Session`](../classes/Session.md)[] | **Deprecated** Use `luna.sessions.items`. |

## Methods

### ~~byId()~~

```ts
byId(id): Session | undefined;
```

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `id` | `string` |

#### Returns

[`Session`](../classes/Session.md) \| `undefined`

#### Deprecated

Use `luna.sessions.byId()`.

***

### ~~load()~~

```ts
load(): Promise<void>;
```

#### Returns

`Promise`\<`void`\>

#### Deprecated

Use `luna.sessions.ready()`, which loads the list.

***

### ~~member()~~

```ts
member(id): Session;
```

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `id` | `string` |

#### Returns

[`Session`](../classes/Session.md)

#### Deprecated

Use `luna.sessions.member()`.

***

### ~~membersReady()~~

```ts
membersReady(): Promise<void>;
```

#### Returns

`Promise`\<`void`\>

#### Deprecated

Use `luna.sessions.membersReady()`.

***

### ~~onAnyChange()~~

```ts
onAnyChange(listener, options?): Unsubscribe;
```

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `listener` | () => `void` |
| `options?` | \{ `props?`: readonly [`PropKey`](../type-aliases/PropKey.md)\<[`Session`](../classes/Session.md)\>[]; \} |
| `options.props?` | readonly [`PropKey`](../type-aliases/PropKey.md)\<[`Session`](../classes/Session.md)\>[] |

#### Returns

[`Unsubscribe`](../type-aliases/Unsubscribe.md)

#### Deprecated

Use `luna.sessions.onAnyChange()`.

***

### ~~onChange()~~

```ts
onChange(listener): Unsubscribe;
```

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `listener` | () => `void` |

#### Returns

[`Unsubscribe`](../type-aliases/Unsubscribe.md)

#### Deprecated

Use `luna.sessions.onChange()`.

***

### ~~reload()~~

```ts
reload(): Promise<void>;
```

#### Returns

`Promise`\<`void`\>

#### Deprecated

Use `luna.sessions.reloadList()`.

***

### ~~watch()~~

```ts
watch(options?): object;
```

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options?` | \{ `recursive?`: `boolean`; \} |
| `options.recursive?` | `boolean` |

#### Returns

`object`

| Name | Type |
| ------ | ------ |
| `ready` | `Promise`\<`void`\> |
| `release` | [`Unsubscribe`](../type-aliases/Unsubscribe.md) |

#### Deprecated

Use `luna.sessions.ready()`, which follows the list.
