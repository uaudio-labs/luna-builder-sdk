# Builder SDK examples

The `ua-luna` plugin's example set, ported to `Luna.*`. Pages load the script-tag bundle
from `../dist/luna.global.js`, so run `npm run build` in the builder folder first; the
`check-*.mjs` scripts import the module build from `../dist/index.js` and run under Node.

## Pages

| File | Shows |
|---|---|
| `arrangement.html` | The session as a timeline: a lane per track, a bar\|beat ruler through the tempo map, every audio clip drawn from LUNA's overview data at the current zoom, every MIDI clip's notes, and the playhead. Live: trims, moves, renames, deletes and imports appear without a refresh. |
| `clip-editor.html` | Multi-track clip and fade editing over LUNA's compiled clips: drag to move or trim, drag corner handles for fades and the edit handle for a crossfade, and a panel for split, duplicate, mute, slip, heal, layering, fade shape and curve, and whole-lane fades. Each edit is one undo step; the lanes follow edits made in LUNA. |
| `editor.html` | Every clip, marker and note edit the SDK offers, one undo entry each, with LUNA's own selection read back after every action to prove it was put back. |
| `addon/` | The smallest useful Add On: one file, one button on the master bus mute, and the whole connection lifecycle. The copy-out starting point. |
| `mixer.html` | A strip per channel: fader, pan, mute, solo, meter with held peak and clip. A drag is one undo entry. `?all=1` includes the system tracks. |
| `order.html` | Track and bus order by drag and drop, in and out of folders: every track and bus in LUNA's one order (`session.channelsInOrder`) with its `order` number, LUNA's own click, count-in, master and cue channels included (untick to hide them and see the gaps), folders indented. Click, Cmd/Ctrl-click (any rows, with gaps) and Shift-click to select; drag the selection above or below any row, or below a folder row to put it inside, and it lands there as one block in one undo entry (`session.moveToFolder()`), a folder with its contents. Below a folder's last row, move left to drop after the folder instead of in it; the drop line is indented to the level and the drag label names the folder. ▲/▼ step one row (`session.reorder()`); rows LUNA renumbers flash, so a drag in LUNA's track list shows too. |
| `inserts.html` | Insert slots, the plugin catalog, parameters with the plugin's own readouts, IN/OUT and remove, and each plugin's meters with their raw values. Click a plugin's name to show or hide its editor window in LUNA; the name stays lit while the window is open. |
| `plugins.html` | The plugin catalog as a table: manufacturer, name, categories and plugin id for every plugin LUNA knows, filtered as you type (each word must appear in one of the columns). "Installed only" hides catalog entries that are not installed. It subscribes to the catalog (`luna.plugins.watch()`, `onAnyChange`), so a plugin added, removed or changed shows without a refresh. |
| `presets.html` | Preset selection for a plugin on any insert: type to filter presets by name, pick tags from the plugin's tag groups (any or all), and see UA Assistant's recommendations for the same text, kept within the selected tags. Click to load a preset onto the slot. Built on `luna.presets.selection()`. |
| `add-on-presets.html` | An Add On's own presets (`luna.presets.addOn(id)`): a few settings saved as JSON presets, with read-only factory presets that come with the Add On (the `add-on-presets/` folder, named by `"presets"` in its manifest entry) beside the user's own. Load, save, save as, rename, move and delete presets, make, rename and delete folders, and export or import the user's presets as a file. The list follows changes another client makes. |
| `track-presets.html` | New Track From Preset: pick a category, tags and search over track presets and installed instrument plugins' presets, click one to make a track from it, then keep clicking to replace the preset on that track until Done. Built on `luna.presets.trackSelection()`, `session.newTrackFromPreset()` and `track.loadPreset()`. |
| `ruler.html` | Live bar\|beat ruler over the tempo map with tempo, signature and key rows, clickable markers, and LUNA's own playhead annotation beside the SDK's. |
| `sends.html` | Every send and cue output: level, pan, mute, pre-fader, enable, meter, destination, and a picker that reroutes it (assign appends, so it uses `retarget`). |
| `automation.html` | The first track's volume lane drawn live: insert a ramp, move, revalue and delete breakpoints, and drive the track's automation mode. |
| `jobs.html` | Bounce channels or run LUNA's own main-bus export, with live state, progress and time remaining, and abort or delete any render. |
| `folders.html` | Folder tracks: the session's tracks and aux buses as a tree, a form that makes a summing or container folder (`session.newFolder()`), one that makes a track inside a folder (`newTrack({ folderUid })`), a "Move to…" on every row (`session.moveToFolder()`), ▲/▼ to move a row among its siblings (`session.reorder()`), a mode picker on every folder (`bus.setFolderMode()`), and where each main output goes, so LUNA's rerouting shows as things move. |
| `files.html` | The two ways a user's file gets in, side by side (docs/FILES.md): a file picker and an HTML drop zone giving `File`s (decoded in the page, then `uploadFile`), and native path drops and LUNA's dialog giving paths (`importPath`). Logs every event, so it doubles as the inside-LUNA check. A second tab, **Folders**, is a Finder-style window over the blessed folders: the sidebar is `luna.gui.blessedFolders` as a folder tree (triangles open the folders inside each; one that is gone shows as not available), back, forward, enclosing folder and a path bar, `listFiles()` per folder with each entry's kind, double-click (or Enter) to open a folder, Add Folder… (`chooseFolders()`), a ✕ on each blessed folder (click twice, or Delete twice) and a Remove button for one that is gone (`removeBlessedFolder()`), "Ask LUNA for access…" (`addBlessedFolder()`) for a folder that is no longer blessed, and Import (or double-click, or drag to the timeline) for audio files: `importPath()` onto a new track at the playhead in one undo entry. `?tab=folders&folder=<path>` opens it on a folder. |
| `secrets.html` | `luna.secrets`: save, read and delete an API key in the OS keychain inside LUNA (page memory elsewhere), and check that LUNA does not answer an iframe. Installed as two Add Ons with different ids over the one file, to show each has its own keys. |
| `server.html` | Calling a web server from an Add On: its manifest entry lists `musicbrainz.org` in `network` (docs/MANIFEST.md, "Network"), the page shows what it asked for and what the user allowed (`addOn.network`, `addOn.networkAllowed`, found through `luna.gui.thisInstance()`), searches MusicBrainz for a song (prefilled with the session name), adds a marker at the playhead named after a result, and opens its page in the browser with `luna.gui.openUrl()`. A second button fetches a server the manifest does not list and logs the `securitypolicyviolation` LUNA raises. |
| `browse.html` | A folder browser over the folders you give LUNA: `luna.gui.listFiles()` for each folder, LUNA's folder dialog (`chooseFolders()`), a dropped folder or a typed path inside one to start, an Import button that copies an audio file in (`importPath`) and puts it on a new track at the playhead in one undo entry, and audio rows you can drag onto LUNA's timeline. Needs LUNA's `/gui`. |
| `import.html` | Pick or drop a file, watch it upload to LUNA in chunks, see it in the live source list, place it as a clip through the tempo map. |
| `midi-input.html` | Live MIDI input from the MIDI devices LUNA sees, through `Luna.MidiInput`: a log of every message with its time, device, type, channel and bytes, the notes held, and each controller's latest value. Pick one device or all; pause or clear the log. |
| `sysex.html` | A small SysEx librarian: every SysEx a device sends, logged with its manufacturer and length (`MidiInput.onSysEx`); click one for its hex dump, to send it back out or copy it. Send typed hex, a Universal Identity Request (the reply is decoded: manufacturer, family, model, version), or every message in a `.syx` file (`SendMidi.sendSysExToOutput`). |
| `pianoroll.html` | A live read-only piano roll over one MIDI clip: notes edited in LUNA appear without a refresh. |
| `tracks.html` | The raw wire: list the focused session's tracks through `luna.raw`, with no model layer. |

