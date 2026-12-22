# Interface: AddOnPresetInfo

A preset as the commands report it.

## Extended by

- [`AddOnPresetData`](AddOnPresetData.md)

## Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="factory"></a> `factory` | `boolean` | A factory preset: it came with the Add On and can't be changed. |
| <a id="folder"></a> `folder` | `string` | Its folder inside the Add On's user or factory presets, as `"A/B"`; `''` for the top. |
| <a id="name"></a> `name` | `string` | - |
| <a id="uid"></a> `uid` | `string` | - |
| <a id="version"></a> `version` | `number` | 1 when saved, one more each time [AddOnPresets.update](../classes/AddOnPresets.md#update) replaces its data. |
