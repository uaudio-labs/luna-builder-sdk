# Release Notes

What changed in each release of `@uaudio/luna-builder-sdk` and the `ua-luna-builder` plugin
it carries, in brief. `CHANGELOG.md` has the detail.

## 3.1.4 Beta 1 — 2026-12-22

- **Breaking:** the mock engine switches takes as LUNA does (`set_playlists` did nothing), and a
  new take becomes the active one, numbered and (with `duplicate`) filled as LUNA does; check
  tests that relied on the old behaviour. See `CHANGELOG.md`.
- `session.newTrack({ uid })` makes a track under a uid the Add On chooses, so it can find that
  track again when it reopens a session, and the mock engine does the same.
- Read the meters of any plugin in a slot with `slot.meters`, with the plugin's own values, and
  follow them as the plugin changes; `Luna.MockEngine.addPlugin()` takes `meters` for tests.
- `session.setActivePlaylist(track, playlist)` makes one of a track's takes active by its uid,
  without making a take or changing another track.
- Add Ons on another device: list `"remote"` in `targets` and the user can open the Add On in a
  browser on a paired phone or tablet on the same network (not in released LUNA builds yet).
  See `docs/MANIFEST.md`, "On another device".
- New manifest `keep_aspect_ratio` keeps a window Add On's page at the shape of its `width`
  and `height` however it is resized; `Luna.AddOn.keepAspectRatio` reads it.
- New `examples/plugins.html` lists the plugin catalog (manufacturer, name, category, plugin id)
  with a search field.
- `plugin.manufacturer` is now `Universal Audio` for UA's own plugins (it was `undefined`).
- Add On presets: `luna.presets.addOn(id)` saves an Add On's settings as presets the user
  names and files in folders, beside read-only factory presets. An Add On declares presets with
  the new manifest field `presets`: `true`, or the folder of its factory presets (needs a LUNA
  with Add On presets). See `docs/MANIFEST.md`,
  "Presets", and the new `examples/add-on-presets.html`.
- `Luna.connect()` uses `wss://` on an `https:` page with no setting, and falls back to `ws://`.
- Inserting a plugin resolves once its parameters are there to read; a test that adds plugin
  controls to the mock engine itself must mark them `initialized`.
- Bouncing a range leaves nothing selected when nothing was.
- Known issue: LUNA 3.1.4 can leave out factory presets in subfolders of an Add On's presets
  folder; ones at the top level are listed.

## 3.1.3 Beta 3 — 2026-12-15

- **Breaking:** `Luna.MockEngine` keeps an undo history like LUNA's: `undo` and `redo` answer
  the uid of the entry they end on (they answered the entry undone), and a redone entry keeps
  its uid (it got a new one); check tests that read either. See `CHANGELOG.md`.
- `session.undoHistory` follows the session's undo history, entries from every client, and
  `session.undoTo(uid)` undoes or redoes to any entry in one step.
- `bindings.on(prop, fn, { now: true })` also runs `fn` once at once, so a label or button
  paints without a separate first call.
- `session.clickTrack` and `session.countInTrack` give LUNA's click and count-in tracks, beside
  `session.master`.
- `Luna.MockEngine` adds `engine.selectTrack()`, which selects and focuses a track as a click in
  LUNA does, and `engine.addUndoEntry()`, which records a named undo entry.
- `ua-builder install` on Windows updates its own earlier copy without `--force`.
- The manifest's unused `engines` field is gone from the templates, examples and reference; an
  Add On can delete it.
- Fixed: `ua-builder new` on Windows wrote invalid JSON when the Add On was on another drive
  than the SDK, and `ua-builder probe` could fail with `EBUSY` on Windows.
- Fixed: the `session.focusedChannel` example called a `channel.mute.set()` that does not exist.

## 3.1.3 Beta 2 — 2026-12-10

- **Breaking:** `Luna.MockEngine` ends a recorded take where the pass ended (cut at the loop
  end), not always 4 beats past the punch; check a take's length against the time held. See
  `CHANGELOG.md`.
- **Breaking:** `Luna.MockEngine` writes and pushes the play start after every stop, as LUNA
  does (to where playback stopped when "play from stop location" is on); a new `stopSettleMs`
  option delays it. See `CHANGELOG.md`.
- **Breaking:** `Luna.MockEngine` copies a clip's fades and warp markers when `insert_clip`
  copies a clip, as LUNA does; a test that expected none on the copy sees them. See
  `CHANGELOG.md`.
- **Breaking:** `Luna.MockEngine` adds one audio source per channel to the session's workspace
  when a bounce made with `add_to_session` finishes; a test that counted sources after a bounce
  sees them. See `CHANGELOG.md`.
