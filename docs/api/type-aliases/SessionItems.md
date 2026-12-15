# Type Alias: SessionItems

```ts
type SessionItems = readonly Session[] & LegacySessionItems;
```

`luna.sessions.items`: the open sessions, an array like `session.tracks.items`. Before 3.1.3 it
was the sessions' [Collection](../classes/Collection.md), so it still carries that Collection's methods
([LegacySessionItems](../interfaces/LegacySessionItems.md)) for code written then; use the same methods on `luna.sessions`
instead.
