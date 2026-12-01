# Interface: BounceMainOptions

Options for [Session.bounceMain](../classes/Session.md#bouncemain).

## Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="name"></a> `name?` | `string` | The render's name. Default `'Main'`. |
| <a id="outputpath"></a> `outputPath` | `string` | Absolute path of the WAV file to write. |
| <a id="range"></a> `range?` | `object` | Absolute ticks to render. Without it, the timeline selection (LUNA renders the whole session when there is none). |
| `range.startTick` | `number` | - |
| `range.stopTick` | `number` | - |
| <a id="realtime"></a> `realTime?` | `boolean` | Render in real time instead of offline. |