- **Breaking:** `Luna.MockEngine` reports a new standalone session's workspace row with
  `sessionType` 7 (`standalone`), as LUNA 3.1.3 does; find your own session's row by `uid`, not
  `sessionType: 0`. See `CHANGELOG.md`.
- **Heads up for LUNA 3.1.3:** closing a `"window"`, `"browser"` or `"editor"` Add On now
  shuts its page down, and opening it again starts it fresh. Until 3.1.3 a closed Add On kept
  running hidden unless its manifest said `"unload_on_close": true`. Anything the page was
  doing stops when it closes: timers, MIDI it sends or follows, open connections, work in
  progress. To keep an Add On running when closed, add `"unload_on_close": false` to its
  manifest, or `"run_hidden": true` if it keeps time (it then also runs at full speed while
  hidden). Keep what the user should find again in `session.storage` or `luna.storage`. Apps
  and pages are not affected. See `docs/MANIFEST.md`.
- New guide, `docs/CAPABILITIES.md`: what you can build with the SDK, what is out of reach, and
  how an Add On reacts to LUNA.
- `seg.copyRange()` copies part of what a lane plays to a new clip, keeping gain and time
  stretch and leaving out fades.
- `session.bounceRange()` renders a range of a track to a new audio source and resolves to it,
  ready to place with `insertClip()`.
- `timeline.gridTicks()` gives LUNA's grid lines in a range (bars, beats, note values, dotted
  and triplet) for slicing at the grid, and `context.gridModifier` reads and sets the grid's
  dotted, triplet or swing setting.
- `luna.sessions.items` is the array of open sessions, like `session.tracks.items`, with
  `luna.sessions.onChange()` and `byId()` beside it. `luna.sessions.items.items` and
  `luna.sessions.items.onChange()` still work but are deprecated.
- `session.record()` keeps the whole take: it was cut after about 4 beats when the punch was
  outside the loop marks, because LUNA stops capturing at the loop end. Takes no longer end at
  the loop end when the punch is inside the marks either.
- `transport.stop()` waits until LUNA has finished stopping, so a play start set straight
  after it is kept when "play from stop location" is on.
- `luna.session()` and `session.ready()` try again after a timeout instead of failing for good,
  so an Add On can open a session that took LUNA long to load without being reloaded.
- `context.selectionNotes` reads LUNA's cleared note selection as `null`, like the other
  selection props; it gave the page the string `"null"` before.
- **Known issue in LUNA 3.1.3:** swapping one plug-in for another in the same insert slot can
  crash LUNA, from `effect.setPlugin()` as from LUNA's own insert menu. Pausing a couple of
  seconds between swaps makes it rarer but does not prevent it. The fix is in LUNA, in a build
  after 3.1.3.4715.

## 3.1.3 Beta 1 — 2026-12-08

- **Breaking:** `"target": "page"` is now its own kind of Add On instead of another name for
  `"app"`. Use `"app"` for an Add On that stands on its own (LUNA's dashboard lists it with
  the apps) and `"page"` for one more LUNA page that relies on the Timeline and
  Mixer. A page always opens and closes with the session.
- **Breaking:** `slot.setIn()` rejects with `Luna.Unsupported` for a plugin with no bypass
  control (Apple AUs among them), where LUNA ignored it without a word, and with `empty_slot`
  for an empty slot (see `CHANGELOG.md`).
- **Breaking:** `session.insertClip()` needs `sourceStopNs` for an audio or video clip
  (`source.length.value` for the whole file) and rejects with `out_of_range` without it. Such a
  clip played but never drew its waveform. MIDI clips and `copyOf` copies are unchanged.
- **Breaking for mock tests:** `Luna.MockEngine` moves the playhead while playing, so
  clocks and playhead-following views work on `?engine=mock`; tests that drive `location`
  themselves pass `new Luna.MockEngine({ clock: false })`. It also reports a plugin load after
  the `set_inserts` reply, as LUNA does: a test that loads with `wait: false` and reads the slot
  should `await engine.settled()` first (see `CHANGELOG.md`).
- **Breaking:** `slot.setPlugin()` and `channel.insert()` leave the slot empty when the plugin
  does not load (they still reject with its error), and the `instrument` slot refuses a plugin
  that is not an instrument with `invalid_slot`, where LUNA loaded it and left the track with no
  instrument.
- `addOn.show()` resolves to the page LUNA opened (a `Luna.AddOnInstance`), and
  `luna.gui.addOns.watch()` loads each Add On's open pages and follows them, so a script can
  confirm an Add On's window opened. `luna.sessions.current()` warns when called before
  `luna.sessions.ready()`, where it reads `undefined` even with a session open.
- Tracks and buses share more: `solo`, `soloSafe`, `rename()`, `duplicate()`, `loadPreset()`,
  `delete()` and the preset and name-mark properties are on every `Luna.Channel`, and
  `loadStrip()` also loads the strip's own controls, so solo reads after one call.
