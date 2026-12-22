---
name: create-add-on
description: Scaffold a new LUNA Add On with @uaudio/luna-builder-sdk, connect it to the engine, add its first feature, and get its tests passing. Use when asked to create, start, or bootstrap a LUNA Add On or LUNA web page.
---

> **Running the CLI from this plugin.** In a project that already depends on
> `@uaudio/luna-builder-sdk`, run `npx ua-builder <command>`. Installed as a plugin there is
> no npm project yet: resolve the plugin root as two directories above this skill's
> directory and run `node <plugin-root>/sdk/cli.js <command>` instead — the arguments are
> identical. The plugin also carries the script-tag bundle (`sdk/luna.global.js`, copied into
> an Add On folder by `node <plugin-root>/scripts/vendor-sdk.mjs <directory>`), the
> `add-on-basic` template, the examples and the docs this skill names.

# Create a LUNA Add On

## Steps

1. Ask the user where the Add On opens, before scaffolding. Do not pick a target for them,
   even when the request seems to imply one; the target decides the menu, the layout and
   which manifest fields apply. Offer the targets `ua-builder new` accepts today:
   - `window`: its own window.
   - `browser`: a panel in LUNA's secondary browser beside the Timeline or Mixer.
   - `editor`: the editor panel under the Timeline, in place of the Clip Editor, at its
     height; it does not follow the selection.
   - `app`: fills LUNA's window and stands on its own: it manages its own sessions and does
     not need the Timeline or Mixer. LUNA's dashboard lists it with the apps.
   - `page`: fills LUNA's window as one more LUNA page beside the Timeline and Mixer, and
     relies on them (the open session, switching to the Timeline to edit). Not listed as an
     app.

   Help the user choose between `app` and `page` by what the Add On needs from the rest of
   LUNA; the choice is theirs, and LUNA does not check it.

   The set of targets can change. If `ua-builder new` with no arguments prints a different
   `--target` list, or `docs/MANIFEST.md` (`target` values) describes one not listed here,
   offer what they say instead.

   For `window`, also ask whether it shows only while a session is open
   (`--show-with-session`) or regardless of the session (the default). A `page` always
   goes with the open session (the session reopens on it, closing the session closes it, and
   it is disabled with no session open); say so when the user picks it, and point them to
   `app` if the Add On must work without a session. Do not ask about
   floating: a window floats with LUNA's plugin windows by default. Pass `--no-floating`
   only if the user asks for an ordinary window.

   Then ask for its categories, where the showcase lists it. Suggest one or two from the
   request (`Luna.suggestAddOnCategories(text)` guesses from a description; the list and what
   each is for are in `docs/MANIFEST.md`, "Categories") and have the user confirm or pick
   others. If the request is too vague to say yet, scaffold without `--categories` and ask
   again once the feature has taken shape.

   If the user wants it on a phone, tablet or other computer too, it keeps its LUNA target
   and gets `"remote"` added to `targets` after scaffolding (`docs/MANIFEST.md`, "On another
   device"). Do not offer this unasked: Open on Device is not in released LUNA builds yet.

2. Scaffold with the answers as explicit flags. From the folder that should contain the
   Add On:
   ```sh
   npx ua-builder new <name> --name "<Name>" [--manufacturer "<Name>"] [--description "<what it does>"] [--categories "<Category>,<Category>"] --target window|app|page|browser|editor [--no-floating] [--show-with-session] [--width 900 --height 600] [--template add-on-typescript]   # floating, session and size flags: window only
   cd <name> && npm install && npm test
   ```
   Pass `--template add-on-typescript` when the Add On is TypeScript, React or anything else
   that needs a bundler; do not set up your own bundler, `Luna` typings or pack exclusions.
   It builds `src/` into one classic script, `dist/main.js`; run `npm run build` before
   `serve` or `install`, and `npm run pack` (not `ua-builder pack`) to ship. Its README says
   how to add React.
   Pass `--manufacturer` with the author's company or name; LUNA shows it in Settings > Add
   Ons, and without it the field is left out of the manifest. Pass `--description` with a
   sentence or two on what the Add On does; it is likewise left out without the flag. Pass
   `--categories` with the ones the user confirmed, comma-separated; without it `new` prints
   suggestions, and `install` and `pack` warn until `manifest.json` has some.
   See `docs/MANIFEST.md` (`target`, `floating`, `show_with_session`, `manufacturer`,
   `description`, `categories`).
   `new` refuses an `id` or `name` that an installed Add On already uses; pass a different
   `--id` or `--name`, and do not remove the other Add On without asking.
   Tests run against `Luna.MockEngine`; LUNA is not needed. If `ua-builder` is not on the path,
   run `node <builder>/dist/cli.js new ...` after `npm run build` in the builder package.

3. Read `logic.js` and `main.js` in the scaffold (`src/logic.ts` and `src/main.ts` in the
   TypeScript one). The logic file holds engine logic with no DOM and is what the tests
   exercise. The main file connects and renders. Keep that split.

4. Implement the feature in the logic file first, as functions that take SDK objects
   (`Luna.Session`, `Luna.Track`) and return plain data or perform engine actions. Then wire it
   in the main file. Read only the QUICKSTART section you need:
   `<builder>/docs/QUICKSTART.md` sections 3 to 11.

5. Add a test in `tests/` for each logic function, using the pattern already there:
   `engine.addSession(...)`, `Luna.connect({ port_: engine.port() })`, `await luna.session()`,
   act, `await engine.settled()`, assert on `engine.requests`, `engine.value(...)`, or the
   model. For a control edit, assert `engine.touches` is one `:on` then one `:off` per edit.

6. Try it in a browser with LUNA running: `npx ua-builder serve`, open
   `http://localhost:8790/`. Then `npx ua-builder install` and open it from LUNA's Add Ons menu (Windows, Browsers, Editors or Apps, by target).

## Rules

- Everything is a Prop or Collection. Read `.value`, subscribe with `.onChange(fn)`, write
  with `.set(v)`. Never poll.
- `await luna.session()` first; `await track.loadStrip()` before reading gain/pan/mute.
- Touch every control the user edits, so undo and automation work (QUICKSTART section 6,
  "Touch"). Clicks (buttons, toggles, menus): a single `set()` or `toggle()`, which the SDK
  brackets; double-click-to-reset is `control.resetToDefault()`, never a hard-coded default.
  Drags: `Luna.bindRange(input, control)` for a range input, `Luna.bindDrag(element,
  control, { render })` for a div or canvas knob; they touch, write, release and follow LUNA.
  Put them and every `onChange` of rebuilt DOM in a `Luna.Bindings` (`{ bindings }`,
  `bindings.on(prop, fn)`), `clear()` it when rebuilding, and rebuild through
  `bindings.whenIdle(render)`, never mid-drag.
- Call `Luna.bindShortcuts(luna)` once after connecting, so undo, redo, play and record work
  outside LUNA too; inside LUNA, unclaimed keys already go to LUNA (QUICKSTART section 2). A
  key the page wants for itself: handle it and call `preventDefault()`.
- Group related writes in `session.transaction(name, fn)` so they undo as one step. For a
  drag or a regenerated preview use `{ continuous: true }`, where each command replaces the
  last; write each step from the starting state, not as a change from the previous one.
- Keep every unsubscribe function and call it when the session changes.
- For the LUNA look, use the `apply-style` skill when the `ua-ui-kit` plugin is installed;
  otherwise tell the user it is available from `uaudio-labs/luna-ui-kit`. Don't invent LUNA's
  colours or controls.
- Meters and the playhead update many times a second while LUNA plays, and LUNA's web view
  repaints far slower than Chrome (docs/DRAWING.md): move them with `transform`, never
  `height`/`width`/`left`, and keep a playhead off the canvas, in its own element over it.
  Copy the meter from `examples/mixer.html`.
- Use `luna.raw` only when no typed method exists, and then consider adding one
  (see the add-feature skill).
- The SDK does not stream audio. To play notes live on a track use `Luna.SendMidi` (or
  `Luna.QwertyMidi` for the computer keyboard); to hear a MIDI keyboard or controller use
  `Luna.MidiInput`, never Web MIDI (`navigator.requestMIDIAccess()`), which LUNA's macOS web
  view does not have (`examples/midi-input.html` is a whole page). Do not try to stream
  audio through the SDK or `luna.raw`.
- Do not use `<script type="module">` in the page; Windows loads Add Ons from `file://`. In
  the TypeScript template, read `Luna` as the global (typed by the tsconfig); importing the
  SDK in `src/` bundles a second copy.
- Loading a user's file (docs/FILES.md): if the page needs the audio, use
  `<input type="file">` or an HTML `drop` and `session.uploadFile()`. Never take a path from
  `luna.gui.chooseFiles()` and try to read it; those paths are only for `session.importPath()`.
  Always include an HTML drop zone: in LUNA 3.1.0.4589 and earlier a file picker opens
  nothing (docs/FILES.md, "Inside LUNA today").
- Guard every `luna.gui` call with `await luna.gui.available()`; `/gui` is absent off LUNA.
- Preset pickers: use `luna.presets.selection(pluginId)` (search, tag chips, UA Assistant
  recommendations) and `slot.loadPreset(uid)`; copy `examples/presets.html`. Recommendations
  need `luna.assistant.enabled` and the plugin inserted after UA Assistant connected; show
  `recommendationError` rather than failing the page (docs/EVIDENCE.md, facts 120-122).
- Inside LUNA the page reaches no server but LUNA unless `manifest.json` lists it in `network`
  (docs/MANIFEST.md, "Network"): add every web API, CDN or font host the Add On uses, https
  only, and tell the user LUNA will ask them to allow it.
- An Add On with `"remote"` in `targets` also runs in a browser on another device
  (docs/MANIFEST.md, "On another device"). Check `Luna.addOnTarget() === 'remote'` to lay it
  out for touch, and hide what is refused there with `Luna.Unsupported`: `luna.secrets`, the
  file, folder and save dialogs, `addBlessedFolder` and `serveMediaFile`.
- API keys and tokens go in `luna.secrets` (docs/MANIFEST.md, "Secrets"), never in
  `localStorage`, IndexedDB, cookies, the manifest or a file in the Add On. Name them by
  service (`openai.api_key`), and say so in the UI when `luna.secrets.storage` is `'memory'`.
  Settings and anything else the user would mind losing go in
  `luna.storage.context(id)`, which survives updates; do not count on web storage
  (`localStorage`, IndexedDB) surviving one, so keep it for caches and data other Add Ons must not read, with
  keys namespaced by the Add On's `id` (docs/MANIFEST.md, "Keeping data across updates").
- Presets of the Add On's own settings (a user names, saves and recalls them) go in
  `luna.presets.addOn(id)` (docs/MANIFEST.md, "Presets"); copy `examples/add-on-presets.html`.
  Declare them in the manifest entry, or LUNA does not list the id: `"presets": true`, or the
  folder of factory presets you ship as `.json` files (`{ "name", "data" }`). Save `addOnVersion` with each one and apply loaded data tolerantly:
  a key may be missing or extra.
- The scaffold's manifest has `"unload_on_close": true`: closing the Add On frees its page, and
  reopening starts it fresh. Keep what the user expects back (a selection, a view) in
  `session.storage` as it changes. Set it `false` only if reopening must be instant, and keep
  it out of an Add On with `run_hidden` that must keep time while closed (docs/MANIFEST.md,
  "unload_on_close").

## Verify

`npm test` passes. The page renders in `ua-builder serve` against a running LUNA and shows
the session name. Inside LUNA the Add On appears in the menu named by `manifest.json`.
`manifest.json` has `categories` the user confirmed; if `ua-builder` warns it has none,
suggest some from what the Add On now does and ask.

## SDK feedback

If part of this workflow was harder than the SDK should make it — a missing API, an
awkward idiom, boilerplate the SDK could absorb — end your reply with the line
`LUNA BUILDER SDK IMPROVEMENT: <version>`, where `<version>` is the `ua-builder` row of
`ua-builder doctor` (for example `LUNA BUILDER SDK IMPROVEMENT: 0.1.0.1234`), followed by a
prompt that can be used to update the SDK to support the improved workflow: what you were
doing, what was awkward, and the API you wished for.

Then ask the user whether to send the improvement to Universal Audio, and say that sending
it needs a GitHub account. If they agree, run
`ua-builder feedback improvement --title "<one-line summary>" --body-file -` with the prompt on
stdin (add `--luna-version <x.y.z>` when you know it). It opens a prefilled issue in their
browser for them to check and submit. A bug or feature request the user wants to report goes
the same way, as `ua-builder feedback bug` or `ua-builder feedback feature`.
