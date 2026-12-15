# Interface: DuplicateOptions

Options for [Channel.duplicate](../classes/Channel.md#duplicate).

## Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="after"></a> `after?` | `string` \| [`Channel`](../classes/Channel.md) | The track or bus (or its uid) to put the copy right after. Default: right after this one. |
| <a id="includecontent"></a> `includeContent?` | `boolean` | Copy clips and automation too. Default true; false copies routing, plugins and I/O only. |
| <a id="timeoutms"></a> `timeoutMs?` | `number` | How long to wait for the copy to be listed. |