- `luna.storage.context(name)` keeps an Add On's presets and settings across updates of the
  Add On; do not count on `localStorage` and IndexedDB to survive one. It is shared between
  Add Ons, so keep anything private in web storage or `luna.secrets`. `luna.preferences.context()` is its
  deprecated older name and reads the same values.
- `chord.structure` gives LUNA's own reading of each Chord ruler chord on LUNA 3.1.3 and later:
  root and bass as pitch classes and the intervals, or that it is `N.C.` or a text label.
  Chords are read and written by name as before, so Add Ons that use chords need no change;
  on older LUNA `structure` is `undefined` and `chord.parsed` works as before. LUNA 3.1.3 is
  also built to turn the chord detector's old labels (`KEY OF C: C (I)`) in older sessions
  into plain symbols (`C`) when it opens them.
- **Fixed:** `slot.setPlugin()` reports the outcome of its own load: a plugin that fails over a
  loaded one rejects, and a plugin after a failed one loads, with no `slot.clear()` needed.
  `slot.pluginName` holds the plugin's name.
- **Fixed:** `clip.gain.set(dB)` now changes the clip's gain in the audio, with one undo step,
  on every LUNA the SDK supports. It is LUNA's Clip Gain, and like LUNA's own edit it replaces
  any clip gain line on the clip. A clip that another clip overlaps is refused (`unavailable`):
  set its `gainControl` instead.
- Pages use less memory and CPU in big sessions: `session.ready()` no longer brings every
  track's meter levels to the page, many times a second, whether it shows them or not. A
  meter subscribes itself while a page listens to it or reads its level, so pages need no
  change. Needs a LUNA with the matching change; older LUNA sends meters as before.
- `Luna.MockEngine` fixes: clip uids are unique across tracks, so clip edits on several tracks
  reach the right clip; instrument tracks have an instrument slot; uploaded WAV files report
  their real length and sample rate.
- `slot.bypassed` and `slot.setBypassed()` bypass any plugin: IN/OUT where it has a bypass
  control, power where it has none.
- `control.displayOrValue` shows a plugin parameter's value even where the plugin leaves its
  display text empty.
- `ua-builder <command> --help` (or `-h`) shows that command's options instead of running it;
  `ua-builder help <command>` does the same.
- Every Add On now has an icon for its listing: `ua-builder pack` draws one that fits what it
  does, and adds it to `manifest.json`.
- The SDK README and the `create-add-on` skill point at the `ua-ui-kit` plugin for giving an
  Add On the LUNA look.

## 3.1.2 Update 2 — 2026-12-01

- **Breaking:** Add Ons made with `ua-builder new` declare `"unload_on_close": true`, so a
  closed Add On loses its page state; keep what must survive in storage, or set it to `false`
  (see `CHANGELOG.md`).
- **Breaking:** `session.exportMain()` rejects a `range`, which LUNA's export never honoured;
  use the new `session.bounceMain({ range, outputPath })` to render a range of the main bus to
  a WAV (see `CHANGELOG.md`).
- **Breaking:** `luna.sessions.focusedUid` is `null` instead of 32 zeros when no session is
  open, and is typed `string | null` (see `CHANGELOG.md`).
- `session.context.reveal(tick)` scrolls LUNA's timeline to a position, for marker and
  section navigators.
- Every Add On can carry a screenshot for its listing: `ua-builder pack` makes one for you
  and adds it to `manifest.json`.
- `session.focusedChannel` is the track or bus LUNA has focused, or `undefined` when none:
  no fallback to another channel, unlike `session.focusedTrack`.
- `session.insertPlugins()` loads plugins on several channels as one undo step and waits until
  all have loaded; `track.insert()` takes options.
- `track.insert()` and `slot.setPlugin()` no longer time out inside a batch transaction.
- A transaction is aborted when its page goes away, and `session.abortTransaction()` recovers
  one another client left open.
- `session.undo()` right after a control write undoes that write, `undo()`/`redo()` resolve
  with the restored values already in the model, and `session.undoUid` names the newest entry.
- A slot's `params` follow undo and redo of a plugin load.
- `clip.sourceRangeAt()` tells a trim tool how far a clip can grow; `clip.trim()` says why
  LUNA refused a trim.
- `render.done()` resolves for short renders instead of rejecting with `removed`.
- `context.selectionGrouping`, `track.inputError`, `track.midiInputError` and
  `track.midiInputSource` are typed.
- A cleared selection reads `null` instead of the string `"null"`.
- A page no longer freezes when a large session closes or another loads over it, and
  `sessions.focused` follows a session loaded over the focused one.
