# Interface: MockPluginMeter

One meter of a mock plugin, for [MockEngine.addPlugin](../classes/MockEngine.md#addplugin). LUNA lists it at
`<slot>/meters/<id>` while the plugin is loaded there (fact 288). `level` defaults to zeros,
one per stream.

## Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="id"></a> `id` | `string` | - |
| <a id="level"></a> `level?` | `number`[] | - |
| <a id="name"></a> `name?` | `string` | Display name; defaults to the id. |
| <a id="numstreams"></a> `numStreams?` | `number` | - |
| <a id="units"></a> `units?` | `string` | - |
