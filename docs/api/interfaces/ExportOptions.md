# Interface: ExportOptions

## Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="name"></a> `name?` | `string` | The render's name. LUNA names the file after the session, not this (fact 252). |
| <a id="range"></a> ~~`range?`~~ | `object` | **Deprecated** LUNA's export renders the whole session whatever the selection (fact 252), so `exportMain()` rejects a range with `Luna.Unsupported`. Use [Session.bounceMain](../classes/Session.md#bouncemain). |
| `range.startTick` | `number` | - |
| `range.stopTick` | `number` | - |
| <a id="realtime"></a> `realTime?` | `boolean` | - |