- `luna.settled()` no longer waits 20 s or more after `luna.plugins.load()`.
- `ua-builder pack` and `install` accept an `html` with a query string, so two Add Ons in one
  manifest can share a page.
- The docs explain that a prop's `value` moves before its `onChange` listeners run.

## 3.1.2 Update 1 — 2026-11-24

- **Breaking:** `track.duplicate()` resolves to the new `Luna.Track` instead of LUNA's reply;
  use `(await track.duplicate()).id` (see `CHANGELOG.md`).
- **Breaking:** `Luna.SoloMode` is `'latching' | 'exclusive'` instead of `string`, and
  `Luna.MockEngine` sessions start `latching` (was `latch`) (see `CHANGELOG.md`).
- **Breaking:** `luna.session()` rejects with `Luna.RequestTimeout` when a session takes more
  than 15 s to load; pass `{ timeoutMs }` for longer (see `CHANGELOG.md`).
- **Breaking:** `luna.gui.setPage()` takes a `Luna.SettablePage` instead of any string, and
  resolves once the window shows the page (see `CHANGELOG.md`).
- `luna.session({ wait: true })` waits for the user to open a session.
- `luna.gui.setPage()` opens the catalog and Universe, and takes a `route` to open a page at a
  view inside it, such as a Universe path.
- Session files: `session.loadSources()`, `source.filePath()` and `reveal()`,
  `session.sourceUsage()` (which tracks and clips use each file), and `AudioSource.origin`,
  `format` and `isRender` to tell recordings, imports and bounces from renderings.
- `luna.workspace.unusedMedia()` and `deleteUnusedMedia()` run LUNA's Delete Unused Media.
- `Luna.startSourceDrag()` lets a page drag a session file onto LUNA's timeline as a clip.
- `luna.workspace.recentList()` is a live recent-sessions list that marks the open ones, and
  `luna.sessions.byPackageUid()` and `openOrFocus()` find or switch to an open session.
- Session templates: `luna.workspace.templates()` (by tag too) and
  `luna.sessions.createFromTemplate()`; `luna.workspace.addTag()` tags a package.
- `luna.sessions.create()` takes a fixed `sessionPackageUid` and a standalone folder, so an
  Add On can keep a session of its own (docs/MANIFEST.md, "An Add On with a session of its own").
- Lyrics: `session.lyrics` reads and edits a session's lyric lines, and
  `session.lyrics.transcribe()` and `session.musical.chords.detect()` run LUNA's lyric
  transcription and chord detection as awaitable jobs (`job.done()`, `Luna.JobRun`).
- `source.analysis` reads LUNA's key, tempo, instrument, transient and chord analysis of a
  source, and follows overviews as they grow.
- Automation: `writeRange()` and `trimRange()` over a tick range, clip gain automation
  (`clip.gainControl`, `Luna.clipGainAt()`), and warp markers (`clip.warps`).
- Groups: `session.groups` lists and edits mix, edit, plugin and send groups.
- Devices: `device.inputs` and `device.outputs`, live input analysis
  (`input.watchAnalysis()`), `luna.activeAudioEngine` and LUNA's Auto Gain (`luna.autoGain`).
- Tracks and buses: `track.rename()`, `track.duplicate()`'s `after`, `track.midiOutputs`,
  `track.postRecordCommands`, `session.newTracksFromInputs()`, `bus.delete()`,
  `bus.deleteWithContents()`, `bus.loadPreset()`, and `setAutomationMode()` on buses.
- Plugins and presets: `effect.setPower()`, `effect.moveTo()` and `copyTo()`, `plugin.sdkType`,
  `luna.presets.setFavorite()`, preset descriptions and `trackPresetPlugins()`.
- Session settings as props: pre- and post-roll, click during play, record and count-in, MIDI
  merge, varispeed (`transport.tempoPercent`, now writable) and the solo mode (writable).
- `session.context.midiOperation()` runs LUNA's MIDI operations (velocity, duration, legato,
  transpose, ...) on the selection, and `node.commandEnabled()` follows whether LUNA would
  take a command now.
- `session.importPath()` imports a MIDI or video file, `session.deletePlaylists()` and
  `deleteUnusedPlaylists()` delete playlist versions, and `session.moveClips()` moves clips to
  other tracks.
- `luna.preferences.context()` keeps JSON values on the computer across sessions, and
  `luna.errors` lists LUNA's error notices.
- `luna.gui.suppressProgress()` holds back LUNA's progress dialog while a page shows its own.
- Helpers: `Luna.folderTree()`, `Luna.gainToDb()`/`dbToGain()`, more note lengths with
  `Luna.dotted()` and `Luna.triplet()`, insert-slot helpers, `Luna.ErrorCodes`, and value lists
  and parsers for LUNA's track, bus, folder, stem, session and control types.
