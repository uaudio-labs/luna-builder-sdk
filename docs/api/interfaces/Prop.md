# Interface: Prop\<T\>

A readable, observable value. `value` is `undefined` until the first load or push.

`value` moves the moment a push or write lands; `onChange` listeners run later, once per
animation frame (they are coalesced). So for a moment `value` can already hold the new state
while no listener has run. Code that reads `value` on its own schedule, such as a
`requestAnimationFrame` loop, must not assume a listener has prepared for the new value: work
out what it needs from the values it reads, in the same frame.

## Example

```ts
// A playhead loop: notice Play from the value itself, not from a playing.onChange listener.
let playStart;
function frame(now) {
  const playing = session.transport.playing.value === true;
  if (playing && playStart === undefined) playStart = now;
  if (!playing) playStart = undefined;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
```

## Extended by

- [`WritableProp`](WritableProp.md)
- [`List`](List.md)

## Type Parameters

| Type Parameter |
| ------ |
| `T` |

## Properties

| Property | Modifier | Type |
| ------ | ------ | ------ |
| <a id="value"></a> `value` | `readonly` | `T` \| `undefined` |

## Methods

### onChange()

```ts
onChange(listener): Unsubscribe;
```

Call `listener` (no arguments; read `value`) when the value moves. Runs at the next
animation frame, after `value` has already changed; several changes in one frame call it
once. Returns the function that stops it.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `listener` | () => `void` |

#### Returns

[`Unsubscribe`](../type-aliases/Unsubscribe.md)

#### Example

```ts
const stop = track.name.onChange(() => (label.textContent = track.name.value ?? ''));
```
