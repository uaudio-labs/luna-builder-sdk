# Quickstart

Build a LUNA Add On with `@uaudio/luna-builder-sdk`, all under `Luna`. Read once; then use the headings.
No audio streaming. Live MIDI out is `Luna.SendMidi` and `Luna.QwertyMidi`, live MIDI in from hardware is `Luna.MidiInput` (section 10). Use `Luna.MidiInput` for MIDI input, not Web MIDI (`navigator.requestMIDIAccess()`): LUNA's macOS web view has no Web MIDI, and `Luna.MidiInput` hears the devices LUNA's MIDI settings list, the same way inside LUNA and in a browser.

## 1. Create and run

```sh
npx ua-builder new my-add-on --name "My Add On"
cd my-add-on && npm install
npm test                  # mock engine, no LUNA
npx ua-builder serve      # http://localhost:8790/  (with LUNA running: live data)
npx ua-builder install    # link (macOS) or copy (Windows) into LUNA's Add Ons folder
```

The scaffold has `index.html`, `logic.js` (engine logic, tested), `main.js` (DOM) and
`vendor/luna.global.js` (the SDK). `manifest.json` is what LUNA reads; see `MANIFEST.md`.
TypeScript or React: `--template add-on-typescript` builds `src/` into one classic script, `dist/main.js`,
with `Luna` a typed global (`"types": ["@uaudio/luna-builder-sdk/global"]`); its README has the rest.

## 2. Connect

```js
const luna = await Luna.connect();               // inside LUNA (?port= on the URL) or LUNA on localhost
const luna = await Luna.connect({ engine: 'mock', setup: (e) => e.addSession('s', { tracks: ['Vox'] }) }); // no engine (or ?engine=mock)
```

Throws `Luna.NotRunning` if nothing answers; afterwards it reconnects by itself. An `https:` page
tries `wss://` first and `ws://` if that does not open; `{ secure: true | false }` picks one. `luna.status`
is a Prop (`connecting | connected | disconnected | closed`); `luna.engine` names the engine.

Inside LUNA, every key the page does not `preventDefault()` goes on to LUNA's own shortcuts. Bind the standard
ones (undo, redo, play, record) after connecting so they also work outside LUNA; inside LUNA the call does nothing:

```js
Luna.bindShortcuts(luna);                                                // fact 79
Luna.bindShortcuts(luna, { bindings: { togglePlayback: [] } });          // keep Space for the page
```

## 3. Props and Collections

Every observable value is a `Prop`:

```js
track.name.value;                       // read the cached value (undefined until loaded)
const stop = track.name.onChange(() => render());   // no arguments; read .value; runs next frame, after .value moved
await track.name.set('Lead Vocal');     // optimistic write, rolls back on rejection
stop();
```

Every list is a `Collection`: `.items`, `.byId(id)`, `.onChange(fn)`, `.load()`, `.membersReady()`. A member the
engine adds is in `.items` at once but empty until the SDK has read it; `onChange` and `membersReady()` wait for that
read. Notifications coalesce per frame. Writes resolve on acknowledgement; `.value` holds them at once, echoed or not (fact 6).

## 4. Session

```js
const session = await luna.session();   // focused session, subscribed and loaded
session.name.value; session.canUndo.value; session.changeCount.value;
await session.undo(); await session.redo(); await session.save({ label: 'v2' }); // undo/redo resolve with the restored values in the model
await session.transaction('Rename all', async () => { /* many writes -> one undo step */ }); // { continuous: true } for a drag: each command replaces the last
```