- `ua-builder feedback` opens a prefilled issue on the SDK's GitHub repository, and agents now
  end with a `LUNA BUILDER SDK IMPROVEMENT:` line (was `FEEDBACK`) and offer to send it.
- `Luna.MockEngine` models all of the above.
- The docs now say Windows loads Add On pages and media from `ua-content://` since LUNA 3.1.2,
  and that LUNA refuses a `.lunaaddon` whose `html` page is missing or outside it.

## 3.1.2 Beta 4 — 2026-11-20

- The docs now explain that LUNA 3.1.2 keeps an Add On's secrets, allowed servers and web
  storage for its install, not its `id`: an update starts with none, and removing the Add On
  deletes its secrets (docs/MANIFEST.md, "What an install keeps").
- `ua-builder install --force` on Windows updates the installed copy in place, so a reinstall
  keeps the Add On's secrets, allowed servers and web storage.
- `Luna.MockEngine` serves media files on LUNA 3.1.2's install host
  (`ua-content://<id>_t<token>/...`); `engine.installTokens` pins the token.

## 3.1.2 Beta 3 — 2026-11-19

- A new `"Education"` Add On category, for Add Ons that teach music or LUNA; `ua-builder` accepts
  it and `Luna.suggestAddOnCategories()` can suggest it.

## 3.1.2 Beta 2 — 2026-11-18

- `session.recordTakes` follows the takes LUNA is recording before they become clips: an audio
  take's waveform as it grows, a MIDI take's notes as they are played.
- `session.selectTimeline` points LUNA's edit selection at a range of tracks, so the context's
  `selectAll`, `cut`, `copy`, `paste`, `clear` and `duplicate` act on it; `Luna.Shortcuts` can
  bind LUNA's edit keys in a page with `Luna.EDIT_SHORTCUTS` (off by default).
- `Luna.MockEngine` models takes being recorded and the timeline edit commands.
- New `examples/server.html` shows an Add On calling a web server it lists in `network`.
- The SDK now comes with the Supplemental Terms for LUNA Builder SDK alongside the Apache
  License; using it means agreeing to both.

## 3.1.2 Beta 1 — 2026-11-17

- **Breaking:** inside LUNA an Add On page now reaches only the servers its new manifest
  `network` field lists and the user allows; `Luna.AddOn.network` and `networkAllowed` read them
  back. An Add On that calls a web API or loads from a CDN must list it. Needs a LUNA with the
  change.
- **Breaking:** `Luna.AddOn.target` is replaced by `Luna.AddOn.targets`, default first; a page's
  current host is still `luna.gui.thisInstance()`'s `target`. See `CHANGELOG.md`.
- **Breaking:** `luna.gui.removeImportedAddOn` is now `luna.gui.removeAddOn`, following LUNA's
  renamed `/gui` `remove_add_on` command.
- **Breaking:** LUNA's Add On Marketplace is now the Add On Showcase: its `/gui` paths moved to
  `/gui/showcase/...`, its DEV key is `add_ons_showcase`, and `Luna.MockEngine.marketplace` is
  now `Luna.MockEngine.showcase`. See `CHANGELOG.md`.
- New Add Ons declare `min_luna_version` `3.1.2`; an older LUNA will not open them.
- New manifest `requires_plugins` names the plugins an Add On goes with, and the version it
  needs. LUNA lists the Add On disabled, with the plugin it needs, and will not open it while
  one is missing or too old; an `optional` one only adds the note. `Luna.AddOn.requiresPlugins`
  and `luna.plugins.unmetRequirements()` let a page check the same. Needs a LUNA with the change.
- New manifest `targets` lets the user move an Add On between window, browser and editor from
  its header, and `Luna.addOnTarget()` tells a page which host it was loaded in. Needs a LUNA
  with the change.
- New manifest `min_width`, `min_height`, `max_width` and `max_height` set a window Add On's size
  limits; `Luna.AddOn` reads them back.
- Every Add On page now knows its own instance: `luna.gui.thisInstance()` gives its size, and
  `resize()` lets a window Add On set its own size. A `show_with_session` window's size and
  open state are now saved with the session. Needs a LUNA with the change.
- A session keeps its app Add On: it reopens on it, or with it on the toolbar when you had
  moved to the Timeline or Mixer. Needs a LUNA with the change.
- New manifest `categories` says where the Showcase lists an Add On. `ua-builder` checks the
  names, suggests some when there are none, and `new --categories` writes them;
  `Luna.AddOn.categories` reads them back from LUNA.
- New manifest `unload_on_close` unloads a window, browser or editor Add On's page when it is
  closed, so it reopens fresh instead of running on hidden.
