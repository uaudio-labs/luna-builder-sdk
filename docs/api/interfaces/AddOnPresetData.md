# Interface: AddOnPresetData\<T\>

A preset with its data, from [AddOnPresets.loadPreset](../classes/AddOnPresets.md#loadpreset) or [AddOnPresets.export](../classes/AddOnPresets.md#export).

## Extends

- [`AddOnPresetInfo`](AddOnPresetInfo.md)

## Type Parameters

| Type Parameter | Default type |
| ------ | ------ |
| `T` | `unknown` |

## Properties

| Property | Type | Description | Inherited from |
| ------ | ------ | ------ | ------ |
| <a id="addonversion"></a> `addOnVersion` | `string` | The Add On version that saved it, as given to `save`; `''` when none was. | - |
| <a id="data"></a> `data` | `T` | - | - |
| <a id="factory"></a> `factory` | `boolean` | A factory preset: it came with the Add On and can't be changed. | [`AddOnPresetInfo`](AddOnPresetInfo.md).[`factory`](AddOnPresetInfo.md#factory) |
| <a id="folder"></a> `folder` | `string` | Its folder inside the Add On's user or factory presets, as `"A/B"`; `''` for the top. | [`AddOnPresetInfo`](AddOnPresetInfo.md).[`folder`](AddOnPresetInfo.md#folder) |
| <a id="name"></a> `name` | `string` | - | [`AddOnPresetInfo`](AddOnPresetInfo.md).[`name`](AddOnPresetInfo.md#name) |
| <a id="uid"></a> `uid` | `string` | - | [`AddOnPresetInfo`](AddOnPresetInfo.md).[`uid`](AddOnPresetInfo.md#uid) |
| <a id="version"></a> `version` | `number` | 1 when saved, one more each time [AddOnPresets.update](../classes/AddOnPresets.md#update) replaces its data. | [`AddOnPresetInfo`](AddOnPresetInfo.md).[`version`](AddOnPresetInfo.md#version) |
