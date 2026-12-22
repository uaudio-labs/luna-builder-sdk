# Class: Track

## Extends

- [`Channel`](Channel.md)

## Properties

| Property | Modifier | Type | Description | Inherited from |
| ------ | ------ | ------ | ------ | ------ |
| <a id="automationmode"></a> `automationMode` | `readonly` | [`Prop`](../interfaces/Prop.md)\<[`AutomationMode`](../type-aliases/AutomationMode.md)\> | - | [`Channel`](Channel.md).[`automationMode`](Channel.md#automationmode) |
| <a id="client"></a> `client` | `readonly` | [`Client`](Client.md) | - | [`Channel`](Channel.md).[`client`](Channel.md#client) |
| <a id="color"></a> `color` | `readonly` | [`WritableProp`](../interfaces/WritableProp.md)\<`number`\> | ARGB packed integer as the engine stores it. | [`Channel`](Channel.md).[`color`](Channel.md#color) |
| <a id="comments"></a> `comments` | `readonly` | [`WritableProp`](../interfaces/WritableProp.md)\<`string`\> | - | [`Channel`](Channel.md).[`comments`](Channel.md#comments) |
| <a id="controls"></a> `controls` | `readonly` | [`Controls`](Controls.md) | Strip-level controls (`solo`, trims, preamp). | [`Channel`](Channel.md).[`controls`](Channel.md#controls) |
| <a id="effects"></a> `effects` | `readonly` | [`Collection`](Collection.md)\<[`Effect`](Effect.md)\> | All insert slots, including `console` and `sidechain_filter`. See [effectSlots](Channel.md#effectslots). | [`Channel`](Channel.md).[`effects`](Channel.md#effects) |
| <a id="enabled"></a> `enabled` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`boolean`\> | - | [`Channel`](Channel.md).[`enabled`](Channel.md#enabled) |
| <a id="folderuid"></a> `folderUid` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string` \| `null`\> | - | [`Channel`](Channel.md).[`folderUid`](Channel.md#folderuid) |
| <a id="frozen"></a> `frozen` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`boolean`\> | - | [`Channel`](Channel.md).[`frozen`](Channel.md#frozen) |
| <a id="haspreamp"></a> `hasPreamp` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`boolean`\> | - | - |
| <a id="inputdesc"></a> `inputDesc` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`unknown`\> | Description of the assigned input. | - |
| <a id="inputerror"></a> `inputError` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string` \| `null`\> | Why the track's audio input cannot be used, as LUNA's error code, or `null` when it is fine (`input_connection_error`; LUNA reports `''` then, fact 247). A "ready to record?" check reads it with [midiInputError](#midiinputerror). **Example** `const problems = session.tracks.items.filter((t) => t.recordEnabled.value && (t.inputError.value || t.midiInputError.value));` | - |
| <a id="inputmonitor"></a> `inputMonitor` | `readonly` | [`WritableProp`](../interfaces/WritableProp.md)\<`boolean`\> | The track's input monitor switch (`input_monitor`). LUNA can monitor the input while this is off, for example auto-monitoring an armed track; read `inputMonitoring` for what is happening now. Turning it on rejects with `uasrv.invalid_value` while the record mute preference is on and no Apollo is active (fact 88). **Example** `await t.inputMonitor.set(true); t.inputMonitor.onChange(() => console.log('switch', t.inputMonitor.value));` | - |
| <a id="inputmonitoring"></a> `inputMonitoring` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`boolean`\> | Whether LUNA is monitoring this track's input right now (`input_monitor_state`, read-only). It can be true while `inputMonitor` is false: an armed track is monitored while stopped or punched in (fact 88). **Example** `t.inputMonitoring.onChange(() => led.classList.toggle('on', t.inputMonitoring.value === true));` | - |
| <a id="inputnodeuid"></a> `inputNodeUid` | `readonly` | [`WritableProp`](../interfaces/WritableProp.md)\<`string` \| `null`\> | - | - |
| <a id="instrumentdetermined"></a> `instrumentDetermined` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string` \| `null`\> | The instrument LUNA detected on this track (`instrument_determined`), e.g. `"Electric Guitar"`, or `null` (fact 233). Read-only here: it is LUNA's analysis result. **Example** `label.textContent = track.instrumentDetermined.value ?? '';` | - |
| <a id="iotype"></a> `ioType` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string`\> | - | - |
| <a id="main"></a> `main` | `readonly` | [`Output`](Output.md) | The `main` output, always present. | [`Channel`](Channel.md).[`main`](Channel.md#main) |
| <a id="midiinputerror"></a> `midiInputError` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string` \| `null`\> | The same for the track's MIDI input (`midi_input_connection_error`, fact 247). | - |
| <a id="midiinputsource"></a> `midiInputSource` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string` \| `null`\> | The MIDI input source the track records from (`midi_input_source`), or `null` when none is chosen, as on a new instrument track (fact 247). **Example** `label.textContent = t.midiInputSource.value ?? 'No MIDI input';` | - |
| <a id="midioutputs"></a> `midiOutputs` | `readonly` | [`MidiOutputs`](MidiOutputs.md) | Where this track sends its MIDI (facts 219-220). `await track.midiOutputs.load()` once. **Example** `await track.midiOutputs.set([{ track: synth, channel: 0 }]);` | - |
| <a id="name"></a> `name` | `readonly` | [`WritableProp`](../interfaces/WritableProp.md)\<`string`\> | - | [`Channel`](Channel.md).[`name`](Channel.md#name) |
| <a id="namemodified"></a> `nameModified` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`boolean`\> | True once the name was set as the user's own (LUNA's rename, or [rename](Channel.md#rename)): a track preset loaded later keeps it (facts 165, 269). `name.set` leaves it as it is. | [`Channel`](Channel.md).[`nameModified`](Channel.md#namemodified) |
| <a id="order"></a> `order` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`number`\> | - | [`Channel`](Channel.md).[`order`](Channel.md#order) |
| <a id="outputs"></a> `outputs` | `readonly` | [`Collection`](Collection.md)\<[`Output`](Output.md)\> | - | [`Channel`](Channel.md).[`outputs`](Channel.md#outputs) |
| <a id="path"></a> `path` | `readonly` | `string` | Engine path of this object, for example `/sessions/<uid>/tracks/<id>`. | [`Channel`](Channel.md).[`path`](Channel.md#path) |
| <a id="playlistuid"></a> `playlistUid` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string`\> | Uid of the active playlist; the playlist object lives under `session.playlists`. | - |
| <a id="postrecordcommands"></a> `postRecordCommands` | `readonly` | [`WritableProp`](../interfaces/WritableProp.md)\<(`"extract_chords"` \| `"extract_lyrics"`)[]\> | What LUNA runs on each audio take this track records, once the take lands (fact 233): `extract_lyrics` transcribes it into `session.lyrics`, `extract_chords` detects its chords. LUNA keeps the list while the session is open, not in the session file: set it again after reopening. `[]` runs nothing. **Example** `await track.postRecordCommands.set(['extract_lyrics']);` | - |
| <a id="presetname"></a> `presetName` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string` \| `null`\> | That preset's name, or null. | [`Channel`](Channel.md).[`presetName`](Channel.md#presetname) |
| <a id="presetuid"></a> `presetUid` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string` \| `null`\> | The uid of the track preset (or, on a track, instrument plugin preset) the channel was made from or last had applied, or null (facts 132, 169). | [`Channel`](Channel.md).[`presetUid`](Channel.md#presetuid) |
| <a id="recordenabled"></a> `recordEnabled` | `readonly` | [`WritableProp`](../interfaces/WritableProp.md)\<`boolean`\> | - | - |
| <a id="recordmute"></a> `recordMute` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`boolean`\> | - | - |
| <a id="sessionuid"></a> `sessionUid` | `readonly` | `string` | Uid of the owning session, for session-level commands that name this channel. | [`Channel`](Channel.md).[`sessionUid`](Channel.md#sessionuid) |
| <a id="stemformat"></a> `stemFormat` | `readonly` | [`Prop`](../interfaces/Prop.md)\<[`StemFormat`](../type-aliases/StemFormat.md)\> | - | [`Channel`](Channel.md).[`stemFormat`](Channel.md#stemformat) |
| <a id="supportsautogain"></a> `supportsAutoGain` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`boolean`\> | Whether Auto Gain can run on this track's input (`supports_auto_gain`, read-only): true for an input on hardware whose preamp LUNA can set. LUNA works it out after the input changes, so it can arrive a moment later (fact 194). **Example** `button.disabled = track.supportsAutoGain.value !== true;` | - |
| <a id="tracktype"></a> `trackType` | `readonly` | [`Prop`](../interfaces/Prop.md)\<[`TrackType`](../type-aliases/TrackType.md)\> | - | - |
| <a id="uid"></a> `uid` | `readonly` | [`Prop`](../interfaces/Prop.md)\<`string`\> | - | [`Channel`](Channel.md).[`uid`](Channel.md#uid) |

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

[`Channel`](Channel.md).[`disposed`](Channel.md#disposed)

***

### effectSlots

#### Get Signature

```ts
get effectSlots(): Effect[];
```

The user-facing `effect_0`..`effect_N` slots in order.

##### Returns

[`Effect`](Effect.md)[]

#### Inherited from

[`Channel`](Channel.md).[`effectSlots`](Channel.md#effectslots)

***

### gain

#### Get Signature

```ts
get gain(): Control;
```

Main output gain.

##### Returns

[`Control`](Control.md)

#### Inherited from

[`Channel`](Channel.md).[`gain`](Channel.md#gain)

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

[`Channel`](Channel.md).[`id`](Channel.md#id)

***

### loadedEffects

#### Get Signature

```ts
get loadedEffects(): Effect[];
```

Effect slots that hold a plugin.

##### Returns

[`Effect`](Effect.md)[]

#### Inherited from

[`Channel`](Channel.md).[`loadedEffects`](Channel.md#loadedeffects)

***

### meter

#### Get Signature

```ts
get meter(): Meter;
```

Main output level meter.

##### Returns

[`Meter`](Meter.md)

#### Inherited from

[`Channel`](Channel.md).[`meter`](Channel.md#meter)

***

### mute

#### Get Signature

```ts
get mute(): Control;
```

Main output mute.

##### Returns

[`Control`](Control.md)

#### Inherited from

[`Channel`](Channel.md).[`mute`](Channel.md#mute)

***

### pan

#### Get Signature

```ts
get pan(): Control;
```

Main output pan.

##### Returns

[`Control`](Control.md)

#### Inherited from

[`Channel`](Channel.md).[`pan`](Channel.md#pan)

***

### solo

#### Get Signature

```ts
get solo(): Control;
```

Solo, a strip-level control (`controls/solo`), unlike mute, which is on the main output.
Every track and bus has one, the master and the cue buses included (fact 268).

##### Example

```ts
await channel.loadStrip();
channel.solo.on;              // a track or a bus alike
await channel.solo.toggle();
```

##### Returns

[`Control`](Control.md)

#### Inherited from

[`Channel`](Channel.md).[`solo`](Channel.md#solo)

***

### soloSafe

#### Get Signature

```ts
get soloSafe(): Control | undefined;
```

Solo safe (`controls/solo_safe`), which keeps the channel playing while others are soloed,
or `undefined` where the channel has none. Every bus has one, and so do audio, instrument
and multi-output tracks; LUNA's click and count-in tracks have it on. Video and MIDI matrix
tracks have none (fact 268). Known once [controls](Channel.md#controls) has loaded ([loadStrip](Channel.md#loadstrip)
loads it); `undefined` before then.

##### Example

```ts
await channel.loadStrip();
channel.soloSafe?.on;
```

##### Returns

[`Control`](Control.md) \| `undefined`

#### Inherited from

[`Channel`](Channel.md).[`soloSafe`](Channel.md#solosafe)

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

[`Channel`](Channel.md).[`command`](Channel.md#command)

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

[`Channel`](Channel.md).[`commandEnabled`](Channel.md#commandenabled)

***

### delete()

```ts
delete(): Promise<void>;
```

Delete this track.

#### Returns

`Promise`\<`void`\>

#### Example

```ts
await track.delete();
```

#### Overrides

[`Channel`](Channel.md).[`delete`](Channel.md#delete)

***

### duplicate()

```ts
duplicate(options): Promise<Track>;
```

Duplicate this track; see [Channel.duplicate](Channel.md#duplicate) (fact 166).

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options` | [`DuplicateOptions`](../interfaces/DuplicateOptions.md) |

#### Returns

`Promise`\<`Track`\>

#### Example

```ts
const copy = await track.duplicate({ includeContent: false, after: otherTrack });
copy.trackType.value; // the same as track's
```

#### Overrides

[`Channel`](Channel.md).[`duplicate`](Channel.md#duplicate)

***

### insert()

```ts
insert(pluginId, slotOrOptions?): Promise<Effect | undefined>;
```

Load a plugin into the first empty effect slot (or a named slot) and resolve to the slot,
once the plugin has loaded and its parameters are published (see [Effect.setPlugin](Effect.md#setplugin) for `wait`, `timeoutMs` and the
preset options). `undefined` when there is no empty slot or no slot of that name.

Inside a batch [Session.transaction](Session.md#transaction) it resolves on LUNA's reply without waiting,
and the slot still reads empty until the commit (fact 74): a second `insert()` on the same
channel in that batch would pick the same slot. Name the slots, or use
[Session.insertPlugins](Session.md#insertplugins), which places and waits for several at once.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `pluginId` | `string` |
| `slotOrOptions?` | `string` \| [`InsertOptions`](../interfaces/InsertOptions.md) |

#### Returns

`Promise`\<[`Effect`](Effect.md) \| `undefined`\>

#### Example

```ts
const slot = await track.insert('com.uaudio.uadx.1176');
await track.insert('uaudio_qi', { slot: 'effect_2', presetUid });
```

#### Inherited from

[`Channel`](Channel.md).[`insert`](Channel.md#insert)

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

[`Channel`](Channel.md).[`load`](Channel.md#load)

***

### loadPreset()

```ts
loadPreset(preset): Promise<void>;
```

Apply a preset to this track in one undo step, as LUNA's track header PRESETS > Assign
does (fact 132). A track preset replaces the track's plugins, sends and mixer settings; an
instrument plugin's preset replaces the instrument only, and needs an instrument track. The
track takes the preset's name unless it was renamed in LUNA; a name set with `name.set`
does not count, and is replaced; use [rename](Channel.md#rename) for a name that stays. `presetUid` follows.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `preset` | `string` \| `Pick`\<[`PresetRow`](../interfaces/PresetRow.md), `"uid"`\> |

#### Returns

`Promise`\<`void`\>

#### Example

```ts
await track.loadPreset(sel.presets.items[0]);
track.presetName.value; // that preset's name
```

#### Overrides

[`Channel`](Channel.md).[`loadPreset`](Channel.md#loadpreset)

***

### loadStrip()

```ts
loadStrip(): Promise<void>;
```

Load this strip's properties, its strip-level [controls](Channel.md#controls) (solo, solo safe, trims),
the main output's controls, and its destinations, so the fader, pan, mute and solo are
readable and `main.assigned` and `main.destination` are right when it resolves.

Inserts and sends are not loaded: a strip that shows them also needs
`await channel.effects.load()` (slots and their plugins) and `await channel.outputs.load()`
(the sends and cue outputs, each send's own controls with `send.controls.load()`). They are
left out because a mixer of many channels would otherwise read every slot and send of every
channel whether it shows them or not.

#### Returns

`Promise`\<`void`\>

#### Example

```ts
await Promise.all(session.channelsInOrder.map((c) => c.loadStrip()));
await Promise.all(session.channelsInOrder.map((c) => c.effects.load())); // only if inserts are shown
```

#### Inherited from

[`Channel`](Channel.md).[`loadStrip`](Channel.md#loadstrip)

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

[`Channel`](Channel.md).[`onDispose`](Channel.md#ondispose)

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

[`Channel`](Channel.md).[`property`](Channel.md#property)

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

[`Channel`](Channel.md).[`reload`](Channel.md#reload)

***

### rename()

```ts
rename(name): Promise<void>;
```

Rename the track or bus as LUNA's own rename does: the name is marked as the user's
([nameModified](Channel.md#namemodified)), so a track preset loaded later keeps it (facts 165, 269).
`name.set` renames without that mark, and the next [loadPreset](Channel.md#loadpreset) replaces the name.
Optimistic like `name.set`; [nameModified](Channel.md#namemodified) follows on LUNA's push.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |

#### Returns

`Promise`\<`void`\>

#### Example

```ts
await channel.rename('Lead Vocal');
await channel.loadPreset(preset); // still 'Lead Vocal'
```

#### Inherited from

[`Channel`](Channel.md).[`rename`](Channel.md#rename)

***

### setAutomationMode()

```ts
setAutomationMode(mode): Promise<unknown>;
```

Set this track's or bus's automation mode (`off | read | write | touch | latch`) in one
undo step. `set_automode_on_tracks` takes track and bus uids alike (fact 167);
[automationMode](Channel.md#automationmode) follows on LUNA's push.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `mode` | `"read"` \| `"off"` \| `"write"` \| `"touch"` \| `"latch"` |

#### Returns

`Promise`\<`unknown`\>

#### Example

```ts
await track.setAutomationMode('touch');
await session.master!.setAutomationMode('read');
```

#### Inherited from

[`Channel`](Channel.md).[`setAutomationMode`](Channel.md#setautomationmode)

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

[`Channel`](Channel.md).[`watch`](Channel.md#watch)