- **MIDI SysEx:** `Luna.MidiInput` delivers whole SysEx messages from hardware (`onSysEx`, or
  `sysex: true` in `listen`), a clip's `MidiRow` has `sysex`, and
  `SendMidi.sendSysExToOutput()` sends one out of a MIDI port; needs a LUNA with SysEx. New
  example `examples/sysex.html`, a small SysEx librarian.
- `clip.midi.moveEvents()` moves a clip's non-note MIDI rows (SysEx, CC, program change, pitch
  bend, aftertouch) in one undo step. Needs a LUNA with the change.
- New `docs/DRAWING.md`: how to draw meters and playheads that keep up while LUNA plays. The
  examples' meters and playheads no longer stutter inside LUNA.
- **Fixed:** a plugin reloaded into a slot now starts at its defaults and powered on, instead
  of coming back with the old plugin's values or power state. Needs a LUNA with the change.
- **Fixed:** whole-number writes to a plugin's continuous parameters (`real.set(-3)`) are no
  longer refused or ignored by LUNA.

## 3.1.1 Beta 2 — 2026-11-03

- **Breaking:** `session.newTrack()` now resolves to the new `Luna.Track[]` and
  `session.insertClip()` to the new `Luna.Clip`, loaded, instead of LUNA's raw reply. Use
  `const [track] = await session.newTrack(...)` and `track.id` / `clip.id`. Inside a batch
  transaction both resolve at once, with props filled in at the commit.
- **Breaking:** tempo reads (`tempoAt`, `timeline.seconds`, `tickAtSeconds`) throw
  `unavailable` until the tempo map has loaded, instead of silently assuming 120 BPM. New
  `timeline.tempoLoaded` says when they can answer. To follow tempo edits, use
  `timeline.onChange`; `transport.tempo` follows only the playhead.
- `session.insertClip()` can set a clip's `layer`, what its length follows on a tempo change
  (`lengthFollows`) and its time-stretch algorithm (`algType`), or copy another clip
  (`copyOf`).
- **Fader tapers:** new `Luna.Taper` and `control.taper` give LUNA's own dB ↔ fader-position
  tables and the dB values its mixer draws hash marks at, following LUNA when a summing console
  changes a fader's taper. `Luna.MockEngine` uses the same tables, so mock faders rest at
  0.7818 (was 0.78).
- **Folder tracks:** `session.newFolder()` makes a summing or container folder track,
  `session.moveToFolder()` moves tracks and folders in and out, `bus.setFolderMode()` changes
  a folder's mode, and `session.folders` / `session.folderContents()` read the hierarchy. New
  example `examples/folders.html`.
- **Track order:** `session.channelsInOrder` lists tracks and buses in LUNA's order, and
  `session.reorder()` moves them; new example `examples/order.html`. `Luna.MockEngine` now
  numbers `order` as LUNA does, across tracks and buses together.
- `docs/FILES.md` shows how to add a file to the session as a source without putting a clip on
  the timeline (`session.uploadFile` or `session.importPath`), and place it later.
- **Fixed:** `effect.in` read plugins as bypassed while they were IN and processing (and
  bypassed ones as IN). It now follows LUNA's bypass polarity; `effect.setIn()` was already
  right.

## 3.1.1 Beta 1 — 2026-10-30

- **Breaking:** `session.preferences` is now `session.storage`, with records and fields in place of
  preferences and properties (`context.records`, `add`/`set`/`remove`/`value(record, field, ...)`),
  so rename your calls; it needs a LUNA with session storage, existing sessions keep their data, and
  `CHANGELOG.md` has the full table.
- The SDK's version now follows LUNA's: 3.1.1 is the SDK for LUNA 3.1.1.
- New blessed folders, the folders the user lets every Add On read: `luna.gui.blessedFolders`,
  `addBlessedFolder` (LUNA asks the user), `removeBlessedFolder`, and `listAllFiles` for everything
  below a folder in one call.
- Folders picked with `chooseFolders()` or dropped on an Add On can be listed only after the user
  allows it in LUNA's prompt.
- `luna.gui.serveMediaFile` serves any file in a blessed folder, and MIDI files anywhere.
- New `luna.gui.installAddOn` installs Add Ons from LUNA's marketplace, a GitHub repo or a Google
  Drive, iCloud Drive or Dropbox link, and `removeImportedAddOn` forgets a saved link.
- New `luna.gui.uninstallAddOn` asks the user to remove an installed Add On.
- `luna.gui.addOns` items have `version` and `installedFrom`.
- New track presets: `luna.presets.trackSelection`, `session.newTrackFromPreset`, `track.loadPreset`
  and `track.presetName`, including instrument plugins' presets.
- New `luna.plugins.query` and `effect.validPlugins()` list the plugins LUNA offers for a slot.
- New `effect.openEditor()`, `closeEditor()` and `editorOpen` open, close and follow a plugin's
  window in LUNA.
