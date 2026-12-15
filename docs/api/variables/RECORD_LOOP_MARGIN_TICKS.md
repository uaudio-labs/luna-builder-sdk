# ~~Variable: RECORD\_LOOP\_MARGIN\_TICKS~~

```ts
const RECORD_LOOP_MARGIN_TICKS: number;
```

No longer used: [Session.record](../classes/Session.md#record) now widens `loop_stop` past the longest take the pass
can make, because LUNA stops capturing at `loop_stop` (fact 271). The gate is on the take's
end as well as the punch point, so a fixed one-bar margin cut takes short.

## Deprecated

Kept so code that imports it still builds; it will be removed.