Inside LUNA, keys a page does not `preventDefault()` go on to LUNA's own shortcuts. Every page
that connects also calls `Luna.bindShortcuts(luna)`, so undo, redo, play and record work when it
runs outside LUNA; `tests/unit/examples-api.test.ts` enforces it.

## Checks

Node scripts that verify the SDK against a live LUNA, each printing a JSON report and
exiting non-zero on failure. They are the harnesses named by the open checks in
`docs/EVIDENCE.md`, so they are how facts 39-44 get re-measured.

```sh
node examples/check-sync.mjs                  # does the model follow another client's write?
node examples/check-musical-time.mjs          # the tempo map against get_tempo and LUNA's own annotations
node examples/check-arrangement.mjs           # every clip and waveform against an independent read
node examples/check-clips.mjs --slow          # a second client edits clips and markers; the lists must follow
node examples/check-editing.mjs --slow        # the SDK's own edits, seen from a second client; one Undo reverses each
node examples/check-waveform.mjs --slow       # overview pairs against a known ramp; direct vs time-stretched clips
node examples/check-record.mjs                # a real record pass on the first device input (rolls the transport)
node examples/check-automation.mjs            # breakpoints: insert, move, revalue, delete, clear, mode
node examples/check-sends.mjs                 # assign, append, retarget, move, unassign (fact 43)
node examples/check-midi.mjs                  # LUNA's own note edits, followed through clip.midi (facts 39-41)
node examples/check-import.mjs                # chunked upload, path import, MIDI as a clip, arm (fact 42)
node examples/check-jobs.mjs                  # offline bounce, export, a real-time bounce aborted (fact 44)
node examples/create-session.mjs --replace    # a scratch session with tracks
node examples/create-tempo-session.mjs --replace   # a fixture with tempo and signature changes
```

Most take `--slow` to pause between steps so the matching page can be watched. They change
the open session and clean up after themselves; the undo entries remain.

`addon/` is deliberately **not** in `manifest.json`: it is the copy-out template, and it
carries its own single-Add-On `manifest.json` in the self-contained shape LUNA wants for an
installed folder. Copy it out, put the bundle beside its `index.html`, repoint the script
tag at `./luna.global.js`, then `npx ua-builder install`. For a fuller starting point — logic
split out from the DOM, tests against `Luna.MockEngine` — use `npx ua-builder new` instead.

## Run inside LUNA

Symlink this folder into LUNA's Add Ons directory and the entries in `manifest.json` appear
under LUNA's Add Ons menu. LUNA rescans the folder, so no restart is needed.

```sh
ln -s "$(pwd)" "/Library/Application Support/Universal Audio/LUNA/Add Ons/Builder SDK Examples"
```

`manifest.json` uses `local_content_offset: ".."` so the pages can reach `../dist/`.

## Run in a browser against LUNA

Open a page from any static server (or `file://` on macOS) while LUNA is running. With no
`?port=` on the URL, `Luna.connect()` falls back to `ws://localhost:4718`.

```sh
npx ua-builder serve          # http://localhost:8790/
```
