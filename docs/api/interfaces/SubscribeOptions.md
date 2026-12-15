# Interface: SubscribeOptions

The Luna namespace. Everything public lives here; `import { Luna } from '@uaudio/luna-builder-sdk'`
or, from a script tag, `globalThis.Luna`.

## Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="excludednames"></a> `excludedNames?` | readonly `string`[] | With `recursive`, leave out changes whose path below the subscribed node, or whose property, has a segment of one of these names: `['meters']` keeps the session's meter levels off a whole-session subscription (fact 262). Subscribe to a left-out node on its own to get it. Several handlers on one path share one wire subscription, which leaves out only the names every one of them leaves out. A LUNA without the option sends everything. |
| <a id="recursive"></a> `recursive?` | `boolean` | Receive changes for the whole subtree, not just this node and its direct properties. |
