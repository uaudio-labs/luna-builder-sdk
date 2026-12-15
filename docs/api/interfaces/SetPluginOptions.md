# Interface: SetPluginOptions

Options for [Effect.setPlugin](../classes/Effect.md#setplugin) and [Channel.insert](../classes/Channel.md#insert).

## Extended by

- [`InsertOptions`](InsertOptions.md)

## Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="pluginname"></a> `pluginName?` | `string` | The plugin's name, stored with the slot. Default: its name in `luna.plugins`, as LUNA's own loads store it (fact 265). |
| <a id="presetname"></a> `presetName?` | `string` | A label for the effect; LUNA replaces it with the preset's own name when `presetUid` is given (fact 99). |
| <a id="presetuid"></a> `presetUid?` | `string` | A preset uid from `luna.presets.find()` to load in the same undo step (fact 99). |
| <a id="timeoutms"></a> `timeoutMs?` | `number` | How long to wait, in ms. Default 10 000. |
| <a id="wait"></a> `wait?` | `boolean` | Wait until the plugin has loaded or failed. Default `true`, and `false` inside a batch transaction. |
