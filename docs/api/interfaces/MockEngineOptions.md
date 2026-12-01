# Interface: MockEngineOptions

## Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="autogain"></a> `autoGain?` | `boolean` | Publish LUNA's Auto Gain service at `/auto_gain`. Default `true`; `false` models a LUNA whose Auto Gain feature is off, where the node does not exist (fact 191). |
| <a id="compiledclipfades"></a> `compiledClipFades?` | `boolean` | Publish `full_start`/`full_stop` and the `fade_in_*`/`fade_out_*` properties on compiled clips. Default `true`; `false` models a LUNA from before they were added (fact 116). |
| <a id="gui"></a> `gui?` | `boolean` | Include LUNA's `/gui` (dialogs, pages, Add Ons). Default `true`, as inside LUNA; `false` models a headless engine, where `luna.gui.available()` is false (fact 103). |
| <a id="holdbatchpushes"></a> `holdBatchPushes?` | `boolean` | Hold a session's pushes while a batch transaction is open on it and deliver them at the commit (or abort), as LUNA does (fact 74). Default `false`: pushes arrive at once. Turn it on to test code that must not wait for a push inside `session.transaction()`. The mock does not roll state back on an abort; reads answer the new state throughout. |
| <a id="undoentrydelayms"></a> `undoEntryDelayMs?` | `number` | How long after a touch is released LUNA records the touch's undo entry (`undo_uid` moves), in ms. LUNA takes about 100 ms (fact 251); the default `0` records it at once so tests stay fast. Set it to test code that must not undo before the entry exists. |