- New manifest `fixed_size` gives a window Add On a size the user cannot change.
- New manifest `run_hidden` keeps an Add On's page running at full speed while it is hidden.
- `ua-builder install` sets up LUNA's Add Ons folder once for every user on the computer, and on
  Windows that folder moves to `%ProgramData%\Universal Audio\LUNA\Add Ons`.
- A session storage `set` of a value with `undefined` keys resolves at once instead of waiting 4 s
  and rejecting with `no_effect`.
- New `docs/FILES-GUIDE.md` walks through getting files in and out of an Add On.

## 0.2.1 — 2026-10-22

- `luna.gui.listFiles` now lists only folders the user picked with `chooseFolders()` or dropped
  on the Add On, and rejects any other path with `uasrv.not_permitted`.
- New optional `description` manifest field, shown by LUNA and read as `description` on
  `luna.gui.addOns`; `ua-builder new --description` writes it.

## 0.2.0 — 2026-10-21

- New `Luna.SendMidi` and `Luna.QwertyMidi` play MIDI on a track live without writing to a clip.
- New `luna.midiDevices` lists LUNA's MIDI devices and their ports; `Luna.SendMidi` and
  `Luna.QwertyMidi` can send out of a device's MIDI out.
- New `Luna.MidiInput` receives live MIDI from MIDI hardware; use it instead of Web MIDI, which
  LUNA's web view does not have.
- New preset selection: `luna.presets` searches by tags, reads tag groups, asks UA Assistant for
  recommendations, and `slot.loadPreset` loads one.
- New `playlist.compiledClips` gives what each lane actually plays, with its fades and crossfades.
- New clip and fade editing (move, duplicate, split, slip, mute, heal, fades, crossfades, fade
  curves), each one undo step, plus a `docs/CLIPS.md` guide, an `edit-clips` skill and an
  `examples/clip-editor.html` example.
- New `session.preferences` keeps an Add On's settings with the session.
- New `luna.gui.serveMediaFile` gives a URL to play a local audio or video file by its path.
- New `session.musical.keySignatureAt` and `session.transactionMode`.
- Note edits work inside batch transactions, and a continuous transaction replaces each take
  rather than leaving it behind.
- `Luna.MockEngine` matches LUNA for `create_note`, `insert_clip` and key signatures.
- `npm install` of a scaffolded Add On works with npm 10 and on Windows.

## 0.1.1 — 2026-10-15

- New `luna.secrets` keeps API keys and tokens in the OS keychain, scoped to the Add On.
- New `ua-builder new --template add-on-typescript` scaffolds a TypeScript Add On, and
  `@uaudio/luna-builder-sdk/global` types the `Luna` global.
- `ua-builder pack` leaves out sources, source maps and build configs, and refuses to pack a
  page whose local scripts or stylesheets are missing.
- Inside LUNA, keys an Add On page does not handle now reach LUNA's own shortcuts, so
  `Luna.bindShortcuts` installs nothing there.
- New Add Ons declare `min_luna_version` `3.1.1`; an older LUNA will not open them.
- Manifests write the display name as `title` again, which every LUNA release reads.
- Add On ids are case-insensitive and should be lowercase; each id gets its own web storage.
- The wire types (`Luna.Port`, `Luna.Event` and others) are types again in the declarations.
- `session.newBus()` resolves only once the bus's properties are loaded.

## 0.1.0 — 2026-10-12

- Versions follow the builds UA Connect publishes: `0.1.0.<build number>`, with build `0` for
  a local build, instead of `0.1.0-alpha.N`. No API changes.
- The SDK feedback line agents write now carries the SDK version:
  `LUNA BUILDER SDK FEEDBACK: <version>`.

## 0.1.0-alpha.9 — 2026-10-09

- The SDK no longer comes from a GitHub clone: run `npm ci` in the SDK folder you were given,
  and add the plugin marketplace from that folder. No API changes.

## 0.1.0-alpha.8 — 2026-10-09

- New `luna.gui.listFiles(path)` lists a folder's files and folders as LUNA sees the disk, in
  LUNA's own natural order, and `luna.gui.chooseFolders()` opens LUNA's native folder dialog.
  Both need a LUNA that has the commands; an older one rejects them with `Luna.Unsupported`.
  `Luna.MockEngine` models both.
- New example `browse.html` ("Folder browser (Builder)") browses folders, imports an audio file
  onto a new track at the playhead, and drags audio rows onto LUNA's timeline.

## 0.1.0-alpha.7 — 2026-10-08

- The manifest's `title` is now `name`, and `Luna.AddOn.title` is now `Luna.AddOn.name`.
  LUNA and `ua-builder` still accept `title` in a manifest; rename it when convenient.
  `ua-builder new` takes `--name` (`--title` still works).