`luna.sessions` lists open sessions (`items`, `focused`, `focusedUid`; follow `focused.onChange`)
and makes them: `await luna.sessions.create({ name })`, `await luna.sessions.open(packageUid)`. A session an Add On keeps for itself: [MANIFEST.md](MANIFEST.md#an-add-on-with-a-session-of-its-own).

## 5. Transport

```js
const t = session.transport;
t.location.onChange(() => el.textContent = Luna.formatBarBeat(t.location.value?.bar_beat));
await t.play(); await t.stop(); await t.toggle(); await t.record(); await t.toggleRecord();
await t.seek({ bar: 1 });               // downbeat of bar 1; also { bar, beat, tick } or a raw tick
await t.returnToZero();                 // LUNA's Return To Zero: the arrangement start
await t.setLoop(0, Luna.WHOLE_NOTE * 8); await t.looping.set(true);
t.tick; t.seconds;                      // playhead: ticks, and wall-clock seconds via the tempo map
t.tempo.value; t.timeSignature.value;   // at the playhead only (location pushes); for tempo edits use session.musical.timeline.onChange
Luna.formatMinSec(t.seconds, { fraction: 1 });    // "01:30.5": zero-padded, floored, negatives clamp to 0
Luna.formatTimeSignature(t.timeSignature.value);  // "4/4"; "-/-" until loaded
const release = Luna.bindClock(clockEl, t);       // smooth MM:SS.s clock while playing
```

Tick 0 is not always bar 1, so seek to `{ bar: 1 }`; `returnToZero()` goes to the arrangement
start. A seek sets the play start and both loop marks, like LUNA's locate; `setPlayStart(to)` keeps
the loop. Both resolve once LUNA shows it; playing, they jump unless `{ sync: 'next_bar' | 'loop_end' }`.

`location` arrives only several times a second (its `min_sec` seconds can be fractional, fact 96).
`Luna.bindClock(el, t, { render })` anchors on each push and interpolates per frame while playing.

Ticks: `Luna.TICKS_PER_BEAT` (96e9), `Luna.WHOLE_NOTE`, `Luna.QUARTER_NOTE`, ...
`session.musical.timeline.barBeat(tick)` and `.seconds(tick)` honour tempo and meter changes; `timeline.formatBarBeat(tick)` gives LUNA's `5|3|240` (barBeat's `tick` is engine ticks, which `Luna.formatBarBeat` converts).

## 6. Tracks, buses, controls

```js
session.visibleTracks;                  // user tracks in order (hides LUNA's click/count_in)
session.master; session.folders;       // the master bus; folder tracks: newFolder(), moveToFolder()
const track = session.tracks.byId(uid);
await track.loadStrip();                // track props, its controls (solo), main output controls, destinations
track.trackType.value; track.color.value; track.recordEnabled.value;
const [bass] = await session.newTrack({ name: 'Bass', trackType: 'audio', stemFormat: 'mono' });   // the new Track(s)
await track.delete();
```

Controls have three views of one value plus a display string:

```js
track.gain.display.value;               // "0.0"
track.gain.normalized.value;            // 0..1
track.gain.real.value;                  // dB; track.gain.taper.value maps dB ↔ normalized, .marks() for hash marks
await track.gain.real.set(-6);          // one-shot: touch-bracketed for undo/automation
await track.mute.toggle(); track.mute.on;   // switches
await track.pan.resetToDefault();       // LUNA's default (centre); for double-click-to-reset
track.solo;                             // strip-level control on every track and bus; mute/gain/pan live on the main output
track.main.pans;                        // [pan] on mono, [pan_left, pan_right] on stereo (fact 84)
const bus = session.buses.items.find((b) => b.busType.value === 'aux') ?? await session.newBus({ name: 'FX' });
await track.outputs.load(); const send = track.outputs.byId('send_0');
await send.retarget(bus.id);            // assign appends; retarget replaces (fact 43)
send.destinations.value;                // [{ uid, busUid, name, error }]; send.unassign(dest.uid)
track.meter.onChange(() => bar.style.transform = `scaleY(${track.meter.max})`);  // subscribes while observed; DRAWING.md
```

Anything untyped: `track.property('latency_override')`, `track.command('name', payload)`.

**Touch every control a user edits**, or the edit is not one undo step and automation pass (fact 78):

- **Discrete (click):** buttons, toggles, menus, steppers, reset. Write once with `set()`,
  `toggle()` or `resetToDefault()`; the SDK touches, writes and releases. No `begin()`/`end()`.
- **Continuous (drag):** faders, knobs, XY pads: touch on press, write per move, release on up.
  `Luna.bindRange(input, control)` does it for `<input type="range">`, `Luna.bindDrag(el,
  control)` for a div or canvas knob (keys, double-click reset, `role="slider"`). Both follow
  LUNA except mid-drag and settle on its value on release.

