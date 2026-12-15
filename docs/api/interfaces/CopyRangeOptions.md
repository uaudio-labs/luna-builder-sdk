# Interface: CopyRangeOptions

Where [CompiledClip.copyRange](../classes/CompiledClip.md#copyrange) puts the copy.

## Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="playlistuid"></a> `playlistUid?` | `string` | The playlist (lane) that gets the copy, instead of `trackUid`. |
| <a id="totick"></a> `toTick` | `number` | Timeline tick the copy starts at. |
| <a id="trackuid"></a> `trackUid?` | `string` | The track whose active playlist gets the copy. Default: this segment's playlist. |
