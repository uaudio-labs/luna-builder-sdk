# Interface: NewTrackOptions

## Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="count"></a> `count?` | `number` | How many tracks to make. Default 1. |
| <a id="folderuid"></a> `folderUid?` | `string` | Place the new tracks in this folder track. |
| <a id="makenameunique"></a> `makeNameUnique?` | `boolean` | Number the name when a track or bus already has it. |
| <a id="name"></a> `name?` | `string` | Default `'Untitled'`. |
| <a id="stemformat"></a> `stemFormat?` | `"stereo"` \| `"mono"` \| `string` & `object` | Default `'mono'`. |
| <a id="tracktype"></a> `trackType?` | `"instrument"` \| `"video"` \| `"audio"` \| `"midi_matrix"` | Default `'audio'`. |
| <a id="uid"></a> `uid?` | `string` | The uid for the new track, so an Add On can find the track again in a session it made earlier. A uuid: 32 hex digits, plain or dashed (8-4-4-4-12), in either case. LUNA keeps it lowercase without dashes, and so does the track's `id`, so write the constant in that form to look it up with `session.tracks.byId()` (fact 283). Refused before `new_track` is sent: with `count` above 1 (`out_of_range`), as is a uid that is not a uuid or is the nil uuid; and with `uid_in_use` when a track or bus of the session already has it (the SDK asks LUNA, not only its own lists), when a track made earlier in the same batch [Session.transaction](../classes/Session.md#transaction) has it, or while another `newTrack` call is making a track with it. |