```js
muteButton.onclick = () => track.mute.toggle();                 // discrete
Luna.bindRange(fader, track.gain);                               // continuous: <input type="range">
Luna.bindDrag(knob, track.pan, { render: (v) => knob.style.setProperty('--turn', `${(v - 0.5) * 300}deg`) });
const strips = new Luna.Bindings();                              // pass { bindings: strips } to both
session.tracks.onChange(() => void strips.whenIdle(render));    // render() begins with strips.clear()
```

`control.touchable` is false only for a non-automatable continuous control. Never rebuild a
fader mid-drag or its release is lost: `Luna.Bindings` collects listeners and bindings and
`whenIdle` waits out a drag. Own pointer code: `Luna.bindGesture` or `control.begin()`/`end()`.

## 7. Playlists, clips, sources

```js
const pl = session.playlistFor(track);  // the active take lane
await pl.clips.load();
for (const c of pl.clips.items) c.start.value, c.stop.value;     // ticks
c.sourceStart.value, c.sourceStop.value;                         // nanoseconds into the file
const clip = await session.insertClip({ trackUid, sourceUid, startTick: 0, stopTick: Luna.WHOLE_NOTE, sourceStopNs: 2e9 });   // the new Clip; an audio clip needs its source span (ns); copyOf: c copies one
await c.trim(a, b); await c.move(b); await c.split(a); await c.slip(10e6); await c.setMuted(true); await c.delete();   // one undo step each (fact 117)
await c.setFadeIn(Luna.QUARTER_NOTE, { shape: 'equal_power' }); await c.crossfade(next, Luna.EIGHTH_NOTE); await c.addNote(60, 0, Luna.QUARTER_NOTE);
await c.addNotes([60, 64, 67].map((pitch) => ({ pitch, tick: 0, lengthTicks: Luna.QUARTER_NOTE })));  // one undo step
const ov = await session.sources.byId(c.sourceUid.value).overview({ index: 0, count: 1024 });   // min/max floats -1..1, one page
const first = track.playlistUid.value; await session.newPlaylists([track.id], { duplicate: true }); await session.setActivePlaylist(track, first);   // the new take plays until you switch back by uid (setPlaylist goes by version)
```

Clips can overlap, and the higher layer plays: draw a lane from its compiled clips, which resolve that, with their fades as `seg.fadeIn`/`seg.fadeOut` in ticks (fact 116). A stretched clip draws LUNA's render (fact 73):

```js
await pl.compiledClips.load();                              // asks LUNA to publish them for this lane
const t = session.musical.timeline, cache = new Luna.Waveforms(), kind = Luna.kindForScale(nsPerPixel);  // 'coarse' past 31.25 ms per pixel
for (const seg of pl.compiledClips.inOrder()) {             // non-overlapping, earliest first
  const clip = pl.clips.byId(seg.clipUid.value), audio = Luna.compiledClipAudio(t, seg, clip, session.sources);  // undefined => draw an outline, never silence
  const range = await cache.range(audio.source, audio.startNs, audio.stopNs, kind);
  const gain = session.context.waveformZoom.value * 10 ** ((clip.gain.value ?? 0) / 20);   // LUNA's waveform zoom times the clip gain
  const cols = Luna.waveformColumns(range, width, (i) => Luna.audioNsAtTick(t, seg, audio, tickAtPx(i)), { gain });   // one min/max per pixel per channel
  const lanes = Luna.waveformLanes(cols.channels.length, top, height, 0);   // stereo: left lane above right
  ctx.beginPath(); cols.channels.forEach((ch, c) => Luna.traceWaveform(ctx, ch, lanes[c], x0)); ctx.fill();   // LUNA's shape (fact 93)
}
```

`examples/arrangement.html` is the whole picture, live; `docs/CLIPS.md` and `examples/clip-editor.html` cover editing clips and fades.

## 8. Effects and plugins

