# Changelog

Versions of `@uaudio/luna-builder-sdk` and the `ua-luna-builder` plugin it carries.

## 3.1.4 Beta 1

Measured against LUNA 3.1.4.4732 (Release, macOS), 2026-12-22.

Added
- `session.newTrack({ uid })` makes the track under a uid the Add On chooses, so it can find
  the same track again in a session it made earlier (`session.tracks.byId(uid)`). The uid is a
  uuid, 32 hex digits or dashed, in either case; LUNA keeps it lowercase without dashes, as
  the track's `id` (fact 283). Refused before `new_track` is sent: with `count` above 1, or a uid
  that is not a uuid or is the nil uuid (`out_of_range`); and when a track or bus of the
  session has it (LUNA is asked, not only the SDK's lists), when a track made earlier in the
  same batch transaction has it, or while another `newTrack` call is making a track with it
  (`uid_in_use`). LUNA would otherwise make a track under a bus's uid, and a refusal inside a
  batch undoes the whole batch. If LUNA makes the track under another uid, the call rejects
  `invalid_response`. Call `await session.ready()` before looking the track up with
  `session.tracks.byId(uid)` on a session you have not loaded.
- `Luna.MockEngine`'s `new_track` honours `track_uid` as LUNA does: a uuid is kept, normalised,
  for the first track only; a uid of a listed track answers `device.database_error`, and a
  bus's uid is taken.
- `effect.meters` (`Luna.Meters`): the meters of the plugin in a slot, by the engine's meter id,
  each a `Luna.Meter` with its name and value. From its first use the list holds a subscription on
  the slot's `meters` folder, so it follows the slot's plugin (a load, swap, clear, undo or redo);
  each meter subscribes only while it is watched or read (facts 288, 289).
- `Meter.name`, `Meter.units` and `Meter.value` (stream 0's level as the engine sends it).
- `Luna.MockEngine.addPlugin(id, { meters })` gives a mock plugin meters, listed under the slot
  that loads it; drive them with `engine.setValue(<meter path>, 'level', [x])`. Every mock slot
  now has an empty `meters` folder, as LUNA's do.
- `session.setActivePlaylist(track, playlist)` makes one of a track's existing takes active by
  its playlist uid, in one undo step, and resolves once `track.playlistUid` shows it. No take is
  made and no other track changes, edit-grouped or not (fact 290). The take must be listed as
  the track's, else it rejects `uasrv.invalid_property` before anything is sent: LUNA itself
  would move another track's take onto this one. Right before it posts it also asks LUNA whose
  take it is, so a take another client has just moved away is refused before that move reaches
  this client; a move that lands between the check and the switch is still undone by the
  switch. LUNA refuses a take of another stem format and a frozen track with the same code. A
  track the session does not list rejects `uasrv.invalid_property`, and a disposed `Track`
  handle (also once its track was made again under its uid) rejects `disposed`. A take already
  playing resolves without a new undo entry. Inside a batch transaction a take or track made in
  that batch is not listed yet, so make it before the batch.
- `MockEngine.addPlaylist(session, track, version)` adds a take to a track in a test; the
  track's next `new_playlists` take counts on from the highest version added.
- Add On presets (facts 293-296; needs a LUNA with Add On presets): `luna.presets.addOn(id)`
  returns a `Luna.AddOnPresets` for the Add On with manifest `id`, kept at
  `/presets/add_ons/<id>`. See `docs/MANIFEST.md`, "Presets".
  - `list` (a `Luna.AddOnPreset` each: `uid`, `name`, `folder`, `factory`, `version`), `read()`,
    and `installed`, `userRoot`, `factoryRoot` and `listed`.
  - `save(name, data, { folder, addOnVersion })`, `update(uid, data)`, `loadPreset(uid)`,
    `rename`, `move`, `delete`, `newFolder`, `renameFolder`, `deleteFolder`, `import` and
    `export`. Data is any JSON value up to `Luna.MAX_ADD_ON_PRESET_BYTES` (1 MB); names and
    folders are checked before sending and refused with `out_of_range`.
  - Manifest `presets`: LUNA lists only Add Ons whose entry declares it. `true` for user
    presets only, or a folder in the Add On of factory presets, one `.json` file each
    (`{ "name", "data" }`), listed read-only. `ua-builder` rejects a folder LUNA would ignore
    (absolute, with `..`, missing, the Add On's own folder, leading outside it, overlapping
    another entry's, or at the top level of the `add_ons` shape) and a preset file that is not
    JSON, has no `data` or holds more than 1 MB; it notes files that are not `.json`.
  - `Luna.MockEngine.addAddOnPresets(id, { name, installed, factory })` and
    `uninstallAddOnPresets(id)` model it, with every command.
- `examples/add-on-presets.html`: a few settings saved as Add On presets, with factory presets
  in `examples/add-on-presets/` (named by the examples manifest's `presets`), folders, and
  export and import of the user's presets.
- Add Ons on another device: an Add On that lists `"remote"` in its manifest `targets` can
  also open in a browser on a paired phone, tablet or computer on the same network, through
  LUNA's **Add Ons > Open on Device...** (not in released LUNA builds yet). See
  `docs/MANIFEST.md`, "On another device".
  - `Luna.addOnTarget()` returns `'remote'` there, and `Luna.connect()` connects as usual.
  - `ua-builder` accepts `"remote"` in `targets` (not as a host: an Add On listing only
    `"remote"` is a window and needs `width` and `height`) and refuses `"target": "remote"`.
  - `luna.secrets` reports `storage` `'none'` there and its calls reject with
    `Luna.Unsupported`; so do `luna.gui.chooseFiles`, `chooseFolders`, `chooseSavePath`,
    `addBlessedFolder` and `serveMediaFile`, without asking LUNA.
- Manifest `keep_aspect_ratio` (boolean, default `false`) for `"window"` Add Ons: with `true`
  every resize keeps the page at the ratio of the manifest's `width` to `height` (the user's,
  a size the page asks for, and a size saved before the field was set), within `min_*`/`max_*`;
  full screen and maximize still fill the screen. Needs a LUNA that reads the field; an older
  one ignores it. See `docs/MANIFEST.md`.
  - `Luna.AddOn.keepAspectRatio` reads it as LUNA applies it (`false` for a `fixed_size`
    window).
  - `ua-builder` rejects a non-boolean, and warns when LUNA would ignore it (not a window, or
    `fixed_size`) or when the limits allow no size at the ratio.
  - `Luna.MockEngine` keeps a `keep_aspect_ratio` instance at the ratio it opened at
    (`openAddOnInstance`'s `width`:`height`).
- `examples/plugins.html`: the plugin catalog as a table (manufacturer, name, categories,
  plugin id) with a search field that filters every column as you type and an "Installed only"
  switch. It follows the catalog through `luna.plugins.watch()`.
- `Luna.connect()` and `Luna.WebSocketPort` pick `wss://` on an `https:` page, which WebKit
  (LUNA's web view) needs since it refuses `ws://` there, with no setting: when the first
  `wss://` attempt does not open (an older LUNA, `enable_local_tls` off, or a browser that does
  not trust LUNA's certificate) they try `ws://` once. Reconnects reuse whichever opened. A new
  `secure` option forces one scheme with no fallback; `url` still wins (fact 297).

Changed (breaking)
- `Luna.MockEngine`'s `set_playlists` did nothing; it now switches takes by uid or by version
  as LUNA does, without edit groups, including LUNA's refusals and its making a missing version
  (fact 290); by version it passes over a take of another stem format, as LUNA does, except on
  an instrument or multi-output track. Its `new_playlists` makes the new take the active one in
  the track's stem format, as LUNA does; it left the old take active, always mono. It also
  numbers new takes as LUNA does, one version for every track named and never a deleted one
  again (it counted takes, so a deleted version came back twice), makes one take for a repeated
  track uid and none on a frozen track, and with `duplicate` copies the playing take's clips
  (it made an empty take). Check tests that relied on any of these.

Changed
- The `Meter` docs say what the values are: a track's or bus's level is LUNA's 0..1 taper, a
  plugin meter carries the plugin's own number, which can be negative or above 1 (fact 288).
- `effect.meters` is made on first use, as `clip.controls` is.
- `AddOnInstance.resize(width, height)` writes the height first, then the width, so the width
  decides for a `keep_aspect_ratio` window (LUNA takes one dimension per write and fits the
  other to it). Other windows end at the same size as before.

Fixed
- `channel.insert()`, `effect.setPlugin()` and `effect.waitForPlugin()` resolve once the plugin's
  parameters are published, so `effect.params` lists them all; the engine can report a plugin
  loaded before that (fact 287). `Luna.MockEngine` now reports a load in that order too. A test
  that adds a plugin's controls to the mock itself must set each one's `initialized` to `true`,
  or the insert times out.
- `session.bounce()`, `bounceMain()` and `bounceRange()` with a range leave nothing selected when
  nothing was. They left the rendered range selected; a selection the user had was already put back.
- `Luna.MockEngine`'s `delete_tracks` deletes the track's playlists with it, as LUNA does
  (fact 284). They stayed behind, so a track made again under the uid showed the deleted
  track's playlist and clips.
- After a swap between plugins with the same meter ids, `effect.meters` lists a new `Meter` for
  each id, which moves with LUNA. The old one kept the store's dropped cells and stopped (fact 289).
- A plugin meter that drops off `effect.meters` on a read, after a removal the page was not told
  of (the session's subscription leaves meters out), has its old name and level forgotten, so a
  meter added later with that id is read again rather than shown with them.
- A collection member that LUNA removes and adds again under the same name in one batch (a
  renamed or moved Add On preset, fact 296) is now a fresh object on the new values: it kept
  the old one, which read the values from before. The old object is disposed. A collection
  whose own folder LUNA removes and lists again follows the new folder, and `onChange` now
  fires when a member goes that was still waiting for its first read.
- `examples/plugins.html` no longer shows a plugin LUNA has just added as a bare id for a
  frame before its properties are read.
- `plugin.manufacturer` falls back to the manifest's `author` when it has no `manufacturer`, as
  LUNA's plugins browser does (fact 291). UA's own plugins name themselves only there, so it was
  `undefined` for them; `luna.plugins.find()` now matches them by manufacturer too.
  `Luna.MockEngine.addPlugin` takes `author`.

Known issues
- LUNA 3.1.4 can leave out an Add On's factory presets that are in subfolders of its presets
  folder, when the subfolders were added or replaced while LUNA already knew the folder. Presets
  at the top level of the folder are listed.

## 3.1.3 Beta 3

Measured against a LUNA 3.1.3 development build (macOS), 2026-12-15.

Added
- `session.undoHistory`, the session's undo history as a Collection of `Luna.UndoEntry`
  (`rowid`, `name`, and `state`: `'done'`, `'current'` or `'redo'`), origin first, following
  LUNA's pushes (fact 281). It lists entries from every client, and LUNA keeps the newest 64.
  Not loaded with the session: `await session.undoHistory.load()`. Also `Luna.UNDO_ORIGIN_UID`
  and `entry.isOrigin`. (GitHub issue #47.)
- `session.undoTo(uid)` undoes or redoes to any entry of the history in one `undo` or `redo`
  command, resolving once `undoUid` is that entry and LUNA has pushed what changed; it rejects
  with `not_found` for an unknown uid and `undo_stopped` when LUNA ends elsewhere. (#47.)
- `bindings.on(prop, fn, { now: true })` also runs `fn` once at once, so a label or button
  paints without a separate first call. (#56.)
- `session.clickTrack` and `session.countInTrack`, LUNA's system click and count-in tracks,
  beside `session.master`. (#56.)
- `Luna.MockEngine`: `engine.selectTrack(sessionUid, trackUid)` does what clicking a track in
  LUNA does, selecting it and making it `session.focusedChannel`. `context.select({ trackUids })`
  selects without focusing, in LUNA too (fact 282). Documented in QUICKSTART section 14. (#49.)
- `Luna.MockEngine`: `engine.addUndoEntry(sessionUid, name)` records a named undo entry, for
  testing an undo history without driving edits. (#47.)

Changed (breaking)
- `Luna.MockEngine` models LUNA's undo history (fact 281): `/sessions/<uid>/undo_queues` with
  its origin and named entries (`Volume Change` for a gain write); `undo`/`redo` honour `count`,
  pushing `undo_uid` once per step, and answer the uid of the entry they ended on (it answered
  the entry undone); a redone entry keeps its uid (it got a new one); a new action removes the
  entries left to redo; the newest 64 entries are kept. Fact 251 said LUNA gave a redone entry
  a new uid; it keeps it. (#47.)

Changed
- `ua-builder install` on Windows updates its own earlier copy (a folder whose manifest shares an
  id with the Add On) without `--force`; `--force` is now only for replacing a folder that holds
  another Add On. `ua-builder new` says that `install` copies on Windows and links elsewhere.
  (#51.)
- The manifest's `engines` field is gone from the templates, the examples and the manifest
  reference. Neither LUNA nor `ua-builder` ever read it, so an Add On can delete it, and one
  that keeps it behaves the same.

Fixed
- `ua-builder new` on Windows wrote the SDK's path into `package.json` with raw backslashes
  when the Add On was on another drive than the SDK, which is invalid JSON; it now writes
  forward slashes. (#42.)
- `ua-builder probe` could fail with `EBUSY` reading Chrome's `DevToolsActivePort` on Windows
  when run several times in a row; it now retries. (#50.)
- The `session.focusedChannel` example called `channel.mute.set()`, which does not exist; it
  uses `channel.mute.toggle()` (or `channel.mute.real.set(true)` for an explicit state). (#54,
  #50.)

## 3.1.3 Beta 2

Measured against LUNA 3.1.3.4715 (Release, macOS), 2026-12-10.

Added
- `timeline.gridTicks(startTick, stopTick, grid, modifier?)` lists LUNA's grid lines in a range
  for any grid size and modifier `context.grid` and `context.gridModifier` can hold (fact 273):
  the cut points to slice a range at a bar, beat or note value. Lines start again at every
  bar as in LUNA, so a dotted grid's last step is cut short at the bar line and `'beat'`
  follows the time signature. `'ruler'` follows LUNA's zoom and throws `out_of_range`.
- `seg.copyRange(startTick, stopTick, { toTick, trackUid? | playlistUid? })` copies part of a
  compiled segment to a new clip, on its own lane or another track's: the same audio at the
  same places, with the clip's gain and time stretch but no fades, in one undo step (fact
  275). It replaces working out source nanoseconds by hand. LUNA's own copy misplaces warp
  markers, so the copy's markers are set again from the clip's. Type `Luna.CopyRangeOptions`.
- `session.bounceRange({ track, startTick, stopTick, name? })` renders a range of one track or
  bus to a new audio source in the session, the range's length, and resolves to its
  `AudioSource` once the render is done and the workspace lists it (fact 274). No track or clip
  is made: pass the source's `id` to `insertClip()`. Type `Luna.BounceRangeOptions`.
- `context.gridModifier` (`'normal'`, `'dotted'`, `'triplet'` or `'swing'`), and the types
  `Luna.GridValue` and `Luna.GridModifier`. `Luna.MockEngine` refuses a grid or grid modifier
  LUNA does not know with `uasrv.invalid_value`, as LUNA does.

Changed
- `luna.sessions` reads like any other list: `luna.sessions.items` is the array of open
  sessions (as `session.tracks.items` is), and `byId()`, `member()`, `onChange()`,
  `onAnyChange()` and `membersReady()` are on `luna.sessions` itself, which is a `Luna.List`.
  `luna.sessions.items` was the sessions' Collection, so its array was
  `luna.sessions.items.items`. Code written that way keeps working: the array still carries
  the Collection's methods (`items`, `value`, `byId`, `member`, `onChange`, `onAnyChange`,
  `load`, `reload`, `watch`, `membersReady`), deprecated. The templates and examples use the
  new form. New: `luna.sessions.reloadList()` and the types `Luna.SessionItems` and
  `Luna.LegacySessionItems`.

Changed (breaking)
- `Luna.MockEngine`'s `insert_clip` with `clip_uid` copies the clip's plain fades and warp
  markers as LUNA does, the markers moved as LUNA moves them (fact 275). A test that copied a
  clip with fades or markers and expected none on the copy sees them.
- `Luna.MockEngine` files a bounce made with `add_to_session` as LUNA does (fact 274): when
  `finishRender()` completes it, one source per channel appears in the session's workspace
  audio folder, named after the render and as long as the selection. A test that counted
  sources after a bounce sees them.
- `Luna.MockEngine` ends a recorded take where the pass ended (the time held at the session's
  tempo), cut at `loop_stop` as LUNA does (fact 271), instead of always 4 beats past the punch.
  A test that checked a take's length against 4 beats should check it against the time held.
- `Luna.MockEngine` writes and pushes `play_start` after every stop, as LUNA does (fact 272):
  with `/preferences` `play_from_stop_location` on, to where playback stopped. The new option
  `stopSettleMs` (default 0) delays it, as LUNA does by 100-200 ms.
- `Luna.MockEngine` reports a new standalone package's workspace row with `sessionType` 7
  (`standalone`), and 0 (`default`) once the package is opened again, as LUNA 3.1.3 does
  (fact 237); earlier LUNA builds report 0 from the start. A test that found its own
  session's row by `sessionType: 0` should find it by `uid`.

Deprecated
- The Collection methods on `luna.sessions.items` (`luna.sessions.items.items`,
  `luna.sessions.items.onChange()` and the rest): use `luna.sessions.items` and
  `luna.sessions.onChange()`.
- `Luna.RECORD_LOOP_MARGIN_TICKS` is no longer used by `session.record()` (see Fixed) and will
  be removed.

Fixed
- `context.selectionNotes` reads LUNA's cleared selection (the string `"null"`, fact 246) as
  `null`, like the other selection props; it handed the string to the page before.
- `session.record()` kept only about 4 beats of a take (2 s at 120 BPM) when the punch was
  outside the loop marks: LUNA stops capturing at `loop_stop`, looping on or not (fact 271),
  and `record()` moved `loop_stop` to only one bar past the punch. It now widens `loop_stop`
  past the longest take the pass can make (`seconds`, capped by `maxSeconds`, at the session's
  tempo, plus 10 s), also when the punch is inside the marks but they end too soon, and puts
  the marks back once the transport has stopped. The `maxSeconds` documentation now says what
  it always did: it caps a pass given `seconds` too.
- `transport.stop()` resolves once LUNA has finished stopping. With "play from stop location"
  on, LUNA moves the play start to the stop point 100-200 ms after the stop (fact 272), so a
  `playStart.set()` or `play()` straight after `stop()` started from the wrong place. It waits
  for LUNA's write (at most a second), and not at all when the preference is off or LUNA does
  not list it, or when the transport was not playing. `transport.toggle()`, and so the Space
  shortcut, and the end of a `session.record()` pass stop the same way.
- `session.ready()`, and so `luna.session()`, tried again after a failure instead of
  rejecting with the first error for good. One timeout while LUNA loaded a large session left
  an Add On unable to open it until its page was reloaded. The same holds for
  `luna.sessions.ready()`, `load()` on every node and collection, `session.musical.ready()`
  and `clip.midi.ready()`.

Docs
- Release notes: LUNA 3.1.3 unloads a closed `"window"`, `"browser"` or `"editor"` Add On
  unless its manifest says `"unload_on_close": false` or `"run_hidden": true` (it kept the page
  loaded before), and how to keep one running.
- New `docs/CAPABILITIES.md`: what an Add On can and cannot do, where it shows, and how to react
  to LUNA, with a worked example. Linked from the README and `docs/llms.txt`.

## 3.1.3 Beta 1

Changed (breaking)
- `Effect.setPlugin()` and `channel.insert()` clear the slot again when the plugin does not load,
  then reject with its error as before, so a failed load no longer leaves the plugin's id in the
  slot (for example a stereo-only plugin on a mono track, `mixer.audio_unit_channel_format_mismatch`,
  fact 265). With `wait: false` the slot is neither checked nor cleared.
- `setPlugin()` into the `instrument` slot rejects with `invalid_slot`, sending nothing, for a
  plugin LUNA lists that is not an instrument. LUNA loaded an effect there and left the track
  with no instrument (fact 265).
- `Luna.MockEngine` reports a plugin load after the `set_inserts` reply, keeps a slot's
  `plugin_name`, and fails a plugin whose formats leave out the channel's with
  `mixer.audio_unit_channel_format_mismatch`, as LUNA does (fact 265). A test that
  loads with `wait: false` and reads the slot's instance or error should `await engine.settled()`
  first.
- `"page"` is a target of its own, no longer a synonym for `"app"` (fact 261). Both fill
  LUNA's window, and LUNA shows them the same way, but an `"app"` stands on its own (its own
  sessions, no Timeline or Mixer needed) and is what LUNA's dashboard lists with the
  apps, while a `"page"` is one more LUNA page that relies on the rest of LUNA. A manifest that
  wrote `"page"` now reads as a page: write `"app"` if the Add On stands on its own.
  `entryTargets()` returns `["page"]` for it, `Luna.AddOnTarget` and `Luna.addOnTarget()`
  include `'page'`.
- `Luna.MockEngine` runs a transport clock (fact 260): while a session plays, `location` moves
  on from the play start at the session's tempo, pushed every 100 ms, wraps at the loop end
  while looping, and goes back to the play start on stop. A test that sets `playing` and then
  counts pushes, or that drives `location` itself and checks the exact value, should pass
  `new Luna.MockEngine({ clock: false })`. Under `vi.useFakeTimers()` the clock moves only as
  the test advances time.
- `Effect.setIn()` reads the slot first and rejects with `Luna.Unsupported` when its plugin has
  no bypass control (`bypassControl` empty, as Apple AUs such as AUDelay report it): LUNA
  answers `set_inserts_in_out` for such a slot with success and changes nothing (fact 255). An
  empty slot rejects with code `empty_slot`. Inside a batch transaction it sends as before,
  unchecked. Code that bypassed every slot with `setIn` should use `setBypassed`. GitHub
  issue #36.
- `session.insertClip()` rejects an audio or video clip without a source span with
  `out_of_range`, sending nothing, inside a batch transaction too (fact 264). LUNA stored a
  missing `source_start`/`source_stop` as 0, so the clip played but never drew a waveform.
  Give `sourceStopNs` (nanoseconds into the source; `source.length.value` for the whole file);
  `sourceStartNs` defaults to 0 and is now sent. `sourceStopNs` must be after `sourceStartNs`,
  and `sourceStartNs` 0 or more. A `copyOf` copy takes the copied clip's span as before, so a
  copy of a clip made in the same batch, whose span is not known yet, needs one given. MIDI
  clips and calls with no `sourceUid` (which LUNA refuses itself, fact 112) are unchanged.
  `Luna.MockEngine` gives an imported file it cannot read a length from a stand-in length of
  1 s (was 0). Before:
  `insertClip({ trackUid, sourceUid: source.id, startTick, stopTick })`; after:
  `insertClip({ trackUid, sourceUid: source.id, startTick, stopTick, sourceStopNs: source.length.value })`.
  HBH-36176.

Changed
- `addOn.show()` resolves to the `Luna.AddOnInstance` LUNA opened, or to the one already showing
  the Add On, and to `undefined` when the call closed its window (a window toggles) or nothing
  shows it. LUNA answers `show_add_on` before it shows the page, so `show()` waits for the
  instance list to move, up to `{ timeoutMs }` (default 2000 ms, also the wait when nothing
  changes). It resolved to LUNA's bare reply before (fact 270).
- `luna.gui.addOns.watch()` is recursive by default, so each Add On's `instances` loads with it
  and follows the pages LUNA opens and closes. Before, `instances.items` stayed empty until
  `instances.load()`, and did not follow (fact 270). Pass `{ recursive: false }` for the old watch.
- `Luna.MockEngine` answers `/gui/show_add_on` as LUNA does: it rejects an unknown id with
  `uasrv.invalid_value`, then opens an instance, or closes a window Add On's open one.
- `channel.loadStrip()` also loads the strip-level `channel.controls` (solo, solo safe, trims),
  so the fader, pan, mute and solo are readable after one call; `track.controls.load()` beside
  it is no longer needed. It still leaves inserts and sends out: load `channel.effects` and
  `channel.outputs` for a strip that shows them. GitHub issue #46.
- `Track.duplicate()` takes `Luna.DuplicateOptions` (the same fields as before).
- LUNA 3.1.3 is built to rewrite the chord labels its MIDI chord detector stored in older sessions
  (`KEY OF C: C (I)`) as plain chord symbols (`C`) when it opens them, so an Add On reading
  `chord.name` there sees the symbol (fact 263). Nothing changes in the SDK.
- `session.ready()` no longer brings every meter in the session to the page (fact 262). It
  subscribed to the whole session, so LUNA sent each page every track's meter levels many
  times a second, shown or not. With a LUNA that supports it, it now leaves `meters` out of
  that subscription, and each `Luna.Meter` subscribes itself while it is used: while it has a
  listener, on the meter or on its `level`, `peak` or `clip`, and for
  `Luna.Meter.READ_LEASE_MS` (2 s) after one of those values is read, so a frame loop that
  reads `meter.level.value` keeps its meter current. Pages need no change; the first read
  after a pause returns the last value until the next push. Older LUNA ignores the option and
  sends everything, as before. GitHub issue #15.
- Manifest `targets` may list `"app"` and `"page"`: `"targets": ["app"]` makes an app Add On,
  the same as `"target": "app"` (and likewise for `"page"`), and any other host listed with it is
  ignored, with a warning from `ua-builder`. When both are named, `target` decides if it names
  one, else the first listed. `ua-builder install` and `pack` used to reject them. Needs a LUNA
  with the change: LUNA 3.1.2 and earlier ignore `"app"` and `"page"` in `targets` and treat the
  Add On as a window, which they do not list at all without `width` and `height`. Keep
  `"target": "app"` (or `"page"`) for them; `ua-builder` warns when `targets` lists one that
  `target` does not name.

Added
- `channel.solo` on every `Luna.Channel`, buses included, not only tracks: every track and bus,
  the master and the cue buses too, has a strip-level solo control (fact 268). GitHub issue #46.
- `channel.soloSafe`: the channel's solo safe control, or `undefined` where it has none (video
  and MIDI matrix tracks), once its controls are loaded (fact 268).
- `bus.rename()` marks a bus's name as the user's, as `track.rename()` does, so a track preset
  loaded on the bus keeps it; `bus.nameModified` reads the mark. A bus ignores the request
  parameter a track's rename uses, so the SDK writes the mark itself (fact 269).
- `bus.duplicate()` copies an aux bus (or folder) and resolves to the new `Luna.Bus`; it rejects
  with `invalid_value` for the master, which LUNA does not copy (fact 269).
- `Luna.Channel` declares `rename()`, `duplicate()`, `loadPreset()`, `delete()`, `presetUid`,
  `presetName` and `nameModified`, so code that handles tracks and buses alike calls them
  without telling the two apart.
- `luna.storage.context(name)` (`Luna.GlobalStorage`, `Luna.GlobalStorageContext`): global
  storage, small JSON values kept on this computer across sessions, launches and updates of
  the Add On, with `get(key)`, `set(key, value)` and `remove(key)`. Web storage
  (`localStorage`, IndexedDB) belongs to one install and need not survive an update; these values
  are kept by name in LUNA's preferences and survive an update, a reinstall and a removal
  (fact 267). Use them for presets, settings and mappings. Contexts are shared and
  unprotected, as before: keep what other Add Ons must not read in web storage or
  `luna.secrets`. docs/MANIFEST.md, "Keeping data across updates", compares the stores.
- `chord.structure` and `Luna.ChordStructure`: the chord LUNA 3.1.3 stores next to each Chord
  ruler name (fact 263). It is LUNA's own reading of the name: `{ kind: 'chord', root, bass,
  intervals, rootFifths?, bassFifths? }` with pitch classes and semitones, `{ kind: 'no_chord' }`
  for `N.C.`, or `{ kind: 'label' }` for text such as `Verse riff` or `Chorus`. A `Prop`: it
  follows renames and undo. `undefined` on LUNA before 3.1.3, and for a chord an older LUNA
  renamed since; `chord.parsed` still works on every LUNA. Nothing else changed: chords are
  read and written by name as before, and Add Ons that use them need no change.
- `Luna.MockEngine` stores each chord's `chord` as LUNA 3.1.3 does, for common chord qualities
  (fact 263); `new Luna.MockEngine({ chordStructure: false })` models an older LUNA.
- `SubscribeOptions.excludedNames` and `Store.watch({ excludedNames })`: a recursive
  subscription that leaves out changes below nodes of those names, such as `['meters']`
  (fact 262). Older LUNA ignores it.
- A `"page"` Add On always goes with the open session, as an app does (fact 261): the session
  reopens on it, closing the session closes it, and it is disabled with no session open.
  `show_with_session` does not apply to it; `ua-builder` warns when a page sets it.
- `ua-builder new --target page` scaffolds a page, leaving out the window fields, and says it
  goes with the session. The `create-add-on` skill offers `app` and `page` with what separates
  them.
- `Effect.bypassed`: whether the plugin is bypassed, from IN/OUT where it has a bypass control
  and from `pluginPower` where it has none; `undefined` for an empty slot. `Effect.setBypassed(on)`
  writes it through `set_inserts_in_out` or `set_inserts_power` (one undo step, mix-grouped,
  as LUNA's "Disable All"). GitHub issue #36.
- `Control.displayOrValue`: `display`, or `real` as text where the engine leaves `display`
  empty, as reported for Apple AU parameters (fact 256). GitHub issue #36.
- `ua-builder <command> --help` and `-h` print that command's usage and exit 0 without running
  it; before, `ua-builder pack --help` packed the Add On. `ua-builder help <command>` prints the
  same. GitHub issue #37.
- `ua-builder pack` makes a missing `icon`, picturing what the Add On does from its name,
  description and categories, writes it as `icon.png` (`icon-<id>.png` in the `add_ons` shape)
  and names it in `manifest.json`; an `icon` naming a missing `.png` is made at that path. It
  warns about an icon that is not a square PNG of at least 256 px, and refuses an `icon` path
  outside the Add On folder. GitHub issue #40.
- `ua-builder probe --width <px> --height <px>` sets the viewport size before the page loads,
  so a narrow browser-panel layout can be checked with `--expr` or `--screenshot`; one given
  alone keeps Chrome's default for the other. `--screenshot <file> --full-page` captures the
  document's whole scroll height instead of only the viewport. Before, either check needed
  hand-driven headless Chrome and an iframe.

Deprecated
- `luna.preferences.context(name)` and `Luna.PreferenceContext`: use `luna.storage.context(name)`.
  Both read and write the same values, so an Add On can switch with no migration. The old
  name keeps working, and now initialises its keys again after the connection to LUNA is
  restored, so a write after LUNA restarts is not dropped.

Fixed
- `luna.sessions.current()` called before `luna.sessions.ready()` has resolved warns once,
  through `connect()`'s `log` (the console by default): it reads `undefined` then even with a session open, which a script could take for "no
  session open". Call `await luna.sessions.ready()` first, or use `await luna.session()`.
- `Effect.setPlugin()` waits for its own load (fact 265). After a failed load it rejected the
  next plugin with the old error, although LUNA had loaded it, and over a loaded plugin it
  resolved for a plugin that then failed. It now waits for the outcome LUNA's mixer reports for
  this load: a new instance, or the error it pushes on every attempt.
- `slot.pluginName` holds the plugin's name after `setPlugin()`, instruments included:
  `setPlugin()` sends the name from `luna.plugins` unless `pluginName` is given, as LUNA's own
  loads do. It was `null` for every plugin the SDK loaded (fact 265).
- `clip.gain.set(dB)` changes what plays (fact 228). It wrote the clip's own `gain` field, which
  playback never reads, so the value read back but the audio did not change. It now sends LUNA's
  Clip Gain, the command LUNA's GUI sends (`separate_and_edit_clips`), over the clip's exact
  range, puts the user's selection back, and resolves once LUNA reports the new gain. As in LUNA
  the value is clamped to -144..48 dB, the clip's gain line is cleared, and it is one undo step.
  It rejects with `unavailable` for a clip that another clip overlaps on its playlist, which
  LUNA would split or change, and with `out_of_range` for a non-finite value. Works on every
  LUNA the SDK supports. `Luna.MockEngine` models the command; a raw `set` of the field no
  longer changes the mock's gain control. Fact 228 said it did.
- `session.ready()` no longer reads the whole session in one recursive read. LUNA builds a
  read's reply on its main thread, so on a session with tens of thousands of clips one read
  froze LUNA for seconds (about 0.15 ms per clip). It now reads the session node, then each
  folder, with playlists, tracks and buses one member at a time, at most four reads in flight.
  The store holds the same as before when it resolves, and the subscription still covers the
  whole session. A failed read fails `ready()` and drops the subscription, as before.
- `Luna.MockEngine` gives clips uids unique across the session, as LUNA does: MIDI clips made by
  `createNotes` or `engine.addMidiClip` and recorded takes were numbered per track (`midi1` on
  every track), so `trim`, `addMidi` and `delete` on one track's clip reached another's and
  timed out. `delete_clip` now removes only the clip it names.
- `Luna.MockEngine` instrument tracks have `midi_0` and `instrument` slots and no record FX, as
  in LUNA (fact 259); before they had an audio track's slots, so no instrument could be loaded.
- `Luna.MockEngine` reads an uploaded WAV file's sample rate, channel count and length
  (`session.uploadFile`); before every upload reported length 0 at 48 kHz. Other files keep
  those stand-in values.

Docs
- `Session.insertClip` inside a batch `transaction()`, on a track made in that same batch, asks
  LUNA for the clip's playlist. On LUNA 3.1.2 and earlier that can hang LUNA until it is force
  quit, and the abort never answers either. Make the tracks before the batch, or pass
  `playlistUid`. Later LUNA answers that request at once inside a batch, without
  `compiled_clips`, and the mock engine does the same (fact 258).
- Printing from an Add On page (fact 254): LUNA after 3.1.2 prints on the paper and margins
  the page's `@page` asks for. WebKit cuts printed pages at whole CSS pixels, so a page box
  exactly the paper's height (`height: 297mm` on A4) spills onto a blank sheet: make it a
  pixel shorter (`calc(297mm - 1px)`). GitHub issue #20.
- The SDK README, the plugin README and the `create-add-on` skill point at the `ua-ui-kit`
  plugin (the public `uaudio-labs/luna-ui-kit` marketplace) for giving an Add On the LUNA look.

## 3.1.2 Update 2

Changed (breaking)
- Add Ons scaffolded by `ua-builder new` (both templates) declare `"unload_on_close": true`:
  closing one frees its page and its memory, and reopening loads it fresh. LUNA releases after
  3.1.2 make that the default for every Add On that does not set `run_hidden`; LUNA 3.1.2 and
  earlier keep closed pages loaded unless the manifest says `true`. `luna.gui.addOns` items'
  `unloadOnClose` reports LUNA's answer, default included, and `Luna.MockEngine`'s demo Add On
  reports `true`. docs/MANIFEST.md and the create-add-on skill say how to keep state across a
  close. Add Ons already scaffolded keep their own manifest.
- `session.exportMain({ range })` rejects with `Luna.Unsupported`. LUNA's export renders the
  whole session whatever the selection (fact 252), so the range never limited it; use
  `session.bounceMain({ range, outputPath })`. `exportMain()`'s docs say what LUNA writes: an
  MP3 named `<session> - Main Output.wav` in the package's `Exported Files` folder.
  `Luna.MockEngine`'s export answers that path too (was `/exports/<name> - MAIN.wav`).
- `luna.sessions.focusedUid` is `null` when no session is open, instead of the 32 zeros LUNA
  reports then (fact 245), and its type is `WritableProp<string | null>`. Code that tested for
  the zeros, or that passes the value on as a `string`, must handle `null`. `Luna.MockEngine`
  now starts with LUNA's 32 zeros (was `''`); `luna.raw` still reads them as LUNA sends them.

Added
- `session.context.reveal(tick, { direction })` scrolls LUNA's timeline so the tick is in view,
  as LUNA does for a jog wheel (fact 253): only when it is off screen or near the edge, then
  centred; zoom and selection are left alone. LUNA scrolls no further than the session's
  content (clips, markers). Rejects with `Luna.Unsupported` without LUNA's UI. GitHub issue #16.
- A `"screenshot"` manifest field: a picture of the Add On for its listing, a path resolved like
  `html`. `ua-builder pack` makes a missing one from the page on the mock engine (`ua-builder
  probe --mock --screenshot`, so it needs Chrome), writes it as `screenshot.png`
  (`screenshot-<id>.png` in the `add_ons` shape) and names it in `manifest.json`. A named file
  that exists is kept; a named file that is missing is made at that path. When none can be made,
  `pack` warns and packs without one; a `screenshot` outside the Add On folder is refused.
  Contributed in GitHub issue #12.
- `session.bounceMain({ outputPath, range, name, realTime })` renders the main bus over an exact
  range to a WAV at a path of your own (32-bit float at the engine's sample rate), and puts the
  user's selection back. LUNA's renders take no format, sample rate, bit depth or bitrate
  (fact 252); convert in the Add On for anything else.
- `session.undoUid`, the uid of the newest undo entry (`null` when there is none).
- `Luna.MockEngine` keeps an undo stack: a touched control write that changes the value is one
  entry, recorded `undoEntryDelayMs` after the release (default `0`; LUNA takes about 100 ms),
  and `undo`/`redo` restore it, answering `{ uid }` or `null` as LUNA does (was
  `{ did_undo: true }` whatever happened). `engine.undoEntries(uid)` lists the entries.
- `clip.sourceRangeAt(startTick, stopTick)`: the source-file range, in nanoseconds, a clip
  plays between two positions, mapped as LUNA maps a trim (through the clip's warp markers, and
  past its edges), so a trim tool can tell how far a clip can grow before asking LUNA.
- `session.insertPlugins([{ channel, pluginId, slot? }])` loads plugins on several tracks or
  buses as one undo step and resolves once every one has loaded: the inserts go out in a batch
  transaction and the wait comes after the commit. Entries on the same channel take successive
  empty slots.
- `track.insert(pluginId, { slot, wait, timeoutMs, presetUid, ... })`: `insert()` takes the
  options of `slot.setPlugin()`; `insert(pluginId, 'effect_2')` still works.
- `session.abortTransaction()` ends a transaction a client left open: LUNA keeps one open after
  the page that began it reloads or disconnects, and edits then fail with
  `uasrv.invalid_object` (fact 249). It resolves `false` when none was open.
- `Luna.MockEngine({ holdBatchPushes: true })` holds a session's pushes while a batch
  transaction is open, as LUNA does; `engine.transactionsOpen(uid)` counts open transactions,
  and `abort_transaction` with none open answers `uasrv.invalid_object` as LUNA does.
- `session.focusedChannel`: LUNA's focused channel (the main context's `lastSelectedTrack`, what
  the Focus channel strip shows) as a `Prop<Track | Bus>`. It covers buses and is `undefined`
  when nothing is focused, with no fallback, so an action such as mute touches only the channel
  the user picked; `session.focusedTrack` still skips buses and falls back to the selection and
  the first visible track. LUNA keeps the focus when the selection is cleared (fact 248).
- `context.selectionGrouping`, LUNA's selection grouping (Control+G): on by default, and one
  setting for every window (fact 247).
- `track.inputError` and `track.midiInputError` (`null` when the input is fine; LUNA reports
  `''`) and `track.midiInputSource` (fact 247), for a "ready to record?" check. The click
  settings were already there as `session.transport.clickDuringPlay` and `clickDuringRecord`.
- `output.loadDestinations()` loads an output and its destinations in one call.
- `Luna.MockEngine.loadOver(uid, { tracks, name })` loads a session over the focused one as
  LUNA does: one `removed` per node and no `focused_session` push.

Changed
- The docs say that a prop's `value` moves before its `onChange` listeners run (they run at
  the next frame), and how a frame loop should notice a change from the value itself:
  `Prop`'s API docs, `docs/DRAWING.md` rule 6, and the Props section of `docs/QUICKSTART.md`.

Fixed
- `ua-builder pack` and `install` accept an `html` with a query string or fragment
  (`"index.html?app=lessons"`), as LUNA does, so two Add Ons in one manifest can share a page.
  Only the file is checked; before, the check looked for a file named with the query and failed.
- `Luna.MockEngine` gives a session made after another closed a uid of its own, as LUNA does.
  It reused `s1` once every session had closed, so clients kept the closed session's name and
  package uid.
- `render.done()` resolves for a short render that LUNA drops as soon as it ends. Renders from
  `session.bounce()`, `bounceMain()` and `exportMain()` are followed from their start, so the
  ending is kept after the node goes (fact 44); before, `done()` could reject with `removed`
  although the file was written.
- `session.undo()` straight after a one-shot control write undoes that write. LUNA records the
  write's undo entry about 100 ms after the write resolves (fact 251), so an undo sent sooner
  undid the step before it (a new track, say). `undo()` and `redo()` now wait for an entry
  this client is about to record.
- `session.undo()` and `redo()` resolve with the restored values in the model. LUNA answers
  before it pushes them; the SDK now waits for its `undo_uid` push and for the session's
  pushes to pause (each wait capped at 2 s).
- `clip.trim()` explains LUNA's refusal. LUNA answers only `uasrv.invalid_value` when a trim
  would need audio outside the source file, or start is not before stop; the error keeps that
  code and now names the cause. Fact 77 is rewritten: `trim_clip` works on LUNA 3.1.2 (it was a
  no-op on a 1.0 dev build), and the docs give what `sourceStart`/`sourceStop` mean and how a
  Clear moves them. `Luna.MockEngine`'s `trim_clip` moves the source offsets and refuses as LUNA
  does.
- `track.insert()` and `slot.setPlugin()` no longer time out inside a batch
  `session.transaction()`. LUNA holds the slot's pushes until the commit, so they now resolve
  on LUNA's reply there; wait after the commit with `slot.waitForPlugin()`. `wait: true` inside
  a batch rejects with `unavailable` before anything is sent.
- `session.transaction()` aborts the transaction when the page goes away (`pagehide`) while it
  is open. LUNA did not end it when the page's connection closed (fact 249).
- An effect slot's `controls` and `params` follow undo and redo of a plugin load. Once loaded,
  the controls are read again whenever the slot's plugin changes, because LUNA does not push the
  parameter changes an undo or redo makes (fact 250).
- `output.assigned` reads the output's `assignments` rows, which arrive with the output, so it
  no longer depends on the assignment objects having been read. `channel.loadStrip()` also
  loads the main output and its destinations, so `main.assigned` and `main.destination` are
  current when it resolves.
- `context.selectionStart`, `selectionStop`, `selectionTracks` and `selectionPlaylists` read
  `null` for a cleared selection. LUNA keeps a selection property set to `null` as the string
  `"null"` and pushes it that way (fact 246), which reached pages as a string. `Luna.MockEngine`
  stores it as LUNA does.
- A page stays responsive when a session closes or another loads over it. LUNA sends one
  `removed` per node of the closed session (fact 245), and the store scanned its whole cache for
  each one: a 42-track session froze the page for about a minute. Dropping a node now costs the
  size of its subtree.
- `luna.sessions.focusedUid` and `focused` follow a session loaded over the focused one. LUNA
  does not push `focused_session` then (fact 245), so `focused` read `undefined` until the next
  push; the SDK now reads it again when the list no longer holds the focused session.
- `luna.settled()` no longer waits 20 s or more after `luna.plugins.load()`. A collection read
  every member again after the folder read had already filled them, and one plugin id ends in
  a space, a path LUNA never answers (fact 244). Members a folder read filled are no longer
  read again, and a request whose path has whitespace is refused at once with code
  `invalid_path`.
- `Luna.MockEngine` accepts a write to a control's own `value` (`control.value.set(x)`); it
  took the path for the `/value` suffix and refused it with `uasrv.invalid_object`.

## 3.1.2 Update 1

Changed (breaking)
- `track.duplicate()` resolves to the new `Luna.Track`, listed in `session.tracks`, instead of
  LUNA's raw reply (fact 166). Replace reading the reply with
  `const copy = await track.duplicate()` and `copy.id`.
- `Luna.SoloMode` is `'latching' | 'exclusive'`, the two values LUNA publishes (fact 157),
  instead of `string`. A `string` passed to `session.soloMode.set()` no longer typechecks;
  pass one of the two values. `Luna.MockEngine` sessions start `latching` (was `latch`) and
  refuse other values, so a test that set or expected `latch` must use `latching`.
- `luna.session()` gives up on a session still loading after 15 s and rejects with
  `Luna.RequestTimeout`; it used to wait for as long as loading took. A large session on a slow
  computer can take longer: pass `{ timeoutMs }` (or `{ wait: true }`, which waits without
  limit) where that matters. With nothing open it still rejects with `Luna.NoSessionOpen`.
- `luna.gui.setPage()` takes a `Luna.SettablePage` (`'mixer' | 'timeline' | 'home' | 'addon' |
  'dashboard' | 'catalog' | 'universe'`) instead of any string, since LUNA refuses `lunaplay`,
  which it only reports (fact 236). It resolves once the window shows the page (a minimised
  window is restored and switched a moment later), instead of as soon as LUNA answered, and
  rejects with code `no_effect` if the window never shows it. LUNA's reply carries no data, so
  nothing is lost there. A page name held in a `string` must be narrowed to `SettablePage`.

Added
- `luna.session({ wait: true })` waits for the user to open a session, and `timeoutMs`
  bounds how long it waits.
- `luna.gui.setPage(page, { route, contextType })` opens a page at a view inside it: the
  dashboard's (`free_with_luna`), the catalog's (`filter:free`) or a path on the Universe site
  (`index/showcase?kind=addon`). LUNA refuses a route for any other page, or an empty one,
  before switching (fact 243). The second argument may still be the context type as a string.
  `Luna.MockEngine` checks routes as LUNA does and records them in `engine.pageRoutes`.
- `session.loadSources()` answers the session's source files loaded and ready in one call.
  `Collection.onAnyChange(listener, { props })` calls one listener when members come or go
  or the named props of any member change, following members added later.
- `AudioSource.displayName` (and `hasName`) is `undefined` for a file LUNA named with its own
  uid (docs/EVIDENCE.md, fact 238). `AudioSource.origin`, `format` and `isRender`, with
  `Luna.SourceOrigin`, tell recordings, imports and bounces from clip renderings.
- `session.sourcePath(source)` and `source.filePath()` give a source's path on disk
  (`<package>/audio/<uid>.wav`, renderings under `renders/clips/`), and `source.reveal()`
  shows it in Finder or Explorer (fact 239). `session.package()` is the session's own
  `SessionPackage`, without loading every package.
- `session.sourceUsage()` lists, live, which tracks and clips use each source file, as source
  or rendering, on every playlist.
- `luna.workspace.unusedMedia(packageUid)` runs LUNA's Delete Unused Media pre-flight and
  answers the counts, the uids it would remove and why it keeps each other file;
  `deleteUnusedMedia(packageUid, { toTrash, clearUndo, deleteAutoBackups })` removes them
  (fact 240). The uid lists need a LUNA build that reports them; older ones answer counts.
- `Luna.startSourceDrag(event, { session, source } | { path })` fills a `dragstart` with file
  paths LUNA's timeline accepts, so a session file dragged from a page becomes a clip where
  it is dropped, without a copy (fact 241). `Luna.fileUrl()` makes the `file://` URL.
- `luna.workspace.recentList(limit)` is a live recent-sessions list that queries again when
  sessions open, close or switch, with `openSessionUid` on the rows that are open (fact 242).
- `luna.sessions.ready()` also reads each open session's own properties, so
  `sessionPackageUid` is known without `session.ready()`. `luna.sessions.byPackageUid(uid)`
  finds an open session by package uid with or without dashes (`Luna.normalizePackageUid`),
  and `luna.sessions.openOrFocus(uid)` opens a package or switches to it if it is open.
- `Luna.MockEngine` models `delete_unused_media` (`engine.keepMedia()` gives a file a reason
  to stay), `addSource({ unnamed, origin, format })`, and moves `last_opened` on
  `open_session`. `engine.overrideCommand()` can add a command the mock does not have.

- `ua-builder feedback <improvement|bug|feature|feedback> --title ... --body ...` (or
  `--body-file <file|->`) opens a prefilled issue on github.com/uaudio-labs/luna-builder-sdk
  in the browser, with the SDK, Node and OS versions filled in, for the person to check and
  submit with their own GitHub account. `--print` prints the link instead. A description too
  long for the link is cut at a line break and the rest printed to paste. The destination is
  one `FeedbackBackend` (`cli/feedback-backend.ts`), so it can move off GitHub.
- Issue forms for the four kinds in `.github/ISSUE_TEMPLATE/`.
- The skills, the scaffold READMEs and `llms.txt` now have agents ask, after a
  `LUNA BUILDER SDK IMPROVEMENT` line, whether to send it to Universal Audio (saying that a
  GitHub account is needed), and send it with `ua-builder feedback improvement`.
- `luna.workspace.templates()` lists the session templates (`.lunatemplate` packages) whose
  files are on disk, and `luna.sessions.createFromTemplate({ templatePackageUid, name })`
  creates a session copied from one, loads it and resolves when LUNA reports it loaded. The
  copy is a package of its own; the template is never changed (docs/EVIDENCE.md, fact 151).
  `Luna.MockEngine.addPackage()` takes `template`, `tracks`, `factory` and `online` to model
  them.
- `luna.sessions.create()` takes `sessionPackageUid`, `sessionType` and `standaloneId`, which
  LUNA's `new_session` already accepts: a fixed package uid lets an Add On keep one session
  of its own and find it again; `sessionType: 'standalone'` with a `standaloneId` puts it in a
  standalone sessions folder (docs/EVIDENCE.md, fact 237). docs/MANIFEST.md, "An Add On with
  a session of its own", is the recipe, and notes that an Add On which switches sessions
  itself must not be `show_with_session`.
- `session.lyrics` lists a session's lyric lines (`Luna.Lyric`: `location`, `length`, `text`,
  `sourceUid`, `words`), following LUNA as lines change. A line typed on LUNA's lyric ruler is
  at a tick; one transcribed from a recording (`lyric.transcribed`) is at nanoseconds into the
  source it came from (docs/EVIDENCE.md, fact 152). `Luna.MockEngine.addLyric()` adds lines.
- `Luna.gainToDb()` and `Luna.dbToGain()` convert between linear gain and dB. They are not
  fader positions, which `Luna.Taper` maps.
- More note lengths in engine ticks: `Luna.THIRTY_SECOND_NOTE`, `Luna.SIXTY_FOURTH_NOTE`,
  `Luna.ONE_TWENTY_EIGHTH_NOTE`, and `Luna.dotted()` and `Luna.triplet()` for any note.
- Insert slot helpers: `InsertSlot` names the `'instrument'` slot; `Luna.isRecordFxSlot()`,
  `Luna.insertSlotForAlias()` and `Luna.isInsertAliasPluginId()` map LUNA's `alias.console`
  chain entry to the `console` slot; `Luna.isLunaExtensionPluginId()` and
  `Luna.LUNA_EXTENSION_PLUGIN_IDS` recognise LUNA's extensions; `Luna.pluginFormat()` guesses a
  plug-in's format from its id, as LUNA does (docs/EVIDENCE.md, fact 181).
- Value lists and parsers for what LUNA publishes: `Luna.TRACK_TYPES`, `Luna.BUS_TYPES`,
  `Luna.FOLDER_MODES`, `Luna.STEM_FORMATS`, `Luna.SESSION_TYPES`, `Luna.CONTROL_TYPES`, with
  `Luna.parseTrackType()`, `parseBusType()` (cue buses included), `parseFolderMode()`,
  `parseStemFormat()`, `parseSessionType()` (name or index) and `parseControlType()`;
  `Luna.HIDDEN_SESSION_TYPES` and `Luna.isHiddenSessionType()` leave LUNA's history and
  track-preset packages out of a session list. `ControlType` now lists every LUNA control type.
- `Luna.ErrorCodes`: the codes a `Luna.Error` carries, LUNA's (`uasrv.*`, `device.*`) and the
  SDK's own, to compare `error.code` against.
- `Luna.folderTree(session)` builds the folder hierarchy: rows in LUNA's order with depths,
  `visibleRows({ collapsed })` for the rows under collapsed folders, `descendants()`,
  `expandSelection()` as LUNA widens a selection, `summingFolder()` for the folder a channel's
  main output sums into, and the malformed links it found in `anomalies` (facts 136, 182).
- `automation.writeRange(value, { start, stop })` writes a value over a tick range and
  `automation.trimRange(delta, { start, stop })` offsets the curve there, with LUNA adding
  anchors at the edges so the rest keeps its shape; `session.context.writeControlValues()` and
  `trimControlValues()` do the same for several controls in one undo step, over a range or the
  context's selection (docs/EVIDENCE.md, fact 227).
- Clip gain automation: `clip.controls` and `clip.gainControl`, a `Luna.Control` whose
  `automation` lane is the clip-gain envelope (dB, clip-relative ticks).
  `Luna.clipGainAt(breakpoints, tick)` evaluates it as LUNA does and `Luna.dbToGain()` converts
  to amplitude with LUNA's -144 dB floor (fact 228).
- Warp markers: `clip.warps` lists a clip's markers (`start` in clip-relative ticks,
  `sourceStart` in nanoseconds, `type`), and `set()`, `delete()` and `removeTimeStretch()` edit
  them (facts 229-231). `Luna.MockEngine` models the clip controls, warps and the five commands.
- `device.inputs` and `device.outputs` on each of `luna.devices`: live collections of
  `Luna.DeviceInput` (name, type, stem format, device channels, channel index, I/O type,
  `inUse`, `ioDesc`) and `Luna.DeviceOutput` (name, `ioType`, stem format). `watch()` on
  them is recursive, so a watched collection follows inputs being plugged and unplugged and
  `inUse` as tracks are routed (docs/EVIDENCE.md, facts 185, 189). `luna.audioInputs()` is
  unchanged; `input.snapshot()` gives the same record.
- `input.watchAnalysis('signal_level' | 'tempo' | 'instrument' | 'stereo_detect')` turns one
  of LUNA's live input analyses on while held, and its result follows on `signalLevelPeak`,
  `tempo`, `instrument` or `stereoDetect`. Holds are counted per connection; the switch is
  turned on only if it was off, and back off on the last release only if the SDK turned it
  on (facts 186-188).
- `luna.activeAudioEngine`: whether audio is on (`enabled`), the engine type and the drivers
  in use, with `isDeviceActive(driverId)` (fact 190).
- `luna.autoGain`: LUNA's Auto Gain service, with `status`, `countDown`, the `channels` it is
  listening to and their peaks, `start(track, { autoStart, duration })` (whole seconds),
  `stop(track)`, `stopAll()` and `available()`. `track.supportsAutoGain` says whether a track's
  input can take part (facts 191-194).
- `Luna.MockEngine` models them: `addDevice` takes `outputs`, `ioType` and `autoGain`;
  `addDeviceInput` plugs an input in; `setInputAnalysis` publishes results;
  `setActiveAudioEngine` changes the engine; `/auto_gain` is there unless
  `new MockEngine({ autoGain: false })`.
- `session.groups` lists the session's mix, edit, plugin and send groups, each with `name`,
  `attributes`, `order` and `members` (track and bus uids). `session.groups.add()`,
  `reorder()` and `affectedTracks()`, and `group.addMembers()`, `removeMembers()` and
  `delete()` edit them in one undo step each (docs/EVIDENCE.md, facts 215-218). Call
  `await session.groups.load()` first.
- `track.midiOutputs` lists where a track sends its MIDI (a track, a bus, an effect slot or a
  MIDI device, with the channel as LUNA stores it: 0 for all, 1-16 for one), and
  `track.midiOutputs.set([...])` replaces them (facts 219-220).
- `luna.gui.suppressProgress()` holds back LUNA's progress dialog while a page draws its own,
  and returns a hold to `release()`; a watchdog (`maxMs`, default two minutes) and the page
  going away release it too (facts 223-225).
- `Luna.MockEngine` models groups, MIDI output assignments and the progress
  suppression handles (`progressSuppressions`, `resetWebClient()`).
- Lyrics can be edited: `session.lyrics.add(location, text, { length, sourceUid })` adds a line
  (a ruler line at a tick by default) and resolves to it, and `lyric.setText()`,
  `lyric.moveTo()` and `lyric.delete()` change one. A line already where one is added or moved
  is replaced, as in LUNA (docs/EVIDENCE.md, fact 153).
- `session.musical.deleteTimeSignature(bar)` and `deleteKeySignature(tick)`. Later time
  signatures keep their bar numbers (fact 154).
- Session settings as props: `transport.enableTempoPercent`, `preRoll` and `postRoll` (LUNA's
  `"bars,beats,ticks"` text, read and written with `Luna.parseRollDuration` and
  `Luna.formatRollDuration`), `clickDuringPlay`, `clickDuringRecord`, `clickDuringCountIn` and
  `mergeMidi` (facts 155-156).
- `session.context.timelineViewStartTick`, the timeline view's scroll beside `pixelsPerTick`
  (fact 159).
- `session.context.midiOperation(op)` runs LUNA's MIDI operations on what the context selects:
  velocity, velocity percent, duration (bars, beats, ticks), duration percent or an exact scale,
  legato, staccato, reverse, transpose and invert, optionally in a scale (fact 158).
- `luna.gui.sessionStoragePath`, the folder LUNA saves new sessions in (fact 160).
- `luna.workspace.addTag(packageUid, tag)`, and `luna.workspace.templates({ tag, factory })`
  finds templates by tag, the steady way to find one LUNA ships (facts 161-162).
- `session.importPath(path, { type: 'midi' | 'video' })` copies a MIDI or video file into the
  session's package and resolves to `{ uid, type, name }` (fact 163).
- `job.done()` resolves when a job completes and rejects with its error code, `canceled` or
  `removed`. LUNA removes a job in the same turn it ends; the SDK keeps the ending, so a late
  caller still gets it (docs/EVIDENCE.md, fact 200).
- `session.musical.chords.detect({ clip })` runs LUNA's chord detection and
  `session.lyrics.transcribe({ clip, provider, addToRuler })` its lyric transcription. Each
  returns a `Luna.JobRun`: await it for the outcome (`empty: true` when nothing was found), and
  read `progress` (0..1) and `snapshot` on the way, or `cancel()`. The job is matched to its
  launch by session, type and track (facts 201-204). `session.lyrics.providers()` reads the
  transcription providers.
- `source.analysis` holds what LUNA analysed about a source: `key`, `tempo`, `instrument`,
  `transients` (paged) and `chord`, each with a typed `read()`, and every analysis (the
  overviews too) with `count` and `md5` props that follow LUNA under `source.analysis.watch()`,
  so a growing waveform needs no polling (facts 205-207). `overviewInfo()` is unchanged.
- `Luna.MockEngine` models jobs (`startJob()`, `planNextJob()`, `finishJob()`), the
  `extract_chords` and `extract_lyrics` commands, `/lyric_transcription` and per-source
  analyses (`addAnalysis()`).
- `track.rename(name)` renames a track as LUNA's own rename does, so a preset loaded later
  keeps the name (`name.set` does not); `track.nameModified` reports it. `Luna.Port.set` takes
  optional request parameters, which carry it (fact 165).
- `effect.setPower(on)` powers an insert on or off, as LUNA's insert power switch does
  (fact 171).
- `effect.moveTo(slot)` and `effect.copyTo(slot)` move or copy a plugin with its state,
  automation and preset to another slot, on any track or bus of the session. They refuse a
  move between different kinds of slot (such as `console` and `effect_N`), which LUNA does
  not check and which corrupts the chain (fact 173).
- `bus.delete()` deletes a bus, and `bus.deleteWithContents()` a folder with everything in it
  (fact 168). `bus.loadPreset(preset)` applies a track preset to a bus; `bus.presetUid` and
  `bus.presetName` follow it (fact 169).
- `session.deletePlaylists(playlists)` and `session.deleteUnusedPlaylists(tracks)` delete
  playlist versions (fact 170).
- `session.newTracksFromInputs({ inputUids, recordEnable, autoGain, stemFormat })` makes a
  track per device input and resolves to them (fact 172).
- `session.moveClips()` takes `playlists: [{ from, to }]` to move clips to other tracks, and
  `moveAutomation` (fact 174).
- `luna.presets.setFavorite(preset, on)` marks a preset a favorite;
  `query({ withDescriptions: true })` adds each row's `description`;
  `luna.presets.trackPresetPlugins(preset)` lists the plugins a track preset uses
  (facts 175-176).
- `plugin.sdkType` is the plugin's format as LUNA decides it (`uadx`, `vst3`, `au`, ...)
  (fact 177).
- `luna.gui.showPlugin()` and `hidePlugin()` take `contextType`, for an Add On in an alternate
  LUNA window (fact 178).
- `Luna.MockEngine` models all of the above, and takes `sdkType` in `addPlugin()`,
  `description` in `addPreset()` and `addTrackPreset()`, and `plugins` in `addTrackPreset()`.
- `luna.preferences.context(name)` keeps JSON values on the computer, across sessions and
  launches: `get(key)` and `set(key, value)` under one of LUNA's preference contexts. Contexts
  are shared and unprotected (any Add On can read and write any of them), so name yours after
  your Add On's id and keep secrets in `luna.secrets`. It initialises each preference before
  reading it, since LUNA reads a context from disk only then (fact 232).
- `track.postRecordCommands` sets what LUNA runs on each audio take once it lands
  (`Luna.POST_RECORD_COMMANDS`: `extract_lyrics`, `extract_chords`), and
  `track.instrumentDetermined` reads the instrument LUNA detected (fact 233).
- `node.commandEnabled(name)` follows whether LUNA would take a command now, as its own menus
  grey out (`session.context.commandEnabled('paste')`, fact 234).
- `luna.errors` lists LUNA's error notices (`Luna.ErrorNotice`: level, code, title, payload,
  groups), read-only (fact 235).
- `Luna.ChannelRef`, the type of an argument that takes a track, a bus or its uid (groups and
  `Luna.folderTree()`).

Changed
- `Luna.MockEngine.finishTake()` names a take's file `src_<track>_take<n>`, so takes on two
  tracks no longer share a file uid. A mock session's `session_package_path` is now its
  package's folder (`<directory_path>/<file_name>`).
- `transport.tempoPercent` and `session.soloMode` are writable.
- `Luna.MockEngine`'s `set_time_signature` places a signature at its bar's tick and moves the
  later ones, as LUNA does (fact 154).
- `track.duplicate()` takes `after`, the channel to put the copy after (fact 166).
- `setAutomationMode()` is on buses too: it moved from `Track` to their common base,
  `Channel` (fact 167).
- `Luna.MockEngine`'s `new_session` keeps the `session_package_uid` it is sent and lists the
  package under `/workspace/sessions/<uid>`; `open_session` names the session from that
  workspace row rather than its uid, and opening a package no longer resets its row.
  `addPackage()` takes `directoryPath` and `sessionType`.
- The line the skills, the scaffold READMEs and `llms.txt` ask agents to end with when the
  SDK could support a workflow better is now `LUNA BUILDER SDK IMPROVEMENT: <version>`
  (was `LUNA BUILDER SDK FEEDBACK:`); the LUNA Channel kit's skill points at the new line.

Fixed
- `luna.gui.chooseSavePath()` releases the dialog with `release_file_chooser`, the name LUNA
  honours, falling back to `release_save_dialog` on LUNA 3.0. Later LUNA builds keep
  `release_save_dialog` only as an alias due to be removed (fact 180).
- `workspace.query()`'s `sessionPackageUid` is documented as filtering only the `versions`
  and `tutorials` tables: LUNA ignores it for sessions.
- The docs said Windows loads Add On pages and serves media from `file://`. Since LUNA 3.1.2
  Windows uses `ua-content://` with web security on, as macOS does, so module scripts and
  `local_content_offset` work there too (docs/MANIFEST.md, docs/FILES.md, fact 114).
- docs/MANIFEST.md says LUNA refuses to install a `.lunaaddon` whose `html` page is missing,
  absolute or outside the Add On folder.

## 3.1.2 Beta 4

Changed
- The docs describe how LUNA 3.1.2 keeps an Add On's secrets, allowed servers and (macOS) web
  storage: for its install, the folder it is installed in, not its `id`, so another package
  declaring the same `id` gets none of them. A reinstall or an update starts with nothing, and
  removing the Add On deletes its secrets (docs/MANIFEST.md, "What an install keeps"; facts
  107 and 114). Add Ons should ask again for a key when `luna.secrets.get` answers `null`
  rather than assume it survives an update.
- `Luna.MockEngine` serves media URLs on the install host LUNA 3.1.2 uses,
  `ua-content://<id>_t<token>/...`; `engine.installTokens` pins a token.

Fixed
- `ua-builder install --force` on Windows copies over the installed folder in place instead of
  deleting and re-copying it. A new folder is a new install to LUNA 3.1.2, so every reinstall
  lost the Add On's secrets, allowed servers and web storage.

## 3.1.2 Beta 3

Added
- An `"Education"` Add On category, for Add Ons that teach music or LUNA: lessons and
  tutorials, ear training, theory and practice tools, and visual guides that show what is
  playing (docs/MANIFEST.md, "Categories"). `ua-builder` accepts it and
  `Luna.suggestAddOnCategories()` can suggest it. LUNA builds without it in their list show it
  after the others.

## 3.1.2 Beta 2

Changed
- The SDK now comes with the Supplemental Terms for LUNA Builder SDK
  (`SUPPLEMENTAL-TERMS.md`, in the package and the README) alongside the Apache License 2.0.
  Using or downloading the SDK means agreeing to both.

Added
- `session.selectTimeline({ tracks, startTick?, stopTick? })` points LUNA's edit selection at
  tracks on the timeline: the tracks, their active playlists and focus `timeline`, so
  `context.selectAll()` widens the range to their clips and `context.cut()`, `copy()`,
  `paste()`, `clear()` and `duplicate()` act on that range of those tracks and paste lands at
  the range start (fact 150).
- `Luna.Shortcuts` runs LUNA's edit commands too: `selectAll`, `cut`, `copy`, `paste`, `clear`
  and `duplicate`. They are off by default; pass `bindings: Luna.EDIT_SHORTCUTS` (Cmd+A,
  Cmd+X/C/V, Backspace or Delete, Cmd+D, as LUNA) to turn them on, and `prepare(command, session)` to
  point the selection at what the page shows before each one. Inside LUNA a page in front of
  another page needs them: LUNA's own edit keys act only while its timeline is showing.
- `Luna.MockEngine` models timeline select all, cut, copy, paste, clear and duplicate on the
  selection.
- `session.recordTakes`, the takes LUNA is recording right now, before they become clips
  (fact 149). Each `Luna.RecordTake` has its track (`trackUid`), `start` and a `stop` that grows
  as it records, and `forTrack(track)` finds a track's. An audio take's `audio` is the file
  being written, for `Luna.Waveforms` and `Luna.audioNsAtTick` like a clip's, and its waveform
  fills in as LUNA records; a MIDI take (`isMidi`) has `events` and `notes` as they are played,
  ticks from the take's start, a held note with no `stopTick` yet. A take is disposed when
  recording stops and the finished clip appears. `Luna.MockEngine` publishes takes while it
  records, and `engine.recordProgress()` and `engine.recordMidi()` move them on.
- `examples/server.html`, an Add On that calls a web server: its manifest entry lists
  `musicbrainz.org` in `network`, the page shows `addOn.network` and `addOn.networkAllowed`,
  searches MusicBrainz for a song, adds a marker named after a result, and logs the
  `securitypolicyviolation` LUNA raises for a server the manifest does not list.

## 3.1.2 Beta 1

Changed (breaking)
- An Add On page inside LUNA reaches no server but LUNA on this computer unless its manifest
  lists it in the new `network` field and the user allows it (fact 147). This covers `fetch`,
  XHR, `WebSocket`, images, media, fonts, styles, frames, workers and scripts, so a CDN must be
  listed too. Add `"network": ["api.example.com"]` to an Add On that calls a web API. A hosted
  `url` page must be `https` (or on this computer), and LUNA asks for its server before loading
  it. Needs a LUNA with the change; older LUNA releases ignore the field.
- `Luna.AddOn.target` is gone; use `Luna.AddOn.targets`, every host the Add On can be shown in,
  default first (`addOn.targets.value?.[0]` is the old single value for an Add On without
  `targets`). LUNA no longer reports a single `target` on `/gui/add_ons/<id>`, because a user
  can move an Add On between hosts. The host a page is in now is still
  `Luna.AddOnInstance.target` (`luna.gui.thisInstance()`). `Luna.MockEngine` Add On nodes carry
  `targets` instead of `target`, and `openAddOnInstance()` takes an optional `target`, one of
  them. Needs a LUNA with the change.
- `luna.gui.removeImportedAddOn(id)` is now `luna.gui.removeAddOn(id)`, and posts LUNA's
  renamed `/gui` `remove_add_on` command. It takes the same argument and behaves the same;
  rename your calls.
- LUNA's Add On Marketplace is now the Add On Showcase. Its `/gui` paths moved from
  `/gui/marketplace/add_ons` and `/gui/marketplace/packages` to `/gui/showcase/add_ons` and
  `/gui/showcase/packages`, and its DEV feature key from `add_ons_marketplace` to
  `add_ons_showcase`. `Luna.MockEngine.marketplace` is now `Luna.MockEngine.showcase`; rename
  it in tests. `luna.gui.installAddOn` and `luna.gui.removeAddOn` are unchanged.

Changed
- `min_luna_version` in the templates and the examples is now `3.1.2`, so an Add On scaffolded
  from now on will not open on an older LUNA. Add Ons already scaffolded keep the value in
  their own manifest.

Added
- Manifest `network` (docs/MANIFEST.md, "Network"): `"api.example.com"`, `"*.example.com"` or
  `"api.example.com:8443"`, over https and wss. `ua-builder` rejects a URL, a path, a bare or
  single-label name, a wildcard over a whole suffix, loopback, a bad port or a repeat, mirroring
  what LUNA drops, and rejects an `http` `url` off this computer.
- `Luna.AddOn.network` and `Luna.AddOn.networkAllowed`: the servers an Add On asks for and
  those the user allowed (fact 147).
- Manifest `requires_plugins` (docs/MANIFEST.md, Required plugins; fact 148): the plugins an
  Add On needs, each with `plugin_id` (one id or one per format), `name`, `min_version` and
  `optional`, top level or per entry. LUNA lists an Add On whose non-optional requirement is
  unmet disabled with "Requires <name> <version>", and will not open it; an optional one only
  adds the note. `ua-builder` checks the entries and warns about one without a `name`.
  `Luna.AddOn.requiresPlugins` reads them back, `luna.plugins.unmetRequirements(requirements,
  { blockingOnly })` applies LUNA's rule to the catalog, `Luna.Plugin.isAtLeast(minVersion)`
  checks one plugin, and `Luna.pluginVersionMeets(installed, min)` compares versions as LUNA
  does. `Luna.MockEngine.addPlugin()` takes a `version`. Needs a LUNA with the change.
- Manifest `targets`: every host, of `"window"`, `"browser"` and `"editor"`, a user can move the
  Add On between from its header, with `target` (when listed) or the first as the default
  (docs/MANIFEST.md, `targets`). `ua-builder` rejects an unknown name or `"app"` in it, warns
  about a repeat or a `target` it does not list, requires `width` and `height` when it lists
  `"window"`, and `install` names the default host's menu.
- `Luna.addOnTarget()`: the host LUNA loaded the page in, from the `target` it now puts on an
  Add On page's URL next to `port` and `add_on_inst`, read without connecting so a page can lay
  itself out for its host first. LUNA reloads the page when the user moves it to another host.
  `undefined` outside LUNA or on a LUNA without the parameter.
- Manifest `min_width`, `min_height`, `max_width` and `max_height` (whole numbers above 0) for a
  `"window"`: LUNA stops the user's resize at them (fact 143). `ua-builder` rejects a value that
  is not a whole number above 0 and a min above its max, and warns that they do nothing for
  another target. `Luna.AddOn.minWidth`, `minHeight`, `maxWidth` and `maxHeight` read what LUNA
  reports, `null` when not declared.
- `Luna.AddOnInstance` and `luna.gui.thisInstance()`: LUNA now gives every Add On page an
  `add_on_inst` in its URL and lists it under `/gui/add_ons/<id>/instances` (fact 143).
  `thisInstance()` finds the page's own, watched, with `target`, `width` and `height` following
  LUNA; `resize(width?, height?)` asks LUNA to resize a window, clamped to the manifest limits,
  and resolves with the size LUNA applied. `Luna.AddOn.instances` lists an Add On's open pages,
  and `Luna.MockEngine.openAddOnInstance()` / `closeAddOnInstance()` open one in tests.
- LUNA now saves a session's `"app"` Add On with it: the session reopens on the Add On when it
  was showing, and otherwise keeps it on the toolbar and in the view toggle (docs/MANIFEST.md,
  `target`). Needs a LUNA with the change.
- A `show_with_session` window's size, position and open state are now saved with each session
  rather than in LUNA's preferences (fact 143): reopening a session reopens the windows it had
  open, as the same `add_on_inst`, and a new session opens none. Needs a LUNA with the change.
- Manifest `categories`: one or more of `"AI Tools"`, `"Control"`, `"Create"`, `"MIDI"`,
  `"Recording"`, `"Editing"`, `"Mixing & Mastering"`, `"Workflow"`, `"Session Management"`,
  `"Import & Export"` and `"Utility"`, where the Showcase lists the Add On (docs/MANIFEST.md,
  "Categories"). In the `add_ons` shape a top-level one is the default for every entry.
  `ua-builder` rejects a name not on the list (suggesting the right spelling), a repeated one and
  an empty array, and `install` and `pack` warn about an Add On with none, suggesting some from
  its name and description. `ua-builder new --categories "MIDI,Workflow"` writes them, and
  without the flag prints suggestions. `Luna.AddOn.categories` reads what LUNA reports, `[]`
  when there are none and `undefined` on a LUNA older than the property.
  `Luna.ADD_ON_CATEGORIES` lists the categories with what each is for, `Luna.isAddOnCategory()`
  checks a name, and `Luna.suggestAddOnCategories(text)` guesses from a description. The
  create-add-on skill now asks the user to confirm categories.
- Manifest `unload_on_close` (boolean, default `false`) for `"window"`, `"browser"` and
  `"editor"` Add Ons: with `true` closing the Add On unloads its page, releasing a microphone,
  audio or timers it held, and opening it again loads the page fresh. Closing is the window's
  close button or menu toggle, a `show_with_session` window's session closing, and the
  secondary browser or editor panel closing or moving on; Hide Floating Windows and
  minimizing only hide the page. `ua-builder` rejects a non-boolean, and
  `Luna.AddOn.unloadOnClose` reads it. Needs a LUNA that reads the field; an older one ignores
  it and keeps the page loaded.
- MIDI SysEx, on LUNA builds that have it. `Luna.MidiInput` delivers whole SysEx messages from
  hardware: `input.onSysEx(device, (bytes) => ...)`, or `sysex: true` in `listen`'s options
  for `type: 'sysex'` messages in order with the rest. Handlers that do not ask never see one
  (fact 138). A clip's `MidiRow` has `sysex`, the message of a SysEx row (fact 139).
  `SendMidi.sendSysExToOutput(device, bytes)` sends one out of a MIDI output port, and checks it
  first: `0xf0`, data bytes 0-127, `0xf7`, at most `Luna.MAX_SYSEX_BYTES` (fact 140).
  `Luna.MockEngine.receiveMidi` takes a SysEx message, and `midiEdit` a `sysex` row.
  `examples/sysex.html` is a small SysEx librarian: log, hex dump, send hex, a `.syx` file or an
  Identity Request, with the reply decoded.
- `clip.midi.moveEvents(rows, byTicks)` moves MIDI rows other than notes (SysEx, CC, program
  change, pitch bend, aftertouch) by row id, in one post and one undo entry, keeping each row's
  id and bytes (fact 141). It refuses a note row, a row not in the clip, a fractional offset and
  a move before the clip's MIDI origin before sending anything. Needs a LUNA with the
  `move_midi_events` command; an older one answers with an error. `Luna.MockEngine` models it.

Fixed
- A plugin loaded with `slot.setPlugin()` into a slot that held it before came back with the
  old plugin's parameter values and power state, after `slot.clear()` or after an undo past
  the load, so a reload could print differently from a fresh load or not process at all.
  LUNA now starts the slot over: a clear, or a load into an empty slot, resets power,
  preset and parameters, and a swap to another plugin turns power on and clears the preset
  (fact 146). Needs a LUNA with the change. `Luna.MockEngine` turns power on and clears the
  preset the same way.
- Writing a whole number to a plugin's continuous parameter, such as `eq.gain.real.set(-3)` or
  `freq.real.set(400)`, was refused by LUNA (`uasrv.invalid_value`), and to its `value` was
  silently ignored, while `-3.5` worked. `Luna.Control` now sends every number written to a
  non-discrete control's `value`, `real` or `normalized` as a float literal; discrete controls
  keep their whole step values (fact 142). `Luna.MockEngine` refuses a bare whole number for a
  plugin parameter's `real_value`, as LUNA does.
- The examples' meters and playheads stuttered inside LUNA while it played. `mixer.html` and
  `sends.html` moved meter bars by `height`/`width`, and `arrangement.html`,
  `clip-editor.html` and `ruler.html` redrew their whole canvas to move the playhead. LUNA's
  macOS web view could not keep up (fact 145). Bars and peak lines now move by `transform`,
  and the playhead is its own element over the canvas. The new `docs/DRAWING.md` covers the
  rules, a meter and a playhead to copy, and how to measure in LUNA. The create-add-on,
  edit-clips and verify-add-on skills point to it.
- `clip-editor.html` dropped and remade every clip and segment subscription on every lane after
  each edit, which is O(clips) work per edit and the pattern Add Ons should not copy. It now
  keeps subscriptions per clip and per segment, diffed by id when a lane's list changes:
  an edit subscribes only what it added and releases only what it removed.

## 3.1.1 Beta 2

Changed (breaking)
- `session.newTrack()` resolves to the new tracks, a `Luna.Track[]` (one per `count`), listed in
  `session.tracks` with their properties loaded, instead of LUNA's raw reply. There is no need
  to diff `session.tracks` or find the track by name. Replace `reply.uid` with
  `const [track] = await session.newTrack(...)` and `track.id`.
- `session.insertClip()` resolves to the new `Luna.Clip`, listed in its playlist's `clips` with
  its properties loaded, instead of LUNA's raw `{ uid }`. Replace `reply.uid` with `clip.id`.
- Inside a batch `session.transaction()`, LUNA holds the new tracks and clips back until the
  commit, so both resolve at once to objects whose `id` is set and whose props read
  `undefined` until then. They are the same objects `session.tracks` and `playlist.clips` list
  afterwards, so `newTrack` then `insertClip({ trackUid: track.id })` still makes one undo entry
  (fact 135).
- `timeline.tempoAt()`, `timeline.seconds()`, `timeline.tickAtSeconds()`,
  `musical.tempoAt()` and `Luna.audioNsAtTick()` throw `Luna.Error` with code `unavailable`
  while the tempo map is not loaded, instead of answering at 120 BPM. A tempo event whose BPM
  has not been read yet no longer counts as 120 either. A page that read them before
  `session.ready()` got a wrong tempo with no warning, and planned clip lengths from it; await
  `session.ready()` (which `luna.session()` does) or check `timeline.tempoLoaded`.
  `marker.seconds` reads `undefined` until then, and `Luna.compiledClipAudio()` gives
  `undefined` (an outline) for a stretched clip on an older LUNA.

Changed
- `Luna.MockEngine` numbers `order` as LUNA does: one 1..N across tracks and buses together
  (it counted each from 0), folders followed by their contents, renumbered after a delete, and
  it answers `change_order` (fact 137). A test that compared `order` values may need new ones.
- `Luna.MockEngine` maps faders through LUNA's real tapers instead of its own stand-in, and
  honours a control's `taper`. Mock faders now rest at 0 dB = 0.7818… normalized (was 0.78),
  and normalized 0 is -144 dB (was -96). A test that compared with those numbers should use
  `Luna.Taper.named('+12').toNormalized(db)` instead (fact 134).

Added
- Folder tracks (fact 136). `session.newFolder({ name, mode, stemFormat, folderUid })` makes
  a folder track in one undo step and resolves to it, a `Luna.Bus` whose `isFolder` is true:
  `mode: 'summing'` (the default) makes it the bus for what is inside it, `'container'` only
  groups. `session.moveToFolder(items, folder, { after })` moves tracks and buses (folders with
  their contents) into a folder, or to the root with `null`, just after `after` or first, and
  resolves once the folders and the order show it; a folder's contents stay inside it even when
  they are listed too. `bus.setFolderMode(mode)` changes
  a folder's mode, or turns an aux bus into a folder and back. `session.folders` lists the
  folders and `session.folderContents(folder)` what is directly inside one (or at the root),
  in LUNA's order. `session.newTrack({ folderUid })` already placed new tracks in a folder.
  LUNA reroutes main outputs as things move: to the nearest summing folder, else the master.
  New types `Luna.NewFolderOptions` and `Luna.MoveToFolderOptions`. `Luna.MockEngine` models
  all of it, apart from the order.
- `session.channelsInOrder`: every track and bus in LUNA's order. One `order` runs 1..N
  across tracks and buses together, each folder followed by what is inside it (fact 137);
  `tracksInOrder` is the same order without the buses.
- `session.reorder(items, { after })` moves tracks and buses (a folder with its contents) to
  just after `after`, or first, in one undo step, and resolves once the new order shows. It
  never changes folder. LUNA ignores an unknown id without an error, so `reorder` rejects one
  with `out_of_range` before posting. New type `Luna.ReorderOptions`.
- `examples/order.html`: every track and bus in LUNA's order with its `order` number,
  rearranged by drag and drop, in and out of folders. Click, Cmd/Ctrl-click (gaps allowed) and
  Shift-click select; the selection drops above or below any row, or inside a folder, as one
  block in one undo entry (`session.moveToFolder()`). Below a folder's last row the pointer's
  left-right position picks in the folder or after it. ▲/▼ step one row, and rows flash when
  LUNA renumbers them.
- `examples/folders.html`: the session as a tree of folders, with forms to make a folder and
  a track inside one, a "Move to…" and ▲/▼ on every row, a mode picker on every folder, and
  where each main output goes.
- `timeline.tempoLoaded`: whether the tempo map has an event with a loaded BPM, so the
  conversions above can answer. `timeline.onChange` fires when it becomes true.
- `session.insertClip()` options `layer`, `lengthFollows` (`'ticks'` or `'time'`), `algType`
  (LUNA's time-stretch algorithm, such as `'varispeed'` or `'ua_stretch'`) and `copyOf` (a
  `Luna.Clip` to copy, with its gain, fades, warps and MIDI). With `copyOf`, `sourceUid`,
  `sourceStartNs`, `sourceStopNs` and `name` default to that clip's (fact 135). New types
  `Luna.InsertClipOptions`, `Luna.LengthFollows` and `Luna.AlgType`.
- `Luna.MockEngine` answers `new_track` with `{ uid }` (an array for `count`) as LUNA does,
  instead of `{ track_uid }`; models `insert_clip`'s `layer` (default: above the clips it
  overlaps), `length_follows`, `alg_type` and `clip_uid`; and answers `get_clip_info` with the
  clip's `playlist_uid` and `track_uid`.
- `Luna.Taper`: LUNA's fader tapers, the tables that map a fader's 0..1 position to dB.
  `toNormalized(db)` and `toDb(normalized)` convert as LUNA does, and `marks()` (or
  `marks({ compact: true })` for a short fader) gives the dB values LUNA's mixer draws hash marks
  at, so a page can draw a fader scale that matches LUNA. `Luna.Taper.named(name)` gives one
  by name (`+12`, `+18`, `+6`, `+0`, `API`, `+12Neve`, `preamp`, `volt_monitor_gain`); an
  empty or unknown name gives `+12`, as in LUNA (fact 134).
- `control.taper`: the taper a gain-type control (gain, gain trim, input trims) uses, `null` on
  pans, switches and plugin parameters. It changes when LUNA swaps it, as it does when a
  summing console goes on a bus input (API Summing makes that bus's faders `API`; on the master
  bus, every fader's). LUNA keeps the dB and moves the fader, so redraw from `normalized`.
- `docs/FILES.md`: "Add a file to the session without a clip". `session.uploadFile()` (a
  `File`) and `session.importPath()` (a path) add an audio source listed in `session.sources`
  without putting a clip on the timeline; place it later with `session.insertClip()`.
  `session.importFile()` differs: it runs LUNA's File > Import, which always makes a clip.

Fixed
- `effect.in` read the bypass control's polarity the wrong way round, so a plugin that was IN
  and processing read as bypassed, and a bypassed one as IN. It now reads it as LUNA's mixer
  does: when `bypassControlActiveLow` is true a nonzero value is IN; when it is false or
  `null`, zero is IN. `effect.setIn()` was not affected. `Luna.MockEngine` had the same
  inversion and now loads a plugin IN with LUNA's raw value, and `set_inserts_in_out` applies
  the polarity as LUNA does, so a test that wrote the bypass control's raw value directly
  may need its value flipped (fact 29).
- `examples/files.html` no longer leaves an unhandled rejection when a session it is switching
  to fails to load (closed in LUNA, or the connection dropped); it shows the error instead.

## 3.1.1 Beta 1

The SDK's version now follows LUNA's: this is the SDK for LUNA 3.1.1. Versions before it
(up to 0.2.1) used their own numbering.

Changed (breaking)
- Session preferences are now **session storage**, to keep them apart from LUNA's own
  preferences (`luna.preferences`) and to say what they hold: an Add On's data, not only its
  settings. The three levels are now context, record and field (fact 129):

  | Before (0.2.x) | Now |
  |---|---|
  | `session.preferences` (`Luna.SessionPreferences`) | `session.storage` (`Luna.SessionStorage`) |
  | `session.preferences.context(name)` (`Luna.PreferenceContext`) | `session.storage.context(name)` (`Luna.StorageContext`) |
  | `context.preferences` (names of its preferences) | `context.records` |
  | `add(preference, property, value?, options?)` | `add(record, field, value?, options?)` |
  | `set(preference, property, value, options?)` | `set(record, field, value, options?)` |
  | `remove(preference, property?, options?)` | `remove(record, field?, options?)` |
  | `value(preference, property)`, `clear(options?)` | unchanged |
  | `Luna.PreferenceEditOptions` | `Luna.StorageEditOptions` |
  | `/sessions/<uid>/preferences/<context>/<preference>/<property>` | `/sessions/<uid>/storage/<context>/<record>/<field>` |
  | `add_preference`, `set_preference`, `remove_preference` with `{ context, preference, property }` | `add_field`, `set_field`, `remove_field` with `{ context, record, field }` |

  The methods take the same arguments in the same order, so moving an Add On is a rename:
  `session.preferences` becomes `session.storage`, and `.preferences` on a context becomes
  `.records`. Code that posts the commands with `luna.raw` also renames the path, the
  commands and the `preference` and `property` arguments.

  **Data is kept.** LUNA renames what a session already stored the first time it opens the
  session, so an Add On finds its data under the same context, record and field names, and
  undoable edits made before still undo.

  **LUNA versions.** This SDK needs a LUNA with session storage. A LUNA built with session
  preferences, or an older one, has no `storage` node: `load()` still resolves and finds
  nothing (fact 10), and `add` rejects with `uasrv.invalid_object` (fact 11). An Add On that
  must also run there catches that rejection and falls back, for example to `localStorage`.

Fixed
- A session storage `set` (in 0.2.x, a session preferences `set`) whose value has a key set to
  `undefined`, such as `{ cursor: undefined }`, waited 4 s and then rejected with `no_effect`,
  although LUNA had stored it. LUNA keeps values as JSON, which drops such keys, so the SDK
  waited for a value LUNA could never show. It now compares with the value as JSON and resolves
  at once. An Add On that saves in a queue, one write after another, was held up 4 s per such
  write, and lost what was still queued when the session closed. `Luna.MockEngine` now keeps
  storage values as JSON too, as LUNA does (fact 129).

Changed
- macOS: when the LUNA Add Ons folder (`/Library/Application Support/Universal Audio/LUNA/Add
  Ons`) is missing or not writable, `ua-builder install` asks once for an administrator password
  and sets it up for every user on the Mac, as LUNA now does: owned by root, group
  `staff`, with an inherited ACL that lets every local account add, change and remove Add Ons.
  After that no install needs a password. `ua-builder doctor` reports a folder that still needs
  it, and the setup installer sets it up the same way instead of handing it to one user.
- Windows: LUNA's Add Ons folder moves to `%ProgramData%\Universal Audio\LUNA\Add Ons`, one
  folder for every account on the PC, matching LUNA. When it is missing or not set up for every
  user, `ua-builder install` shows one UAC prompt and grants every local account Modify on it,
  inherited, as LUNA does; after that no install needs one. `ua-builder doctor` reports a
  folder that still needs it and no longer creates it, and the setup installer leaves it to
  LUNA. Add Ons in the old `%LOCALAPPDATA%\Universal Audio\LUNA\Add Ons` are not moved:
  reinstall them.
- `luna.gui.serveMediaFile(addOnId, path)` serves **any** file in a blessed folder, whatever its
  type (JSON, text, images, PDFs as well as media), so a page can load everything in a folder
  the user let Add Ons read. Hidden files below the blessed folder (`.git`, `.env`) and links
  that lead out of it are not served; outside the blessed folders only audio, video and MIDI
  are, as before (fact 133). Needs a LUNA with blessed folders; an older one serves media only.
- Picking a folder with `luna.gui.chooseFolders()` or dropping one on an Add On no longer lets
  `listFiles` read it at once: LUNA first asks the user ("Allow Add Ons to Read a Folder"),
  once for all the folders. With DON'T ALLOW the page still gets the paths, for `importPath`,
  but `listFiles` refuses them with `uasrv.not_permitted`; check `luna.gui.blessedFolders`.
  The mock's `blessAnswer` answers for the dialog too (fact 133).
- The folders `listFiles` may read are now called the **blessed folders**. LUNA lists them in
  Settings > Add Ons > FOLDERS, where the user adds them (a folder dialog or a drop) and
  removes them one at a time; FORGET FOLDERS is gone (fact 133).
- `luna.gui.serveMediaFile(addOnId, path)` serves MIDI files too: `.mid` and `.midi` that
  start with a Standard MIDI File header (`MThd`), on a LUNA built with it. Read the bytes with
  `XMLHttpRequest` and parse them; a media element does not play MIDI (fact 114).

Added
- `luna.gui.blessedFolders` (with `luna.gui.watchBlessedFolders()`): the folders the user lets
  every Add On read, as absolute paths, following LUNA (fact 133).
- `luna.gui.addBlessedFolder(path)` asks the user to let every Add On read a folder; LUNA shows
  its own prompt, with DON'T ALLOW as the default, and the answer arrives in
  `blessedFolders`. It rejects with `uasrv.not_permitted`, without asking, for a disk's root,
  the home folder or a folder holding it, `~/Library`, or a folder the user refused earlier in
  the session. `luna.gui.removeBlessedFolder(path)` removes one without asking.
- `luna.gui.listAllFiles(path)` lists everything below a blessed folder in one call: each
  folder followed by its contents, every entry with its `relativePath`, hidden entries left
  out and links to folders not followed. `truncated` is true past LUNA's 10,000-entry limit
  or 5 seconds of reading.
  New type `Luna.NestedFileEntry`.
- `examples/files.html` has a second tab, **Folders**: a Finder-style window over the blessed
  folders, with a sidebar tree of `blessedFolders` and the folders inside them, back, forward, up and a path bar, each
  entry's kind, a "not available" view for a folder that is gone or no longer blessed (with
  "Ask LUNA for access…", or "Remove from Blessed Folders" for one that is gone), a ✕ that
  removes a blessed folder after a second click (`removeBlessedFolder()`), and Import for audio files onto a new track at the playhead. The
  File routes demo is the first tab, unchanged.
- `Luna.MockEngine` models the blessed folders: `blessAnswer`, `blessRequests`, `listLimit`,
  the `/gui/add_ons` `blessed_folders` property, and serving any file in one.
- Manifest `fixed_size` (boolean, default `false`) for `"window"` Add Ons: with `true` the
  window always opens at the manifest's `width` and `height` and has no resize controls (no
  resizable edges, no maximize button, and on macOS a greyed-out zoom and full-screen button).
  LUNA keeps restoring its position but not a saved size or full screen. `ua-builder` rejects a
  non-boolean, and `Luna.AddOn.fixedSize` reads it. Needs a LUNA that reads the field; an older
  one ignores it and the window stays resizable.
- Manifest `run_hidden` (boolean, default `false`), for any target: with `true` LUNA keeps the
  page running at full speed while it is hidden (another page in front, its window closed,
  LUNA covered) instead of slowing its timers and suspending it. For Add Ons that keep time,
  such as a sequencer. `ua-builder` rejects a non-boolean, and `Luna.AddOn.runHidden` reads it.
  Needs a LUNA that reads the field; an older one ignores it and the page sleeps when hidden.
- Track presets, as LUNA's New Track From Preset browser offers them (fact 132).
  `luna.presets.trackSelection({ category })` is a live selection over track presets by
  category (`Luna.TRACK_PRESET_CATEGORIES`: Audio, Instrument, Bus, Multi-Track, or `null` for
  all), tags and search text; with all or Instrument it also lists installed instrument
  plugins' presets, marked `isInstrumentPreset` and named with their plugin (`pluginId`,
  `pluginName`), so a track can be made from a synth patch.
  `session.newTrackFromPreset(row)` makes the track (or tracks) in one undo step and resolves
  to them; `track.loadPreset(row)` replaces a track's preset, as the track header's PRESETS >
  Assign does; `track.presetUid` and `track.presetName` say which preset it has.
  `luna.presets.query` takes `includeInstrumentPresets`, and `luna.presets.trackTagGroups()`
  gives the tag groups. `examples/track-presets.html` is the whole flow.
- `luna.gui.installAddOn({ id })` or `({ url })` installs Add Ons as LUNA's Settings > Add Ons
  > MARKETPLACE does: by marketplace package or Add On id, from the latest release of a
  public GitHub repo, which LUNA lists in its marketplace and installs, or from a Google
  Drive, iCloud Drive or Dropbox share link to a `.lunaaddon` shared with anyone who has the
  link. A link that installs is saved, and LUNA's marketplace lists it from then on.
  `luna.gui.removeImportedAddOn(id)` forgets one. LUNA asks the user to
  confirm; the call resolves as LUNA starts, so watch `luna.gui.addOns` for the result. Needs
  a LUNA with its Add On marketplace; another rejects with `Luna.Unsupported` (fact 128).
  `Luna.MockEngine` models it: `marketplace`, `installingPackages`, `importedPackages`,
  `addOnInstalls`.
- `luna.gui.uninstallAddOn(id)` asks the user to remove an installed Add On. LUNA shows its
  own prompt, so a page cannot remove one silently; on approval LUNA closes the Add On,
  deletes its folder (with any Add On installed in the same folder) and rescans. A
  `ua-builder install` symlink loses only the link, never the project. Add Ons built into
  LUNA are refused. Resolves as the prompt opens, so watch `luna.gui.addOns` for the result.
  An older LUNA rejects with `Luna.Unsupported` (fact 130). `Luna.MockEngine` models it:
  `builtInAddOns`, `uninstallAnswer`, `addOnUninstalls`.
- `addOn.version` (the manifest's) and `addOn.installedFrom` (`'folder'`, `'link'` or
  `'built_in'`) on `luna.gui.addOns`, so a page can offer an update when a newer release is out
  and offer Remove only where `uninstallAddOn` allows it. `version` follows a replace.
  `undefined` on an older LUNA (fact 131).
- `luna.plugins.query()` asks LUNA for installed plugins by search text, categories and
  favorites, and with `insertType` (and a channel) only those that slot takes.
  `effect.validPlugins()` does that for one slot: what LUNA's plugins browser offers there, an
  instrument slot listing instruments, an effect slot effects that run in the channel's
  format. LUNA decides; the SDK filters nothing. Needs a LUNA with `/plugins/query`; an older
  one rejects with `Luna.Unsupported` (fact 127).
- `examples/inserts.html` picks plugins that way: a target slot (the next empty one, a given
  effect slot, or the instrument slot), search text, a category and Favorites, and the list is
  what LUNA offers that slot on that channel. On an older LUNA it falls back to the catalog.
- Plugin editor windows (fact 126): `effect.openEditor()` and `effect.closeEditor()` open and
  close the plugin's window in LUNA, as clicking it in LUNA's mixer does, and resolve once
  LUNA shows the change; `effect.editorOpen` follows the window, whoever opens or closes it.
  Without an `Effect`: `luna.gui.showPlugin(channelUid, slot)`, `luna.gui.hidePlugin(...)` and
  `luna.gui.pluginWindows`. `session.ready()` now also follows `/gui/plugin_windows`. Needs
  a LUNA that has them; an older one rejects with `Luna.Unsupported`, and `editorOpen` stays
  `undefined` there.
  `examples/inserts.html` shows it: click a plugin's name to show or hide its window, and the
  name stays lit while the window is open.

Documentation
- Session storage: a context is any name without `/`, not only the Add On's id. The docs
  now show an Add On using one context per kind of data (`com.example.seq.tracks`), a
  record per item and a field per part, instead of one record in one value (fact 129).
- `docs/FILES-GUIDE.md`, a walkthrough of getting files in and out of an Add On: picking,
  dropping, folders and media by path, with recipes, a common-mistakes table and testing
  notes. `docs/FILES.md` points to it.

## 0.2.1

Changed
- `luna.gui.listFiles(path)` lists only folders the user gave LUNA, and the folders inside
  them: one picked with `chooseFolders()` or dropped on an Add On (`Luna.onPathDrop()`). Any
  other path rejects with code `uasrv.not_permitted`, before LUNA looks at it, so a page can no
  longer walk the disk and then serve or import what it finds. LUNA keeps the folders across
  restarts, at most 64, until the user clicks FORGET FOLDERS in Settings > Add Ons (fact 106).
  `Luna.MockEngine` models it: `grantedFolders`, `grantFolder()`, and `show_folder_dialog`
  grants what it picks. `examples/browse.html` explains a refusal and opens a dropped folder.

Added
- Optional `description` manifest field: what the Add On does, as a string or an array of
  strings that LUNA concatenates with no separator (write `\n` in the text for a new line), so
  long text can span lines of JSON. `ua-builder install` / `pack` reject any other value. LUNA
  reports it as the `description` property under `/gui/add_ons/<id>`, read as `description` on
  `luna.gui.addOns` items (`''` when the manifest has none). `ua-builder new --description "Text"`
  writes it; without the flag it is left out. In the `add_ons` shape a top-level `description`
  is the default for every entry without its own, as `manufacturer` is.

## 0.2.0

Added
- `luna.midiDevices`: the MIDI devices LUNA sees, as `Luna.MidiDevice` nodes with `name`,
  `midiDeviceType`, output lateness, MIDI clock settings and the last note and controller
  received (fact 123). LUNA lists `All` and `None` beside the real devices; `isPhysical` is
  false for those two. `watch()` it to follow devices plugged in or removed; its `onChange` also
  fires when a new device's name and ports arrive, which LUNA sends just after the device.
  `Luna.LUNA_DEVICE_UID` is LUNA's own device. `Luna.MockEngine.addMidiDevice` adds one.
- `midiDevice.inputPorts` / `outputPorts` (and `inputPort` / `outputPort`, the first of each):
  `Luna.MidiPort` nodes whose `uid` is the engine node MIDI from or to the device passes
  through. They need a LUNA that publishes MIDI ports; on an older one both lists are empty.
  A device with no MIDI out has no output port.
- `Luna.SendMidi` sends to MIDI hardware: `sendNoteToOutput`, `sendControllerToOutput`,
  `sendProgramChangeToOutput` and `sendMidiToOutput` (any 3 bytes) take a `Luna.MidiDevice`, one of
  its output ports, or a port uid, and send out of that device's MIDI out (fact 124). Notes,
  controllers and program changes take a channel. `Luna.MockEngine.midiSent` records them with
  `outputPortUid`.
- `Luna.QwertyMidi.handleKeyDownToOutput(e, device, channel?)` plays the computer keyboard out of
  a MIDI device's output port; `handleKeyUp` and `releaseAll` send each note-off where its
  note-on went.
- `Luna.MidiInput` receives live MIDI from MIDI hardware: `listen(target, handler)` takes a
  `Luna.MidiDevice`, one of its input ports, or `'all'`, and calls the handler with each channel
  message (`type`, `status`, `channel`, `data1`, `data2`, `time`, `port`) until the returned
  function is called. `onNote` and `onControlChange` filter; `onGap` reports missed batches.
  Needs a LUNA that publishes `midi_events` on MIDI input ports (fact 125); MIDI the Add On
  sends is not echoed. `Luna.MockEngine.receiveMidi` plays a device's MIDI in tests.
- Preset selection, as LUNA's plugin pages offer it (facts 120-122). `luna.presets.query` takes
  `tags` (all of them, or any with `matchAnyTag`) and `withTags`, which puts each preset's tags
  on its row. `luna.presets.tagGroups(pluginId)` reads the plugin's tag groups (for example
  Paradise's `TYPE`, `GENRE`, `DESCRIPTION`). `luna.presets.recommend(pluginId, text)` asks UA
  Assistant for the presets that best match free text, with `uid`, `name` and `score`.
  `luna.assistant.enabled` says whether UA Assistant is connected, which recommendations need.
  `slot.loadPreset(uid)` loads a preset onto the plugin already in a slot.
- `luna.presets.selection(pluginId)`: a live `Luna.PresetSelection` with writable `search`,
  `tags` and `matchAnyTag`, and `presets`, `recommendations` and `groups` that follow them.
  Typing is debounced, a reply that a newer request overtook is dropped, and recommendations
  keep only presets carrying the selected tags. `examples/presets.html` shows it with a search
  box, tag chips and one-click loading.
- `Luna.MockEngine`: `addPreset(..., { tags })`, `addPresetTagGroup`, `setAssistantEnabled`,
  `setPresetRecommendations`, and the `preset_recommendations` and per-plugin `load` commands.
- `docs/CLIPS.md`: drawing and editing clips, waveforms, MIDI notes, fades and crossfades as
  LUNA does, with every pitfall measured while building `examples/clip-editor.html`, and the
  `edit-clips` skill that walks an agent through it. `docs/llms.txt` points agents at both and
  no longer suggests drawing raw clips; `test-add-on` and `verify-add-on` say how to make a
  test prove something and how to leave a session clean after edits that render.
- `playlist.compiledClips`: what a lane actually plays, as `Luna.CompiledClip` segments that
  never overlap, because LUNA has already given each stretch to the clip on the highest layer
  (fact 116). Loading it asks LUNA to publish them for that lane. Each segment has `clipUid`,
  `start`/`stop`, its own `sourceStart`/`sourceStop`, the crossfade-widened
  `fullStart`/`fullStop`, and `fadeIn`/`fadeOut` (`{ uid, start, stop, shape, curvature,
  crossfade, contributorClipUid }`, or `undefined`). `inOrder()` and `ofClip(uid)` sort them by
  time. On a LUNA that does not report fades, `reportsFades` is false.
- Clip editing, each one undo step (fact 117): `clip.move(toTick, { copy })`,
  `clip.duplicate()`, `clip.split(ticks)`, `clip.slip(byNs)` (moves the audio inside the clip),
  `clip.setMuted(muted)`; on a lane, `playlist.split(ticks)` and `playlist.heal(start, stop)`.
  Selection-based commands put the user's selection back afterwards.
- Fade editing (fact 117): `clip.setFadeIn`/`setFadeOut(lengthTicks, { shape })`,
  `clip.crossfade(next, lengthTicks, { align, shape })` (centred, before or after the edit),
  `clip.removeFadeIn`/`removeFadeOut`/`removeCrossfade(next)`,
  `session.setFadeCurve(fades, { shape, curvature, reset })`, and on a lane
  `playlist.addFades({ startTick, stopTick, lengthNs, shape })` and `playlist.deleteFades(start, stop)`.
  `Luna.MockEngine` models them all.
- `context.select` also takes `playlistUids` and `focus`.
- `Luna.compiledClipAudio` draws each piece of a time-stretched clip from its own render.
  LUNA renders every compiled piece separately, so the clip's render covered only its first
  piece, and a later piece (a stretched clip with another clip over its middle) drew nothing
  (fact 116). Compiled clips gain `renderSourceUid`, `renderSourceStart` and
  `renderSourceStop`; on a LUNA that does not report them, later pieces draw as outlines.
- `clip.slip` refuses with `out_of_range` a slip later than the source has audio for, which
  LUNA would answer as a success and ignore (fact 117).
- `Luna.compiledClipAudio(timeline, segment, clip, sources)`: the audio one segment plays,
  for drawing its waveform with `Luna.audioNsAtTick` anchored at the segment.
- `examples/clip-editor.html`: multi-track clip and fade editing over the compiled clips. Drag
  a clip to move it, its edges to trim it, its corner handles for fades and the handle on an
  edit for a crossfade; a panel covers split, duplicate, mute, slip, heal, layering, fade shape
  and curve, and whole-lane fades.
- `Luna.MockEngine` publishes compiled clips once a client turns them on;
  `new Luna.MockEngine({ compiledClipFades: false })` models a LUNA without the fade data.

- `session.transactionMode`: `'batch'`, `'continuous'`, or `undefined` outside a transaction;
  the `Luna.TransactionMode` type.
- `Luna.SendMidi`: plays MIDI on a track live, the way a keyboard would, without writing to a
  clip (fact 108): `sendMidiNote`, `sendMidi` (any 3 bytes), `sendController`, `sendProgramChange` (with bank
  select), `sendNoteToTracks`, `sendDeviceNote` and `sendAllNotesOff`. A value out of range
  rejects with `out_of_range` before anything is sent. `sendNoteToTracks` sends one message per
  track, because LUNA's multi-track form reports an error even when it worked (fact 109).
- `Luna.QwertyMidi`: the computer keyboard as a MIDI keyboard (A-; and W-P play notes, Z/X
  step the octave, C/V the velocity). `octave` and `velocity` are
  props; handled keys are claimed with `preventDefault()` so LUNA does not also act on them;
  keys pressed with Cmd, Ctrl or Alt, or typed into a text field, are left alone; `releaseAll()`
  sends the note-offs a lost focus swallows.
- `Luna.MockEngine` accepts `send_midi` and `send_midi_all_notes_off`, and records what it
  delivered in `engine.midiSent`.
- `luna.gui.serveMediaFile(addOnId, path)`: the URL your Add On's page plays or reads a
  local audio or video file from, given its path from `chooseFiles`, a path drop, or a path
  saved in `session.preferences` (fact 114). Only real media is served, to that Add On only;
  on macOS the URL supports byte ranges, so video seeks without reading the whole file.
  `Luna.MockEngine` models it with `engine.mediaFiles` and records `engine.mediaServed`.
- `session.preferences`: settings an Add On keeps with the session, so they come back when it
  is opened again (fact 110). `session.preferences.context('com.example.my-add-on')` gives a
  `Luna.PreferenceContext` with `add`, `set`, `remove`, `clear` and `value(preference,
  property)`, a live prop of any JSON value. Edits stay out of the undo history unless
  `{ undoable: true }`. `Luna.MockEngine` models the three commands.
- `session.musical.keySignatureAt(tick)`: the key signature in effect at a tick.
- `Luna.MockEngine.addMidiClip(sessionUid, trackUid, { startTick, stopTick })`: an empty MIDI
  clip for tests, since `insertClip` cannot make one.

Changed
- The docs and skills now say to use `Luna.MidiInput` for live MIDI input, not Web MIDI
  (`navigator.requestMIDIAccess()`), which LUNA's macOS web view does not have. `docs/RECIPES.md`
  has a thirteenth prompt, a MIDI monitor built on it.
- `examples/clip-editor.html` selects the piece of a clip that was clicked, as LUNA does,
  rather than the whole clip: where another clip lies on top, only the clicked piece is
  highlighted, Duplicate copies that piece, and crossfade and curve controls act on its edits.
- Compiled clips gain `needsRender`, and `Luna.compiledClipAudio` returns `undefined` for a
  piece that plays a rendering LUNA is still making, instead of the original file at the wrong
  scale (fact 116). Both example timelines hold a piece's last waveform while its new
  rendering is made, so drawing a crossfade no longer shows the old waveform, then the
  original, then the new one.
- `examples/clip-editor.html` no longer flickers after an edit: a drag's preview stays up
  until the edit's result is painted, where the clip used to snap back to where it was for a
  frame or two, and the view keeps its start when an edit lengthens the session instead of
  sliding sideways. `examples/arrangement.html` keeps its view the same way when LUNA's edits
  lengthen the session.
- `compiledClip.crossfade(next, lengthTicks, { align, shape })` and
  `compiledClip.removeCrossfade(next)` crossfade the segments either side of an edit, which
  also covers overlapping clips: a clip on top over the middle of another crossfades where it
  begins and where it ends (fact 117). `examples/clip-editor.html` puts a crossfade handle on
  every edit between audio clips, butted or overlapping, and its crossfade buttons use the
  selected clip's next edit.
- `compiledClip.move(toTick, { copy })` moves what shows of a clip, as dragging it in LUNA
  does (fact 119): a clip that carries on under another is split at that edge when it shows
  again, and trimmed to it when the rest is hidden; a clip lying on top stays put. Resolves
  to the moved piece. `examples/clip-editor.html` drags pieces this way; before, dragging a
  clip moved its hidden parts and any clip on top of it too. The mock models it.
- `examples/arrangement.html` and `examples/clip-editor.html` draw a MIDI clip's notes: a bar
  per note in the track colour, pitch scaled to the clip's own range, velocity as opacity,
  muted notes faint, following note edits made in LUNA.
- `clip.setFadeIn`, `setFadeOut` and `crossfade` reject a MIDI or video clip with `unavailable`:
  LUNA fades audio clips only, and answers a fade on any other with success and no change
  (fact 117). `examples/clip-editor.html` gives such clips no fade handles or fade settings.
- `examples/clip-editor.html` shows what a drag or click would do: a hand over a clip (closed
  while dragging), bracket pointers where it trims, ramp and cross pointers over the fade-in,
  fade-out and crossfade handles, a text cursor over empty lane space and a busy pointer while
  LUNA answers, each with a tooltip.
- `examples/arrangement.html` and `examples/clip-editor.html` draw fades after every segment,
  so the half of a crossfade that reaches past the edit is no longer painted over by the next
  segment, and draw a crossfade as its two crossing ramps without shading.
- `examples/arrangement.html` and `examples/clip-editor.html` fill waveforms in the track's
  colour (`channel.color`), following a recolour live; a muted clip is drawn faded.
- `examples/arrangement.html` draws each lane's compiled clips, so a clip on top hides the
  one beneath, and draws their fades and crossfades.
- `midi.deleteNotes`, `midi.setMuted` and `midi.setVelocities` run inside a batch
  `session.transaction()` instead of refusing with `busy`, so rewriting a clip's notes
  (`deleteNotes` then `clip.addNotes`) is one undo step (fact 74). LUNA holds a batch's pushes
  until the commit, so they no longer wait for the lists to change inside one.
- A continuous `session.transaction(name, fn, { continuous: true })` now asks LUNA to notify
  the undo that replaces each step. Without it, rows a step's undo deleted stayed visible to
  every client, so repeated `createNotes` left every take behind (fact 115).
- `lane.createNotes` runs inside a continuous transaction, where each call replaces the last
  take: one undo step for a regenerated preview. Inside a batch it still refuses, now naming
  `clip.addNotes` as the alternative.
- `session.musical.setKeySignature` checks its arguments (`out_of_range` for a value outside
  -7..7, a non-boolean `isMinor` or a non-integer tick) and resolves to the key signature once
  LUNA lists it, instead of to the raw reply. One already at that tick is rewritten in place
  (fact 113).
- `Luna.parseChord` reads a lowercase root or bass as the note (`am7`, `f#m/c#`) and ignores
  spaces around the slash (`C / E`). Words such as `bridge` and `chorus` are still text.

Fixed
- `sendDeviceNote` documentation: a device name feeds the note into LUNA as that device's input;
  it does not play the device.
- `Luna.MockEngine` now follows LUNA's `create_note` (fact 111): it takes session ticks,
  writes each note into the clip under its note-on rather than the lane's first MIDI clip,
  makes a bar-aligned clip named after the track when there is none, and puts session ticks
  in the selection. MIDI row ids are unique across a session's clips, as in LUNA.
- `Luna.MockEngine` refuses an `insert_clip` with no `source_uid` with
  `uasrv.invalid_property`, as LUNA does (fact 112); before, a sourceless MIDI clip succeeded
  on the mock only. `set_key_signature` now writes a row instead of doing nothing.
- Docs: `createNotes` writes every note on channel 0 (LUNA's `create_note` has no channel; use
  `clip.addNotes` with `channel`), and rejects with `no_effect` when its notes land in two
  clips. `insertClip` needs a source for every clip type.
- `npm install` in a scaffolded Add On no longer runs the installed SDK's `prepare` script or
  resolves its dev dependencies: the distributed SDK's `package.json` ships without `scripts`
  and `devDependencies`. Before, the install failed building sources that do not ship (`tsup`
  not found), and npm 10 crashed even with `--ignore-scripts`.
- Scaffolds install with npm 10 (Node.js 22's): `ua-builder new` writes an `.npmrc` with
  `legacy-peer-deps=true`, which avoids npm 10's crash on vitest's peer dependencies
  (`Cannot read properties of null (reading 'edgesOut')`). npm 11 is no longer needed.
- `ua-builder new` writes the template's `.gitignore` again: `npm pack` left it, and an
  `.npmrc`, out of the package, so the templates now store them as `gitignore` and `npmrc`.
- Windows: `ua-builder test` runs the Add On's vitest with node instead of spawning
  `npx.cmd`, which Node.js refuses without a shell (`EINVAL`). `ua-builder doctor` no longer
  prints Node's DEP0190 warning.
- Windows: `npm run build` generates the plugin (`sync-plugin.mjs` never ran its main there),
  and `check:plugin` and the examples test handle Windows paths.

## 0.1.1

Added
- `luna.secrets.get(name)`, `set(name, value)` and `delete(name)`: API keys and tokens in the
  OS credential store (the macOS login keychain, Windows Credential Manager), scoped by LUNA
  to the Add On's `id` and readable only by the Add On's own page (fact 107).
  `luna.secrets.storage` is `'keychain'` inside a LUNA that supports it and `'memory'`
  elsewhere, where values last until the page reloads. `Luna.Secrets`, `Luna.SecretStorage`,
  `Luna.MAX_SECRET_NAME_LENGTH` (128) and `Luna.MAX_SECRET_BYTES` (2560).
- docs/MANIFEST.md has a "Secrets" section; the create-add-on and verify-add-on skills now
  check that no secret is kept in web storage or in the Add On's files.
- `ua-builder new --template add-on-typescript`: a TypeScript scaffold. Vite builds `src/`
  into one classic script, `dist/main.js`, that the page loads after the vendored SDK, since
  Windows blocks module scripts under `file://`. React or any other bundled library goes in
  the same way (the scaffold's README says how). `npm run pack` builds, then packs.
- `@uaudio/luna-builder-sdk/global`: types the `Luna` global for code that reads it instead of
  importing the SDK. Add it to tsconfig `"types"`; `Luna.connect()` and `Luna.Session` both
  resolve. The agent plugin ships it as `sdk/global.d.ts`, replacing `sdk/luna.global.d.ts`.
- `ua-builder pack --source-maps` keeps source maps, which are now left out by default.

Changed
- Inside LUNA, keys an Add On page does not `preventDefault()` now go on to LUNA's own
  shortcuts, the user's remappings included, in page and window Add Ons alike.
  `Luna.bindShortcuts` therefore installs nothing inside LUNA and keeps working as before
  outside it; `ShortcutsBinding.installed` says which.
- `min_luna_version` in the templates and the examples is now `3.1.1`, the first LUNA that
  checks it. A LUNA older than an Add On's `min_luna_version` will not open the Add On and
  lists it disabled in the Add Ons menu with the version it needs (docs/MANIFEST.md).
- `ua-builder pack` leaves out what the page never loads: TypeScript and JSX sources, source
  maps, `tsconfig.json` and bundler configs, and the top-level `src/` when one of those configs
  is there. It refuses to pack when a page loads a local script or stylesheet that is missing
  (an unbuilt `dist/`) or left out, and warns about a module script.
- `ua-builder new` lists the templates when `--template` names none of them.
- `ua-builder new`, the template and the examples write the manifest's display name as
  `title` again, not `name`. LUNA releases that predate `name` read only `title` and drop an
  entry without it; newer releases read either. `ua-builder install` and `pack` no longer
  warn that `title` is deprecated, still accept `name`, and warn when an entry has both and
  they differ.
- Add On ids compare without regard to case, as LUNA now treats them, and on macOS each Add On
  page gets its own origin, and so its own web storage, named by its id. `ua-builder` warns
  about an id with capitals and treats ids that differ only in case as clashing; write ids in
  lowercase (docs/MANIFEST.md).

Fixed
- `Luna.Port`, `Luna.Event`, `Luna.Unsubscribe` and the other wire types (`PortStatus`,
  `EventHandler`, `GetOptions`, `SubscribeOptions`, `StatusListener`, `Operation`, `Verb`,
  `WireMessage`, `LogFn`, `LogLevel`, `WebSocketPortOptions`, `SocketLike`,
  `SocketConstructor`, `MockNodeSpec`, `CommandHandler`, `MockMidiRow`, `MockEngineOptions`)
  are types again in the declarations. They were declared as values, so using one as a type
  failed to compile, and `Luna.Event` silently meant the DOM's `Event`.
- `session.newBus()` resolves once the bus's properties are loaded. It resolved as soon as the
  bus was listed, which, when LUNA's `added` push came before the read of its properties
  (fact 7), gave a bus whose `name`, `busType` and `stemFormat` were still `undefined`.

## 0.1.0

Changed
- Versions now follow the builds UA Connect publishes. The source carries `major.minor.patch`
  (`0.1.0`) with no prerelease tag, and each shipped SDK adds the Bamboo build number as a
  fourth part, for example `0.1.0.1234`, in `package.json`, `Luna.VERSION`, the plugin
  manifests, the catalogs and the `sdk_version` of scaffolded Add Ons. A local build uses
  build number `0`. Whether a build is for internal use or for external developers is set by
  where it is deployed, not by the version. No API or CLI changes.
- The skills, the scaffold README and `llms.txt` now ask agents to put the SDK version on the
  feedback line, as `LUNA BUILDER SDK FEEDBACK: <version>`, taken from the `ua-builder`
  row of `ua-builder doctor`, so feedback can be matched to the build it came from.

## 0.1.0-alpha.9

Changed
- The SDK is no longer cloned from GitHub; it comes as a folder (for example, inside the LUNA
  Add On Builder installer). `README.md` now starts setup with `npm ci` in that folder, and a
  plugin marketplace is added from the folder instead of a clone. No API, CLI or plugin
  changes.

## 0.1.0-alpha.8

Added
- `luna.gui.listFiles(path)`: the files and folders directly inside a folder, as LUNA sees the
  disk, each `{ name, path, isDirectory }` (`Luna.FileEntry`). Hidden entries are left out and
  the rest are in natural order like LUNA's own browsers: case ignored, `take2` before
  `take10`. Rejects `uasrv.filesystem_error` when nothing is
  there and `uasrv.invalid_value` for a relative path or a file (fact 106).
- `luna.gui.chooseFolders({ title?, allowMultiple?, defaultPath? })`: LUNA's native folder
  dialog, resolving to absolute folder paths or `[]` if cancelled.
- Both need a LUNA that has the commands; an older one rejects them with `Luna.Unsupported`.
- `Luna.MockEngine` models both: `engine.folders` is the disk `listFiles` reads, and
  `nextDialogFiles` is what `chooseFolders` selects.
- `examples/browse.html` ("Folder browser (Builder)"): browse folders with `listFiles` and
  start from LUNA's folder dialog. Import copies an audio file in with `importPath` and puts
  it on a new track at the playhead (`newTrack` + `insertClip` in one transaction); audio rows
  can also be dragged onto LUNA's timeline, carrying the file's `file://` URL and path.

## 0.1.0-alpha.7

Added
- `docs/FILES.md`: the two ways a user's file reaches an Add On. The **File route**
  (`<input type="file">`, HTML drop, `session.uploadFile`) works in LUNA, a browser and on the
  wasm engine, and is the one to use when the page needs the audio. The **path route**
  (`luna.gui.chooseFiles`, `Luna.onPathDrop`, `session.importPath`) is a LUNA optimization:
  the engine reads the file from disk, and the page cannot read the paths.
- `session.importPath(path, { name?, timeoutMs? })`: the engine copies a file it can read into
  the session as a new source (`local_copy`), resolving to the listed `AudioSource`. No clip,
  no `/gui` needed.
- `Luna.onPathDrop(handler | { drop, dragOver?, dragLeave? })` and `Luna.canDropPaths()`: files
  dropped on the page inside LUNA, as absolute paths. Publishes the `window.lunaHost`
  callbacks LUNA calls and opts in to native drops; the returned unsubscribe hands drags back
  to HTML `drop` events. Throws `Luna.Unsupported` outside LUNA.
- `luna.gui.available()`: whether the engine has LUNA's `/gui` (absent on headless and wasm
  engines).
- `new Luna.MockEngine({ gui: false })` (and `MockEngine.demo({ gui: false })`): a mock without
  `/gui`.
- `examples/files.html` ("File routes (Builder)"): the four ways a file arrives (file picker,
  HTML drop, native path drop, LUNA's dialog) side by side, logging every event; the check to
  run inside LUNA.
- `ua-builder probe` gives every page `LunaProbe.dropFiles(files, selector)` and
  `LunaProbe.chooseFiles(selector, files)`, which deliver real `File`s (`'name.wav'` is a short
  sine WAV that decodes), and `--luna-bridge` fakes LUNA's native bridge so
  `LunaProbe.dropPaths(paths)` reaches `Luna.onPathDrop`.
- Optional `manufacturer` manifest field: who makes the Add On, shown by LUNA in the
  MANUFACTURER column of Settings > Add Ons. `ua-builder new --manufacturer "Name"` writes it,
  and `ua-builder install` / `pack` reject a non-string value. The examples set it. In the `add_ons` shape a top-level
  `manufacturer` is the default for every entry without its own. LUNA reports
  it as the `manufacturer` property under `/gui/add_ons/<id>`, read as `manufacturer` on
  `luna.gui.addOns` items (`''` when the manifest has none).

Changed
- The manifest's `title` is now `name`. LUNA still reads `title` when `name` is absent, and
  `ua-builder` accepts it with a warning to rename it; `name` wins when both are present. The
  templates and examples write `name`. LUNA publishes it as the `name` property under
  `/gui/add_ons/<id>`, so `Luna.AddOn.title` is now `Luna.AddOn.name` (breaking; a LUNA that
  predates the rename still publishes `title`, which `luna.gui.addOns` items no longer read).
- `ua-builder new --name "Name"` sets the manifest's `name`; `--title` still works as an
  alias. Clash messages from `new` and `install` say `name` instead of `title`.
- Without `/gui`, every `luna.gui` command and `session.importFile` reject at once with
  `Luna.Unsupported` instead of posting to a missing node (a `chooseFiles` used to wait out
  its 10-minute timeout).
- `session.uploadFile` of a file whose bytes are already in the session resolves to that
  source. LUNA files identical bytes once and answers `end` with the existing source's uid;
  the SDK waited for the new uid instead and failed with `no_effect` after 30 s.
- `session.uploadFile` takes the name from a `File` made in another realm (an iframe, a test
  DOM) instead of refusing it for having no name.
- `luna.gui.chooseFiles`, `session.importFile` and `session.uploadFile` document which route
  they belong to: `chooseFiles` returns paths only the engine can read.
- The agent skills, the scaffold README and `docs/llms.txt` now ask agents to end with
  `LUNA BUILDER SDK FEEDBACK:` instead of `UA BUILDER SDK FEEDBACK:` when the SDK could
  support their workflow better.

## 0.1.0-alpha.6

Changed
- `ua-builder pack` writes a `.lunaaddon` **zip file** again, holding the Add On folder
  (`<folder>/manifest.json`), instead of a `.lunaaddon` bundle folder. Opening one in LUNA
  (double-click on macOS or Windows) installs the Add On as a plain folder in LUNA's Add Ons
  folder, with no `.lunaaddon` extension. To share an Add On by hand, zip its folder and rename
  the `.zip` to `.lunaaddon`. The zip is written in Node, so it needs neither `zip` nor
  PowerShell, and keeps dotfiles and OS metadata files out as before. A `.lunaaddon` bundle
  folder from an earlier pack must be repacked; Add Ons already installed from one keep
  working.

## 0.1.0-alpha.5

Added
- `"editor"` Add On target: the editor panel docked under LUNA's Timeline, in place of the
  Clip Editor and at its height, listed under **Add Ons > Editors**. `ua-builder new --target
  editor` scaffolds one, `install` and `pack` accept it, and `AddOnTarget` includes `'editor'`.
  Needs a LUNA with editor Add On support; earlier builds open an `"editor"` entry as a window,
  and drop it for lack of a size.
- `session.newBus({ name, stemFormat })`: creates an aux bus (stereo unless told otherwise) in
  one undo step and resolves to the `Luna.Bus` once it is listed. `session.newTrack` makes
  tracks only.
- `timeline.formatBarBeat(tick)`: a tick as LUNA's bar|beat counter shows it (`5|3|240`), in
  one call.
- `timeline.onChange(listener)`: called when a tempo event or time signature is added, removed
  or edited.
- `marker.barBeat` and `marker.seconds`: derived props for a marker's position that follow the
  marker and the tempo map, so a marker list needs no tempo or time-signature listeners.
- `clip.addNotes(notes)`: adds several notes to a MIDI clip as one undo step. Each
  `Luna.ClipNote` gives `pitch`, a clip-relative `tick`, `lengthTicks` and optional `velocity`
  (default 100) and `channel` (default 0); all are checked before anything is sent.
  `clip.addNote` now goes through it.

Changed
- `ua-builder new` and `ua-builder install` refuse an Add On whose `id` or `title` (ignoring
  case) is already used by an Add On in LUNA's Add Ons folder, since LUNA needs both unique.
  Reinstalling the same Add On is not a clash. `UA_ADDONS_FOLDER` overrides the folder.
- Docs and skills say the SDK does not stream audio or MIDI, and that an Add On receives live
  MIDI with Web MIDI (`navigator.requestMIDIAccess()`) and sends it however it likes.
- `width` and `height` are required only for a `"window"` Add On. `ua-builder install` and
  `pack` accept a browser or app entry without them, and `ua-builder new --target browser|app`
  leaves out `width`, `height`, `floating` and `show_with_session`, none of which those targets
  use. Needs a LUNA that keeps a browser or app entry with no size; earlier builds drop it.
- `ua-builder install` and `new` name the menu LUNA lists the Add On in: **Add Ons >
  Windows**, **Browsers** or **Apps**, not the Window or View menu.
- `ua-builder new` rejects an unknown `--target`.

Fixed
- `Luna.connect()` no longer hangs under Node 22 when nothing is listening. Node's built-in
  `WebSocket` reports a refused connection with an `error` and no `close`, which the SDK
  waited for; an attempt now ends on either, and the handshake is bounded by
  `requestTimeoutMs`, rejecting with `NotRunning`. Fact 101.
- `ua-builder pack` leaves dotfiles (`.DS_Store`, `._*`, `.git`, `.gitignore`, `.env`, editor
  folders) and Windows metadata files (`Thumbs.db`, `desktop.ini`) out of the `.lunaaddon`
  bundle at every depth, and says how many it left out. It copied them all before.
- Docs: `BarBeat.tick` (from `timeline.barBeat()` and `location.bar_beat`) is engine ticks,
  and `Luna.formatBarBeat` converts it to display ticks. The docs said "display tick", which
  led to converting twice.

## 0.1.0-alpha.4

Measured against a LUNA 1.0.0.0 Debug build from the 3.x branch (facts 90 and 100 in
`docs/EVIDENCE.md`). The `floating`, `show_with_session` and browser-target manifest
behaviour needs a LUNA that reads those fields.

Added
- `Transport.setPlayStart(to, { sync })`: move the play start alone, to a tick or a
  `{ bar, beat, tick }`, leaving the loop range where it is (`seek()` collapses it, as LUNA's
  locate does). Resolves once LUNA shows the move; while playing, the playhead jumps as
  `sync` says. Fact 90.
- Manifest `target: "browser"` is now shown by LUNA: a panel in the secondary browser beside
  the Timeline and Mixer, chosen from the Add Ons menu (choosing it again closes it), and by
  `Luna.AddOn.show()`. Which one is showing is saved with the session and restored when it
  reopens. `ua-builder new --target browser` scaffolds one. Needs a LUNA that
  shows browser Add Ons; earlier builds list them but open nothing.
- `session.musical.chords`: LUNA's Chord ruler as a live `Luna.Chords` collection (`sorted`,
  `at(tick)`) of `Luna.Chord` (`location`, `name`, `parsed`; `rename`, `moveTo`, `delete`).
  `musical.addChord(tick, name)`, `musical.setChords(chords, { replaceRange })` (a whole
  progression as one undo entry) and `musical.clearChords()`. `Luna.parseChord('Am7/G')`
  gives `{ root, type, bass }`. `Luna.MockEngine` models the verbs and adds
  `engine.addChord(sessionUid, tick, name)` for a chord typed in LUNA. Fact 100.
- `session.focusedTrack`: a `Prop<Track>` for the track the user is working on. It is the main
  context's `lastSelectedTrack`, else the first selected track, else the first visible track.
  It notifies only when the answer moves to another track.
- `Collection.membersReady()`: resolves once every member the engine added has its properties.
- `Luna.connect({ engine: 'mock', setup })` and `?engine=mock` on the page URL: an in-memory
  `Luna.MockEngine`, filled by `setup`, else by a page-defined `globalThis.LunaMockSetup`, else
  by `Luna.MockEngine.demo()` (one session with four tracks). `luna.mock` is the engine, and
  `MockPort.engine` is now public.
- `ua-builder probe --mock [fixture.js]`: probes a real page with no LUNA running. The fixture
  is installed before any page script runs. `--screenshot <file.png>` saves the page once it
  is ready and has painted two animation frames.
- `Store.readsSettled()`, `Store.pendingReads` and `Store.hasProperties(nodePath)`.
- Manifest `floating` (boolean, default `true`) for `"window"` Add Ons: the window floats with
  LUNA's plugin windows (above LUNA while it is active, hidden by Hide Floating Windows), or
  with `false` is an ordinary window. `ua-builder new` writes `"floating": true`;
  `--no-floating` writes `false`. `readManifest()` rejects a non-boolean. `Luna.AddOn.floating`
  reads it from `/gui/add_ons/<id>`. Needs a LUNA that reads the field; earlier builds ignore it.
- Manifest `show_with_session` (boolean, default `false`) for `"window"` Add Ons: with `true`
  the window is hidden and its menu item disabled while no session is open, and the window
  comes back when one opens if the user had it open. `ua-builder new` writes `false`;
  `--show-with-session` writes `true`. `readManifest()` rejects a non-boolean.
  `Luna.AddOn.showWithSession` reads it. Needs a LUNA that reads the field.

Changed
- LUNA's Add Ons menu now holds one submenu per target (Apps, Browsers, Windows); Windows
  lists `show_with_session` Add Ons first. Browser Add Ons are listed on every page, disabled
  off the Timeline and Mixer. See `docs/MANIFEST.md` (`target`).
- A member a loaded collection learns of from an `added` push (native LUNA sends no data with
  one, fact 7) is still in `items` at once. Its `onChange` now waits until the SDK's read of
  the member lands, so listeners never see it with empty props. Removals still notify at once.
- `luna.settled()` also waits for reads in flight, repeating flush-then-read until both are
  quiet. After `await engine.settled(); await luna.settled();` a clip or track another client
  just added has its values.
- `ua-builder probe` opens a blank tab, then navigates it, so it can install scripts first.
- The `ua-luna-builder` plugin manifests and marketplace catalog name
  `https://github.com/uaudio-labs/luna-builder-sdk` as the repository.

## 0.1.0-alpha.3

Facts 97-99 in `docs/EVIDENCE.md`: the preset query and `set_inserts` preset fields are
verified from deviced source; the MockEngine control-view tapers are documented stand-ins.

Changed
- `ua-builder pack` produces a `<name>.lunaaddon` bundle (a folder with the extension, shown
  as a package in the macOS Finder) instead of a zip, matching LUNA's bundle-only installer.
  The copy is pure Node, so the zip/PowerShell split is gone; `--out` gains the `.lunaaddon`
  extension when it is missing, and a bundle inside the Add On folder is never packed into the
  next one. Install by dropping the bundle into LUNA's Add Ons folder; a previously shipped
  `.zip` must be repacked.

Added
- `luna.presets` (`Luna.Presets`): `query({ pluginId | deviceTypeId, search?, favorite?,
  limit? })` over `post /presets/query` (fact 98), returning rows decoded from LUNA's
  columnar reply, and `find(pluginId, name)` for the exact-name match, preferring a user preset over a
  factory one of the same name.
- `Effect.setPlugin(pluginId, { presetUid })`: a `presetUid` from `luna.presets.find()` rides
  in the same `set_inserts` entry, so LUNA adds the plugin already on that preset, state and
  preset identity applied in one undo step (fact 99); `presetName` alone still only labels the
  effect. `Luna.MockEngine.addPreset()` seeds a preset library that answers
  `/presets/query` columnar with 0/1 flags, and `set_inserts` stores `preset_name`/`preset_uid`
  on the slot (a known uid takes the library's name).
- `ua-builder probe <url> [--expr <js>] [--wait <js>] [--settle <ms>]`: open a served page in
  headless Chrome, wait until a `Luna` client on it is connected and its focused session is
  ready (the new `Luna.clients()` registry of open clients, a tooling hook; `--wait`
  overrides), let the DOM hold still for one quiet period (default 250 ms, bounded so a
  playing clock cannot stall it; `--settle 0` skips), evaluate an expression against the live
  DOM and print JSON — the scriptable half of a two-client "the page must follow" check, with
  no hand-rolled CDP boilerplate, no `--dump-dom` race, and no placeholder reads from a
  scaffold still binding its session. Every wait is gated on the real page having loaded (the
  tab's initial blank document satisfies any DOM condition), a page still in its
  `Luna.connect()` retry loop counts as not ready, a wait that never passes prints
  `timed out ... waiting for: <condition>` plus what the page shows, and a page whose vendored
  SDK predates `Luna.clients()` gets a warning instead of a silent wrong read. The
  verify-add-on skill uses it.
- `ua-builder serve` on a busy port now walks to the next free port with a notice (stale
  serves from other sessions are common); an explicit `--port` fails with a clear message and
  an `lsof` hint instead of a bare EADDRINUSE stack.
- `luna.settled()` now flushes pending change notifications immediately instead of waiting
  for the next animation frame (or its 100 ms fallback), so the test idiom
  `await engine.settled(); await luna.settled();` is deterministic and prompt in any
  environment. QUICKSTART's testing section and the test-add-on skill now spell out the
  timing rules: values read current after `engine.settled()`, listeners land on
  `luna.settled()`, an unchanged value fires no `onChange`, and the first value a prop
  receives does fire.
- `transport.tempo` and `transport.timeSignature`: typed Props carved out of the `location`
  pushes (the tempo and meter in effect at the playhead), notifying only when the value moves
  rather than on every playhead push. `Luna.formatTimeSignature` formats the meter as `4/4`
  (placeholder `-/-`), pairing with `formatBarBeat`; `Luna.derived` gained a
  `{ distinct: true }` option that skips notifications when the computed value is unchanged.
- `Luna.MockEngine` fidelity: writing one view of a control (`value`, `real_value`,
  `normalized_value`, `string_value`) re-derives the other three and pushes them to every
  client, the writer included (fact 97), so a test that sets `gain.real` can assert on
  `gain.display` the way the UI renders it. The tapers and formats are documented stand-ins
  (faders −96..0..+12 dB around normalized 0.78, pans `L<n>`/`C`/`R<n>`, switches snapping to
  their steps), not LUNA's own.

Fixed
- `npx ua-builder` in a freshly scaffolded project could die with "Permission denied" —
  the plugin sync copied `sdk/cli.js` (the plugin's bin) without its executable bit, and zip
  extractions drop the bit too. The sync now chmods the copy, `check:plugin` gates on it, the
  CLI restores its own bit whenever it is run via `node .../cli.js`, `ua-builder doctor`
  reports and heals the project's installed bin, and the scaffold README documents the
  one-time `node node_modules/.bin/ua-builder doctor` recovery.

## 0.1.0-alpha.2

Measured against the wasm LUNA engine (fact 96 in `docs/EVIDENCE.md`, 2026-09-29); native
LUNA's `min_sec` precision is an open check for the live lane.

Added
- `Transport.seconds`: the playhead in wall-clock seconds, `transport.tick` converted through
  the session's tempo map. Safe on any session from `luna.session()` (the tempo map loads with
  `session.ready()`); read earlier it throws `unavailable` instead of converting at a guessed
  tempo. `TransportLocation.min_sec` is documented (fact 96): present on `location` pushes,
  its `seconds` fractional on the wasm engine (measured); floor it for display.
- `Luna.formatMinSec(seconds, { fraction })`: a zero-padded `MM:SS` clock as a companion to
  `formatBarBeat`, with optional fractional digits, flooring rather than rounding and clamping
  negatives to zero.
- `Luna.bindClock(el, transport, { render, bindings })`: a smooth playback clock. The engine
  pushes `location` only several times a second, so the binding anchors on each push (the push
  stays authoritative) and interpolates with requestAnimationFrame while `transport.playing`,
  cancels on stop, and returns a release function. Default paint is
  `formatMinSec(seconds, { fraction: 1 })` into `el.textContent`.
- `Luna.MockEngine` fidelity: an engine-side `setValue('play_start', ...)` on a stopped session
  re-reports `location` the way a client-side set does (fact 90), and `locationAt` now carries
  `min_sec` integrated from the session's tempo map (fact 96).
- Every skill, the scaffold README and `docs/llms.txt` ask an agent that hits a workflow the
  SDK could support better to end its reply with `UA BUILDER SDK FEEDBACK:` followed by a
  prompt that could be used to update the SDK for that workflow.

Fixed
- The scaffold declares `vite` (vitest 5's peer dependency) so a fresh Add On installs, and
  the SDK's `file:` spec is written relative to the Add On so a moved folder keeps installing.
  The README notes the Node 24 / npm 11 requirement.
- `ua-builder doctor` reports the npm version, with a note when it is older than 11 (npm 10
  crashes in arborist on the scaffold), and creates LUNA's Add Ons folder when it is missing.

## 0.1.0-alpha.1

Measured against LUNA 3.0.0.15776 (facts 82-92 in `docs/EVIDENCE.md`).

Changed (breaking)
- The namespace is `Luna`, not `UA`: `import { Luna } from '@uaudio/luna-builder-sdk'`, `Luna.connect()`,
  and `globalThis.Luna` from a script tag. The script-tag bundle is `luna.global.js` (was
  `ua.global.js`). To move an existing Add On: rename `UA` to `Luna` in its scripts, point its
  `<script src>` at `vendor/luna.global.js`, and rename the vendored file (`ua-builder pack`
  then keeps it current). Environment variables keep their `UA_` prefix.
- `Track.inputMonitor` is a `WritableProp<boolean>` (was a read-only `Prop<string>`): LUNA's
  `input_monitor` is the track's on/off monitor switch, not a mode. Code that compared it with
  a string such as `'auto'` no longer type-checks; compare with `true`/`false`, and turn it on
  with `inputMonitor.set(true)`. That write rejects with `uasrv.invalid_value` while the
  record mute preference is on and no Apollo is active.
- `Transport.seek()` now sets the play start and both loop marks, as LUNA's own locate and
  Return To Zero do, so a drawn loop range becomes an empty one at the target; call `setLoop()`
  after seeking to keep a range. It resolves once the playhead is there, and while playing it
  now jumps at once (`sync_playback`) instead of only moving the next play start.

Changed
- Licensed under the Apache License, Version 2.0 (was proprietary and unlicensed). The package
  and the plugin each carry `LICENSE` and a `NOTICE`; every manifest's `license` is `Apache-2.0`.
- The repo ships the SDK source instead of a packed artifact: `dist/` and the generated agent
  plugin are built by `npm ci` (a new `prepare` script) with Node.js 22 or newer. Distributed
  SDK packages still arrive built.

Fixed
- Sends: `Output.unassign()` and `retarget()` delete by the assignment uid; they sent the bus
  uid, which LUNA rejects. New `destinations` (each with its `uid`, `busUid`, `name`,
  `busType`, `error`) and `destination`; `busUid` is derived from them, since LUNA's own
  `bus_uid` is always null. Routing calls resolve once the model shows the change;
  `retarget()` joins a caller's `transaction()`; `moveTo()` checks the slot is 0-7.
- Pan: stereo channels and sends use `pan_left`/`pan_right`. `Output.pan` is the left pan on
  stereo; new `pans`, `panLeft`, `panRight`, `stereo`.
- Automation: breakpoint values go on the wire as float literals; LUNA stored a whole
  number such as -6 as 0. `insert`, `setValue`, `move` and `clear` resolve once the lane
  shows the edit and refuse fractional ticks.
- Plugins: a slot counts as loaded by its instance id (`plugin_name` can stay null).
  `setPlugin()` and `channel.insert()` resolve once loaded and reject with the slot's
  `plugin_error`. New `Effect.params` leaves out the parameters a cleared plugin leaves
  behind; new `Effect.loaded`, `Effect.instanceId`, `Control.initialized`.
- Bounce: a render posted straight after a selection write used the previous selection;
  `Context.select()` now reads the selection back before resolving.
- Clip delete and trim, marker add, rename, move, recolor, comment and delete, and
  `session.deleteTracks()` resolve once the change is visible, and reject with `no_effect`
  when LUNA answers without acting.
- Store: a read answered late no longer overwrites a newer push; a refused write rolls back
  to the last value LUNA confirmed; a read's child lists count only as deep as it asked; a
  watch whose first load failed can be retried; a closed Store subscribes to nothing.
- `session.transaction()` called inside another runs in the open batch instead of nesting.

Added
- `Luna.waveformColumns(range, width, nsAt, { gain })` reduces a `WaveformRange` to one min/max
  per drawn column per channel the way LUNA's timeline does (fact 93): the loudest pairs each
  column covers, every column touching the zero line, columns between pairs interpolated when
  zoomed in, linear values times `gain` clipped to full scale, and `NaN` where no pair lies.
  `Luna.waveformLanes(channels, top, height)` stacks one lane per channel in file order, and
  `Luna.traceWaveform(ctx, channel, lane, x0)` adds LUNA's filled outline to a canvas path,
  with a 0.5 px axis so silence draws a thin line. Together they draw a stereo clip as two
  lanes, as LUNA does, instead of one folded shape that looks mono. `Luna.waveformPeak(range)`
  gives the loudest value in a range, for normalizing.
- `Musical.setTempoInEffectAt(bpm, tick)` changes the tempo in effect at a tick the way LUNA's
  tempo field does, by writing that tempo event's `tempo` (now a `WritableProp`), verified live; new
  `Musical.tempoEventAt(tick)` finds it (fact 95).
- `Context.waveformZoom` is LUNA's waveform zoom for the window (1 by default, x2 per Zoom In
  Waveform), read from the new `Context.settings`; multiply it into the `gain` above to draw at
  LUNA's height. LUNA saves it with a delay, so it can lag the screen (fact 94).
- `Luna.bindRange(input, control)` binds an `<input type="range">` to a control in one call:
  touch on press, a write per `input` (the input's `min`..`max` mapped onto 0..1, or units with
  `view: 'real'`), release once however the drag ends, LUNA's value followed except mid-drag
  and settled on at release, double-click to `resetToDefault()`.
- `Luna.bindDrag(element, controls, { render })` does the same for a div or canvas knob or
  fader: pointer capture, travel to value (`axis`, `pixelsPerUnit`), arrow, Page and Home/End
  keys, double-click reset, and `role="slider"` with `aria-valuenow`/`aria-valuetext`.
- `Luna.Bindings` groups a page's listeners and bindings: `on(prop, fn)`, `add(off)`,
  `clear()`, `dispose()`. Bindings made with `{ bindings }` hold it while dragged, and
  `whenIdle(render)` runs a rebuild now or once when the last drag ends. `bindGesture` takes
  `bindings` too.
- `Control.resetToDefault()`: puts any control back to LUNA's own default
  (`set_control_default_value`), touch-bracketed so it is one undo step. Use it for
  double-click-to-reset instead of hard-coding a default; controls expose no default value.
- `Transport.seek({ bar, beat, tick })` seeks to a musical position through the session's
  timeline; `seek({ bar: 1 })` is the downbeat of bar 1 even when tick 0 is not. New
  `{ sync: 'now' | 'next_bar' | 'loop_end' }` option for a seek during playback.
- `Transport.returnToZero()`: LUNA's Return To Zero, to the arrangement start (tick 0 until
  set). New `Transport.arrangementStart`.
- `Track.inputMonitoring`: whether LUNA is monitoring the track's input right now
  (`input_monitor_state`, read-only). It can be true while the switch is off, for an armed
  track that is stopped or punched in.
- `Luna.float()` / `Luna.FloatLiteral` for float fields on the raw wire; `Luna.encodePayload`.
- `Luna.Disposed`, `node.disposed` and `node.onDispose()`: commands on a removed object reject
  instead of acting on whatever replaced it. Collections dispose removed members at once.
- `Clip.snapshot()`, `Clip.layer`, `Clip.muted`; `Meter.streams`, `Meter.max`.
- `Luna.connect({ log })`: status changes, reconnects, timeouts and listener errors.
- `Luna.MockEngine`: LUNA's routing model, four cue buses, the stereo pan layout, the 3.0 insert
  slots, plugin load and ghost parameters, bare-integer breakpoints stored as 0;
  `engine.addBus()` and `engine.overrideCommand()`.
- `ua-builder tree [path]`: the shape of any node, or a snapshot of the nodes the SDK builds
  on (`docs/tree/luna-3.0.0.15776.json`).
- The `verify-add-on` skill: prove an Add On against LUNA from a second client and check the
  undo queue. `add-feature` now points at `ua-builder tree` and the wire traps.
- A live lane for the mixer (`tests/live/mixer.test.ts`).

## 0.1.0-alpha.0

First alpha: the wire layer, store and `UA.connect`; the session, transport, track, control,
bus, playlist, clip, MIDI, automation, render and recording models; `UA.MockEngine`; the
in-page wasm engine transport; the `ua-builder` CLI; five skills and the `ua-luna-builder`
agent plugin.
