# Interface: PluginInsert

One plugin for [Session.insertPlugins](../classes/Session.md#insertplugins).

## Extends

- `Omit`\<[`SetPluginOptions`](SetPluginOptions.md), `"wait"` \| `"timeoutMs"`\>

## Properties

| Property | Type | Description | Inherited from |
| ------ | ------ | ------ | ------ |
| <a id="channel"></a> `channel` | [`Channel`](../classes/Channel.md) | The track or bus to insert on. | - |
| <a id="pluginid"></a> `pluginId` | `string` | The plugin to load. | - |
| <a id="pluginname"></a> `pluginName?` | `string` | The plugin's name, stored with the slot. Default: its name in `luna.plugins`, as LUNA's own loads store it (fact 265). | [`InsertOptions`](InsertOptions.md).[`pluginName`](InsertOptions.md#pluginname) |
| <a id="presetname"></a> `presetName?` | `string` | A label for the effect; LUNA replaces it with the preset's own name when `presetUid` is given (fact 99). | [`InsertOptions`](InsertOptions.md).[`presetName`](InsertOptions.md#presetname) |
| <a id="presetuid"></a> `presetUid?` | `string` | A preset uid from `luna.presets.find()` to load in the same undo step (fact 99). | [`InsertOptions`](InsertOptions.md).[`presetUid`](InsertOptions.md#presetuid) |
| <a id="slot"></a> `slot?` | `string` | The slot, such as `effect_2`. Default: the channel's first empty effect slot not taken by an earlier entry. | - |