- New `docs/FILES.md`: the two ways a user's file reaches an Add On. A `File` the page can
  decode comes from `<input type="file">` or an HTML drop and goes into the session with
  `session.uploadFile()`; a path from `luna.gui.chooseFiles()` or the new `Luna.onPathDrop()`
  is for the new `session.importPath()`, which has LUNA copy the file without it passing
  through the page.
- In LUNA 3.1.0.4589 on macOS a file picker opens nothing and path drops stop after an Add On
  window is reopened; `docs/FILES.md` says what to offer instead.
- Added `luna.gui.available()`; without LUNA's UI (headless or wasm) `luna.gui` commands now
  fail at once with `Luna.Unsupported`.
- Fixed `session.uploadFile()` timing out when the same audio was already in the session.
- New example `files.html` tries every file route inside LUNA; `ua-builder probe` can drop and
  pick files (`LunaProbe`) and fake LUNA's path drops (`--luna-bridge`).

## 0.1.0-alpha.6 — 2026-10-06

- `ua-builder pack` makes a `.lunaaddon` zip file again. Double-click it to install the Add On
  in LUNA, where it lands as a plain folder. Sharing by hand is just zipping the Add On folder
  and renaming the `.zip` to `.lunaaddon`.

## 0.1.0-alpha.5 — 2026-10-02

- Added the `"editor"` Add On target, docked under LUNA's Timeline in place of the Clip Editor, with `ua-builder new --target editor`.
- Added `session.newBus()` to create an aux bus in one undo step.
- Added `clip.addNotes()` to add several MIDI notes in one undo step.
- Added `timeline.formatBarBeat()`, `timeline.onChange()`, and `marker.barBeat` and `marker.seconds` props that follow the tempo map.
- Browser and app Add Ons no longer need `width` and `height` in their manifest.
- `ua-builder new` and `install` refuse an Add On whose `id` or `title` is already installed.
- `ua-builder pack` leaves dotfiles and OS metadata files out of the bundle.
- Fixed `Luna.connect()` hanging under Node 22 when LUNA is not running.
- Documented that the SDK does not stream audio or MIDI, and that Add Ons use Web MIDI for live MIDI.

## 0.1.0-alpha.4 — 2026-10-01

- Added `Transport.setPlayStart()` to move the play start without collapsing the loop range.
- Added `session.musical.chords` for LUNA's Chord ruler, with `addChord`, `setChords`,
  `clearChords` and `Luna.parseChord()`.
- Added `session.focusedTrack` for the track the user is working on.
- Added manifest `floating` and `show_with_session` options for window Add Ons, and support
  for `target: "browser"` Add Ons, with matching `ua-builder new` flags.
- Added `Luna.connect({ engine: 'mock' })` and `?engine=mock` for running a page on an
  in-memory engine, and `ua-builder probe --mock` and `--screenshot`.
- Members added to a loaded collection now notify only once their properties are read, and
  `luna.settled()` also waits for reads in flight.
- Documented LUNA's per-target Add Ons submenus.

## 0.1.0-alpha.3 — 2026-09-30

- `ua-builder pack` now produces a `.lunaaddon` bundle instead of a zip, matching LUNA's
  installer.
- Added `luna.presets` to query a plugin's presets and `setPlugin({ presetUid })` to add a
  plugin already on a preset.
- Added typed `transport.tempo` and `transport.timeSignature` Props, `Luna.formatTimeSignature()`
  and a `{ distinct: true }` option for `Luna.derived`.
- Added `ua-builder probe` for scripted checks of a served Add On in headless Chrome, and
  `ua-builder serve` moves to the next free port when its port is busy.
- `luna.settled()` flushes change notifications immediately, making test waits deterministic.
- `Luna.MockEngine` re-derives a control's other views when one is written, as LUNA does.
- Fixed `npx ua-builder` failing with "Permission denied" in a fresh scaffold; the CLI and
  `ua-builder doctor` now restore the bin's executable bit.

## 0.1.0-alpha.2 — 2026-09-29

- Added `Transport.seconds`, `Luna.formatMinSec()` and `Luna.bindClock()` for building
  smooth playback time displays.
- `Luna.MockEngine` re-reports `location` on engine-side play-start writes and carries
  fractional `min_sec` seconds, matching the wasm engine.
- The agent skills, the scaffold README and `docs/llms.txt` now ask agents to end with a
  `UA BUILDER SDK FEEDBACK:` prompt when the SDK could support their workflow better.
- Fixed the scaffolded Add On's install (vite declared for vitest 5, SDK path relative so
  moved folders keep working); `ua-builder doctor` now flags npm older than 11 and creates
  LUNA's Add Ons folder when missing.
