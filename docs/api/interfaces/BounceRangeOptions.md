# Interface: BounceRangeOptions

Options for [Session.bounceRange](../classes/Session.md#bouncerange).

## Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="name"></a> `name?` | `string` | The new source's name. Default `'Bounce'`. |
| <a id="realtime"></a> `realTime?` | `boolean` | Render in real time instead of offline. |
| <a id="recordpoint"></a> `recordPoint?` | `"pre_effects"` \| `"post_effects"` \| `"post_pan"` | Where in the channel to take the audio. Default `'post_pan'`, as [Session.bounce](../classes/Session.md#bounce). |
| <a id="starttick"></a> `startTick` | `number` | Absolute ticks to render, start included. |
| <a id="stoptick"></a> `stopTick` | `number` | Absolute ticks, after `startTick`. The source is this range long. |
| <a id="timeoutms"></a> `timeoutMs?` | `number` | How long to wait for the workspace to list the new source after the render ends. Default 30 s. |
| <a id="track"></a> `track` | \| `string` \| \{ `id`: `string`; \} | The track or bus to render, or its uid. |