```js
await luna.plugins.load();
const comp = luna.plugins.find('1176')[0];          // or byCategory('Compressor')
const slot = await track.insert(comp.id);           // first empty slot; resolves once loaded, rejects with plugin_error (fact 86); in a batch transaction it does not wait: use session.insertPlugins([{ channel, pluginId }]) for many in one undo step
slot.loaded.value; slot.params; await slot.meters.load(); slot.meters.items[0]?.value; await slot.setBypassed(true); // parameters are Controls, touched on write; bypass is setBypassed (or setIn), not `enabled`
const sel = luna.presets.selection(slot.pluginId.value); await sel.ready();   // preset picker; sel.groups = tag chips by group (fact 120)
await sel.search.set('warm'); await sel.toggleTag('Clean'); await sel.settled(); // filters names + tags, debounced, stale replies dropped
sel.presets.items; sel.recommendations.items;  // UA Assistant's picks for the text, within the tags: need luna.assistant.enabled and the plugin inserted after it connected (fact 121)
await slot.loadPreset(sel.presets.items[0].uid); sel.dispose(); await slot.clear();   // examples/presets.html
```

## 9. Markers, chords, tempo, selection

```js
await session.addMarker(Luna.WHOLE_NOTE * 8, 'Chorus'); session.markers.sorted; await marker.delete();
await marker.rename('Verse'); await marker.moveTo(Luna.WHOLE_NOTE * 12); Luna.formatBarBeat(marker.barBeat.value); marker.seconds.value; // both follow the tempo map
await session.musical.setChords([{ tick: 0, name: 'C' }, { tick: Luna.WHOLE_NOTE, name: 'Am7/G' }]); // Chord ruler, one undo entry; session.musical.chords.sorted[1].parsed → { root: 'A', type: 'm7', bass: 'G' }; .structure.value → LUNA's reading, { kind: 'chord', root: 9, bass: 7, intervals: [0, 3, 7, 10], ... } (LUNA 3.1.3+)
await session.musical.setTempo(96); await session.musical.setTimeSignature(3, 4, 5);
session.focusedTrack.value; session.focusedChannel.value; // track to work on (falls back) | focused track or bus, else undefined
await session.context.select({ startTick, stopTick, trackUids: [track.id] });
await session.context.duplicate(); await session.context.nudge(Luna.SIXTEENTH_NOTE);
await session.moveClips(toTick, { copy: true });    // uses the selection when no range given
await track.gain.automation.insert([{ tick: 0, value: 0 }, { tick: Luna.WHOLE_NOTE, value: -6 }]);
await track.setAutomationMode('touch');
```

Editing verbs answer `null` whether or not anything happened (fact 71). Wait for the model
with `Luna.settle`, which also waits for any other state, such as another client's clip:

```js
await clip.delete();
await Luna.settle(() => !pl.clips.byId(uid), 'delete clip', { refresh: () => pl.clips.reload() });
```

## 10. MIDI edits and recording

Velocity, mute and note deletion go through LUNA's edit *selection* (fact 74): the SDK swaps in its own and restores yours. In a batch `transaction()` the lists catch up at the commit; `lane.createNotes` needs a continuous one, where each call replaces the last take (fact 115). To play a note live instead, `new Luna.SendMidi(luna).sendMidiNote(session.uid, track.id, 60, 100, true)`; `sendNoteToOutput(device, 60, 100, true)` plays a hardware synth on one of `luna.midiDevices`; `Luna.QwertyMidi` plays from the keyboard. To hear a MIDI keyboard, `new Luna.MidiInput(luna).onNote(device, (note, velocity, on) => ...)` (or `listen(device, (m) => ...)` for every message, `'all'` for every device) after `luna.midiDevices.load()`; it returns the function that stops it. SysEx arrives only through `onSysEx(device, (bytes) => ...)` (or `listen` with `{ sysex: true }`), and `sendSysExToOutput(device, bytes)` sends one. Do not use Web MIDI for this; `examples/midi-input.html` is a whole page.

```js
await clip.midi.ready();
clip.midi.notes.items;                                   // live; startTick/stopTick count from the clip's start
await clip.midi.setVelocities(clip.midi.notes.items.map((n) => ({ note: n, velocity: Math.round(n.velocity * 0.8) })));
await clip.midi.setMuted(quietNotes, true);              // one "Mute Notes" entry
await clip.midi.deleteNotes([note]);                     // one entry, selection restored
await session.transaction('Up an octave', async () => { await clip.midi.deleteNotes(old); await clip.addNotes(raised); }); // one undo step
```

One call records a pass (arm, count in, punch, stop, disarm) and resolves to a drawable take (fact 75):

```js
const inputs = await luna.audioInputs();                 // /devices/<d>/inputs
const take = await session.record({ track, inputUid: inputs[0].uid, startTick: 8 * Luna.TICKS_PER_BEAT, seconds: 8 });
Luna.clipAudio(take, session.sources);                     // drawable straight away
```

