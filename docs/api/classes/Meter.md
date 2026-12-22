# Class: Meter

## Extends

- [`Node`](Node.md)

## Properties

| Property | Modifier | Type | Default value | Description | Inherited from |
| ------ | ------ | ------ | ------ | ------ | ------ |
| <a id="client"></a> `client` | `readonly` | [`Client`](Client.md) | `undefined` | - | [`Node`](Node.md).[`client`](Node.md#client) |
| <a id="clip"></a> `clip` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`number`[]\> | `undefined` | Clip indicator per stream (0/1). | - |
| <a id="enabled"></a> `enabled` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`boolean`\> | `undefined` | - | - |
| <a id="level"></a> `level` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`number`[]\> | `undefined` | Current level per stream: 0..1 for a track or bus, the plugin's raw number for a plugin meter (fact 288). | - |
| <a id="name"></a> `name` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string`\> | `undefined` | Display name from the engine (`'Input Meter'`). | - |
| <a id="numstreams"></a> `numStreams` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`number`\> | `undefined` | - | - |
| <a id="path"></a> `path` | `readonly` | `string` | `undefined` | Engine path of this object, for example `/sessions/<uid>/tracks/<id>`. | [`Node`](Node.md).[`path`](Node.md#path) |
| <a id="peak"></a> `peak` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`number`[]\> | `undefined` | Held peak per stream: 0..1 for a track or bus, the plugin's raw number for a plugin meter. | - |
| <a id="units"></a> `units` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string`\> | `undefined` | Units text; often `''`. | - |
| <a id="read_lease_ms"></a> `READ_LEASE_MS` | `readonly` | `2000` | `2000` | How long reading a meter's `level`, `peak` or `clip` keeps it subscribed with no listener, in milliseconds. Each read extends it. | - |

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

***

### max

#### Get Signature

```ts
get max(): number;
```

The highest current level across streams: one number for a single bar. 0..1 for a track
or bus.

##### Example

```ts
track.meter.onChange(() => (bar.style.height = `${track.meter.max * 100}%`));
```

##### Returns

`number`

***

### streams

#### Get Signature

```ts
get streams(): number;
```

Streams metered: `num_streams` once read, else the length of the level array, at least 1.

##### Returns

`number`

***

### value

#### Get Signature

```ts
get value(): number | undefined;
```

Stream 0's level as the engine sends it: LUNA's 0..1 taper for a track or bus (the left
channel of a stereo one; use [max](#max) there), the plugin's own raw number for a plugin
meter (fact 288). `undefined` until known. Reading it leases the meter, as `max` does. A
plugin meter with more than one stream has the others in `level.value`.

##### Example

```ts
const cents = slot.meters.get('devcents');
cents.onChange(() => (label.textContent = `${cents.value?.toFixed(1)} cents`));
```

##### Returns

`number` \| `undefined`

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

### onChange()

```ts
onChange(listener): Unsubscribe;
```

Called on every meter push while subscribed.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `listener` | () => `void` |

#### Returns

[`Unsubscribe`](../type-aliases/Unsubscribe.md)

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

### watch()

```ts
watch(options): object;
```

Subscribe to this node so its props follow engine pushes, and load it. Nodes under a
session that called `ready()` are already covered; use this for nodes outside a session
(for example `luna.gui.main`, `luna.preferences`). Call `release` when done.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options` | \{ `recursive?`: `boolean`; \} |
| `options.recursive?` | `boolean` |

#### Returns

`object`

| Name | Type |
| ------ | ------ |
| `ready` | `Promise`\<`void`\> |
| `release` | [`Unsubscribe`](../type-aliases/Unsubscribe.md) |

#### Inherited from

[`Node`](Node.md).[`watch`](Node.md#watch)
