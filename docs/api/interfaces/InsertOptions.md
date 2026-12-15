# Interface: InsertOptions

Options for [Channel.insert](../classes/Channel.md#insert): a slot, and the plugin options of [Effect.setPlugin](../classes/Effect.md#setplugin).

## Extends

- [`SetPluginOptions`](SetPluginOptions.md)

## Properties

| Property | Type | Description | Inherited from |
| ------ | ------ | ------ | ------ |
| <a id="pluginname"></a> `pluginName?` | `string` | The plugin's name, stored with the slot. Default: its name in `luna.plugins`, as LUNA's own loads store it (fact 265). | [`SetPluginOptions`](SetPluginOptions.md).[`pluginName`](SetPluginOptions.md#pluginname) |
| <a id="presetname"></a> `presetName?` | `string` | A label for the effect; LUNA replaces it with the preset's own name when `presetUid` is given (fact 99). | [`SetPluginOptions`](SetPluginOptions.md).[`presetName`](SetPluginOptions.md#presetname) |
| <a id="presetuid"></a> `presetUid?` | `string` | A preset uid from `luna.presets.find()` to load in the same undo step (fact 99). | [`SetPluginOptions`](SetPluginOptions.md).[`presetUid`](SetPluginOptions.md#presetuid) |
| <a id="slot"></a> `slot?` | `string` | The slot to load into, such as `effect_2`. Default: the first empty effect slot. | - |
| <a id="timeoutms"></a> `timeoutMs?` | `number` | How long to wait, in ms. Default 10 000. | [`SetPluginOptions`](SetPluginOptions.md).[`timeoutMs`](SetPluginOptions.md#timeoutms) |
| <a id="wait"></a> `wait?` | `boolean` | Wait until the plugin has loaded or failed. Default `true`, and `false` inside a batch transaction. | [`SetPluginOptions`](SetPluginOptions.md).[`wait`](SetPluginOptions.md#wait) |
