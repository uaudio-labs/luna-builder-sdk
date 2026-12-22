# What you can build

A LUNA Add On is a web page with a `manifest.json`. LUNA opens the page and connects it to its
engine, and from then on the page reads and changes the open session through the `Luna`
namespace. The same page also runs in an ordinary browser on the same computer, talking to
LUNA there. This page lists what that reach covers, how an Add On reacts to what happens in
LUNA, and what is out of reach, so you can tell early whether an idea fits.

For finished ideas to hand to a coding agent, see [RECIPES.md](RECIPES.md). Every feature is
listed by area in `FEATURES_LIST.md`, beside this SDK's README.

## Where an Add On shows

The manifest's `target` (or `targets`) says where it opens; [MANIFEST.md](MANIFEST.md) has the
details.

| Target | Where | Suits |
|---|---|---|
| `window` | Its own window, from the **Add Ons > Windows** menu; `floating` sets how it layers with LUNA's. | Panels, remotes, meters, anything the user keeps beside the timeline. |
| `browser` | The right-hand side panel on the Timeline and Mixer pages, where Media, Markers and Lyrics show. | Lists and pickers: markers, presets, files, notes about the session. |
| `editor` | The bottom panel of the Timeline, in place of the Clip Editor. | Editors for what is selected: clips, notes, fades. |
| `app` | LUNA's main window, listed under **Add Ons > Apps** and on LUNA's dashboard. It stands on its own and manages the sessions it needs. | Tools that replace LUNA's Timeline and Mixer for a task: a songwriting pad, a practice tool. |
| `page` | LUNA's main window too, under **Add Ons > Apps**, as one more page beside the Timeline and Mixer. It goes with the open session. | A view of the session LUNA lacks: an arrangement overview, a notation page. |

Three manifest flags matter for Add Ons that work without being looked at:

- `run_hidden`: the page keeps running at full speed while hidden. Use it for anything that
  keeps time or must react while another page is in front.
- `unload_on_close`: when `false`, closing the Add On leaves its page loaded and running.
- `show_with_session`: the window opens with the session and is saved with it.

## What it can see and change

Everything below is typed in the SDK, and changes are undoable in LUNA unless noted.

- **Sessions**: list, open, create (from templates too), save, undo and redo; group several
  edits into one undo step with `session.transaction()`.
- **Transport**: play, stop, record, locate, loop and punch marks, the playhead, and following
  all of these as they change.
- **Tracks, buses and mixing**: create, rename, reorder, fold and delete tracks and buses;
  faders, pans, mutes, solos, record arm, inputs, outputs and sends; meters.
- **Plugins and presets**: insert, bypass, remove and reorder plugins, set their parameters
  with LUNA's own readouts, search and load presets.
- **Its own presets**: save the Add On's settings as presets the user names and files in
  folders, beside factory presets the Add On ships (MANIFEST.md, "Presets").
- **Automation**: read and write automation lanes and modes.
- **Clips**: insert, trim, move, split, slip, copy (`seg.copyRange()`), fade, crossfade and
  warp audio clips; draw them as LUNA does, waveforms included ([CLIPS.md](CLIPS.md)).
- **MIDI**: read and edit MIDI clips and notes, CC and SysEx; play MIDI live on a track or out
  of a MIDI port (`Luna.SendMidi`); receive live MIDI from hardware (`Luna.MidiInput`).
- **Recording**: arm tracks, set up inputs and record a take (`session.record()`).
- **Bouncing and exporting**: render channels, the main bus or a range of one track
  (`session.bounceRange()`) to files or to new sources in the session.
- **Time and harmony**: markers, tempo, time and key signatures, LUNA's Chord ruler, the grid
  (`timeline.gridTicks()`), and conversions between ticks, bars, beats and seconds.
- **Analysis**: LUNA's chord detection and lyric transcription, and what LUNA analysed about a
  source (key, tempo, transients).
- **Files**: import the user's audio, MIDI and video files, by `File` or by path
  ([FILES.md](FILES.md)).
- **Storage**: data kept with the session or across sessions, and secrets in the keychain.
- **LUNA itself**: switch LUNA's page, show progress, install Add Ons, read LUNA's error notices.

Anything LUNA's engine publishes but the SDK does not type is still reachable with `luna.raw`
([PROTOCOL.md](PROTOCOL.md)): read, write and follow any path, and run any command. Treat
what you find there as unsupported: names can change between LUNA versions. `ua-builder tree
<path>` prints what a node holds on the running LUNA.

## Reacting to LUNA

Most automations are one pattern: follow a value with `onChange`, and write something when
it moves. Follow the session too, because the user can open another one at any time.

This one drops a marker wherever playback stops. Give the Add On `"run_hidden": true`, so it
keeps working while its window is hidden. `follow()` runs again when the session list
changes, so it checks it is not already following that session.

```js
const luna = await Luna.connect();

let current;
let stop;
async function follow() {
  const session = await luna.session();
  if (session === current) return;
  current = session;
  stop?.();
  const transport = session.transport;
  let lastTick = 0;
  let wasPlaying = transport.playing.value === true;
  const offLocation = transport.location.onChange(() => (lastTick = transport.location.value?.tick ?? lastTick));
  const offPlaying = transport.playing.onChange(() => {
    const playing = transport.playing.value === true;
    if (wasPlaying && !playing) session.addMarker(lastTick, 'Stopped here').catch((e) => console.error(e.code));
    wasPlaying = playing;
  });
  stop = () => {
    offLocation();
    offPlaying();
  };
}
luna.sessions.onChange(() => void follow());
await follow();
```

The same shape covers "solo the vocal while recording", "loop the section the playhead is
in" or "mute the click on the chorus": the value you follow and the write change, the wiring
does not.

## Out of reach

- **Audio in the page.** The SDK does not stream audio to or from the page: an Add On cannot
  process, monitor or analyse audio as it plays. It can have LUNA render audio to a file or
  a new source (bouncing), read a source's waveform overview (minimum and maximum per slice,
  not samples), and play its own files with the browser's audio.
- **Web MIDI.** LUNA's web view on macOS has none. Use `Luna.MidiInput` and `Luna.SendMidi`,
  which reach the MIDI devices LUNA lists.
- **Another computer.** A browser page reaches the LUNA running on its own computer only.
  The exception is an Add On listing `"remote"` in `targets`, which LUNA itself opens on a
  paired phone, tablet or computer on the same network (MANIFEST.md, "On another device";
  not in released LUNA builds yet).
- **More than one session.** LUNA has one session open at a time; creating or opening another
  closes the one that is open.
- **Taking back an edit.** An Add On cannot remove an undo entry, and LUNA has no command that
  deletes a source from a session (fact 274): put things back with further edits, or by undo.

When something you need is missing, say so: `ua-builder feedback improvement` opens a
prefilled issue, and coding agents note what they missed as `LUNA BUILDER SDK IMPROVEMENT`.