## 11. Workspace and LUNA's UI

```js
const recent = await luna.workspace.recent(10);    // [{ uid, name, path, online, lastOpened, ... }]
await luna.sessions.open(recent[0].uid);           // or copy a template: createFromTemplate({ templatePackageUid, name })
const paths = (await luna.gui.available()) ? await luna.gui.chooseFiles() : []; // paths, not Files
await luna.gui.setPage('mixer'); await luna.gui.openUrl(url); await luna.gui.revealPath(path);
const task = await luna.gui.startTask('Rendering'); await task.progress(50); await task.done();
await luna.gui.installAddOn({ url: 'https://github.com/<owner>/<repo>' }); // LUNA asks the user; watch luna.gui.addOns
```

`/gui` is absent on a headless engine. Getting a user's file in: [FILES.md](FILES.md).

## 12. Escape hatch

```js
await luna.raw.get('/sessions/abc?properties=0&commands=0');
await luna.raw.set('/sessions/abc/looping', true);
await luna.raw.post('/sessions/abc/new_track', { uid: 'abc', name: 'X' });
luna.raw.subscribe('/sessions/abc', (e) => console.log(e.path, e.operation ?? e.data), { recursive: true });
```

Every command self-describes: `get <node>?properties=0&children=0` returns its JSON schemas.

## 13. Errors

All errors are `Luna.Error` with `.code`: the engine's string (`uasrv.invalid_property`, `uasrv.read_only`,
`uasrv.invalid_object`), or `not_running`, `timeout`, `disconnected`, `invalid_path`, `no_session`, `unsupported`, `unavailable`, `no_effect` (the edit
never showed, fact 71) or `disposed` (the node is gone; `node.onDispose(fn)`). A `get` on a missing path answers `{}`, not an error.

## 14. Testing

```js
const engine = new Luna.MockEngine();
engine.addSession('abc', { name: 'Demo', tracks: ['Vocal', 'Bass'] });
engine.addPlugin('com.uaudio.uadx.1176', { name: 'UA 1176', categories: ['Compressor'] });
const luna = await Luna.connect({ port_: engine.port() });
const session = await luna.session();
engine.setValue('/sessions/abc', 'playing', true);  // engine-side change
await engine.settled();                              // pushes delivered
await luna.settled();                                // listeners notified
engine.selectTrack('abc', 'Bass');  // a click: selects it and makes it session.focusedChannel
engine.requests; engine.touches; engine.transactions; engine.fail(path, code);
```

Wait in that order, always. After `engine.settled()` pushed values are current, but listeners
are coalesced to the next frame and a just-added member is still being read; `luna.settled()`
waits for both. An unchanged value fires no `onChange`; a prop's first value does.

The mock mirrors LUNA (`docs/EVIDENCE.md`), its playhead moving while playing too (`{ clock: false }` stops it). Live tests use `UA_LIVE=1` and restore what they touch.

`ua-builder probe <url> [--expr <js>]` checks what a served page renders: headless Chrome waits
for a connected `Luna` client with its session ready (`--wait <js>`), for the DOM to go quiet
(`--settle <ms>`, default 250), then prints the expression as JSON. `--mock` runs the page on
`?engine=mock` with no LUNA (a demo session, or `--mock fixture.js` setting
`globalThis.LunaMockSetup = (engine) => { ... }`). `--screenshot page.png`, `--width`/`--height
<px>` and `--full-page` are in `ua-builder probe --help`.

## 15. Inside LUNA vs a browser

LUNA adds `?port=` (`Luna.isEmbeddedInLuna()`); a browser reaches LUNA on localhost, or runs on
`?engine=mock`. LUNA before 3.1.2 loaded Add Ons from `file://` on Windows: use the script-tag
bundle there. No WebSocket auth. Files differ most ([FILES.md](FILES.md)); so does drawing at playback rate ([DRAWING.md](DRAWING.md)).

## 16. Units, in one line

Ticks (96e9 per beat) on the timeline, nanoseconds in source files, seconds for lyrics, 0..1 track and bus meters (a plugin's meters are its own numbers), packed ARGB colors. The SDK converts nothing.
