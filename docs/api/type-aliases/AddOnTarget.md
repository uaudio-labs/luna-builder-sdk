# Type Alias: AddOnTarget

```ts
type AddOnTarget = "window" | "app" | "page" | "browser" | "editor";
```

Where an Add On opens. `'app'` and `'page'` both fill LUNA's main window: an app stands on its
own (it manages its own sessions and needs no Timeline or Mixer), so LUNA's dashboard lists it
with the apps; a page is one more LUNA page beside the Timeline and Mixer and
relies on them, and always goes with the open session. The developer chooses; LUNA does not check.
