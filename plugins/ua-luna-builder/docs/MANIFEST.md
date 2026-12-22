# Add On `manifest.json`

Every Add On folder holds a `manifest.json` at its root. It declares the Add Ons in that
folder, their identity, their page and how they open. `ua-builder new` writes one;
`ua-builder install` and `pack` validate it.

This page describes what LUNA does with the manifest. `ua-builder` is stricter: it refuses
to install or pack a manifest that LUNA would partly drop or silently correct (a missing
required field, an unknown `target`, a `targets` that is not a non-empty list of `"window"`, `"browser"`, `"editor"`, `"app"` and `"remote"`, a `floating`, `show_with_session`, `fixed_size`, `keep_aspect_ratio`, `run_hidden` or `unload_on_close` that is not a boolean, a
`min_width`, `min_height`, `max_width` or `max_height` that is not a whole number above 0 or a min above its max, a
`manufacturer` that is not a string, a `description` that is not a string or array of strings, a
`categories` name that is not on the list, an `html` file that does not exist, a `presets` folder LUNA would ignore or a preset file in it that LUNA cannot read), so you see the problem before LUNA does.
It also warns about an Add On with no `categories` and suggests some from its name and description.

## Where it lives

| Platform | Add Ons folder |
|---|---|
| macOS | `/Library/Application Support/Universal Audio/LUNA/Add Ons` |
| Windows | `%ProgramData%\Universal Audio\LUNA\Add Ons` |

The folder is shared by every account on the computer, so any user can install, replace and
remove Add Ons in it. LUNA's Windows installer sets it up; otherwise the first install sets it
up, from LUNA or `ua-builder install`, asking once for administrator approval (macOS: an
administrator password). Add Ons installed by an older release in
`%LOCALAPPDATA%\Universal Audio\LUNA\Add Ons` are not moved; reinstall them.

Each entry in that folder is the Add On folder or a symlink to one (`ua-builder install`
makes the symlink on macOS and copies on Windows). Only a file named exactly `manifest.json`
is read; other `.json` files are not. LUNA rescans the folder, so Add Ons appear and
disappear without a restart. `UA_ADDONS_FOLDER` points `ua-builder` at another folder.

## Two shapes

Either the top-level object is one Add On, or it has an `add_ons` array of them:

```json
{
    "package_name": "My Add On",
    "id": "com.example.my_add_on",
    "title": "My Add On",
    "version": "0.1.0",
    "manufacturer": "Example Audio",
    "description": ["Does one thing well. ", "Opens in its own window."],
    "categories": ["Utility"],
    "min_luna_version": "3.1.2",
    "html": "index.html",
    "target": "window",
    "floating": true,
    "show_with_session": false,
    "width": 900,
    "height": 600
}
```

```json
{
    "package_name": "My Add Ons",
    "manufacturer": "Example Audio",
    "categories": ["MIDI"],
    "add_ons": [
        { "id": "com.example.a", "title": "A", "html": "a/index.html", "local_content_offset": "..", "width": 800, "height": 500 },
        { "id": "com.example.b", "title": "B", "html": "b/index.html", "local_content_offset": "..", "target": "browser" }
    ]
}
```

The presence of `add_ons` picks the shape. If it is there and is an array, its elements are
the Add Ons and the top level is not one. If it is missing, the top-level object is the Add
On. An `add_ons` that is present but not an array yields no Add Ons at all. In this shape the
only top-level fields LUNA applies to the entries are `manufacturer`, `description` and
`categories`, as their defaults.

One bad entry in an array is dropped without affecting the others.

## Fields

### Required on every Add On

An entry missing any of these is dropped. One that can open as a `"window"` (the default
`target`, or `"window"` in `targets`) also needs a size; see `width`, `height` below.

| Field | Type | Notes |
|---|---|---|
| `id` | string | Unique across everything installed. Reverse-DNS by convention. Compared without case: `com.Example.Foo` and `com.example.foo` are the same Add On, and LUNA reports the id in lowercase (in `/gui/add_ons/<id>` too), so write it in lowercase. On macOS it also names the page's storage (see [How LUNA loads the page](#how-luna-loads-the-page)), so keep it the same from one version to the next. |
| `title` | string | Display name: the menu item, and the panel header for `"browser"` and `"editor"`. Also unique; duplicates collapse into one. Newer LUNA releases also accept it as `name`, which wins when both are present, but releases that predate `name` read only `title` and drop an entry without it, so write `title`. `ua-builder` warns when an entry has both and they differ. LUNA reports it as the `name` property under `/gui/add_ons/<id>` (`name` on `luna.gui.addOns` items in the SDK). |
| `html` or `url` | string | Exactly one; an entry with neither or both is dropped. `html` is a page shipped with the Add On, relative to the manifest folder (preferred, so the Add On stays relocatable) or absolute. `url` is a hosted page used as-is; you are responsible for it being well formed. It must be `https`, unless it is on this computer (a dev server such as `http://localhost:5173/`): LUNA drops an `http` one, and does not load an `https` one until the user allows its server (see [Network](#network)). Either may carry its own query string (`index.html?page=a`). LUNA refuses to install a `.lunaaddon` file whose `html` page is missing, absolute, or outside the Add On folder. |

### Optional

| Field | Type | Default | Notes |
|---|---|---|---|
| `target` | string | `"window"` | Where the Add On opens. With `targets`, the default among them. See below. |
| `targets` | string[] | none | Every host the user can move the Add On between: any of `"window"`, `"browser"` and `"editor"` (`["browser", "window"]`). `["app"]` makes an app Add On, `["page"]` a page Add On. `"remote"` beside them lets it open on a phone or tablet too (see "On another device"). See below. |
| `width`, `height` | int | none | Initial window size in pixels (the size of the page, not counting the title bar); with `fixed_size`, the window's only size. **Required when it can open as a `"window"`** (its `target`, or one of its `targets`): one without them is dropped. Optional for `"browser"`, `"editor"`, `"app"` and `"page"`, which LUNA sizes itself and which ignore them; `ua-builder new` leaves them out. |
| `floating` | boolean | `true` | `"window"` only: whether the window floats with LUNA's plugin windows or is an ordinary window. See below. |
| `show_with_session` | boolean | `false` | `"window"` only: show the window, and enable its menu item, only while a session is open. See below. |
| `fixed_size` | boolean | `false` | `"window"` only: the window always opens at `width` x `height` and the user cannot resize, maximize or zoom it, or make it full screen. See below. |
| `keep_aspect_ratio` | boolean | `false` | `"window"` only: every resize keeps the page at the ratio of `width` to `height`. See below. |
| `min_width`, `min_height`, `max_width`, `max_height` | int | none | `"window"` only: the smallest and largest page size, in pixels, the user can resize the window to, and that a size the page asks for is clamped to. See below. |
| `run_hidden` | boolean | `false` | The page keeps running at full speed while it is hidden: timers are not slowed and the page is not suspended. For Add Ons that keep time, such as a sequencer. See below. |
| `unload_on_close` | boolean | `true`, or `false` with `run_hidden` (`false` on LUNA 3.1.2 and earlier) | `"window"`, `"browser"` and `"editor"`: closing the Add On unloads its page, freeing its memory, and opening it again loads it fresh. `false` keeps a closed page loaded and running hidden. New Add Ons from `ua-builder new` declare `true`. See below. |
| `version` | string | none | The Add On's own semver. LUNA reads it; a non-string value is ignored and never drops the entry. |
| `manufacturer` | string | none | Who makes the Add On: your company or your own name. LUNA shows it in the **MANUFACTURER** column of **Settings > Add Ons**, where it also sorts and is matched by the search field; the column is blank without it. LUNA reports it as the `manufacturer` property under `/gui/add_ons/<id>` (`manufacturer` on `luna.gui.addOns` items in the SDK), `""` when there is none. A non-string value is ignored and never drops the entry. `ua-builder` rejects it. In the `add_ons` shape it can also go at the top level, where it is the default for every entry without one of its own; an entry's own value wins. A top-level value that is not a string is ignored. |
| `description` | string or string[] | none | What the Add On does. An array of strings is concatenated with no separator, so a long description can be split across lines of JSON; the text carries its own line breaks: write `\n` where a new line should start (`["First sentence. ", "Second sentence.\n", "A new line."]`). LUNA reports the concatenated text as the `description` property under `/gui/add_ons/<id>` (`description` on `luna.gui.addOns` items in the SDK), `""` when there is none. It is not yet shown in LUNA's UI. Any other value, including an array holding something that is not a string, is ignored and never drops the entry. `ua-builder` rejects it. In the `add_ons` shape it can also go at the top level, describing the Add Ons together, where it is the default for every entry without one of its own; an entry's own value wins. A top-level value LUNA cannot read is ignored. |
| `categories` | string[] | none | Where the Add On belongs in the showcase: one or more of the names in [Categories](#categories), written exactly as listed (`["MIDI", "Workflow"]`). LUNA reports them as the `categories` property under `/gui/add_ons/<id>` (`categories` on `luna.gui.addOns` items in the SDK), `[]` when there are none. LUNA does not check the names; anything other than an array of strings is ignored and never drops the entry. `ua-builder` rejects a name not on the list, a repeated one and an empty array, and warns when an Add On has none, suggesting some from its name and description. In the `add_ons` shape it can also go at the top level, where it is the default for every entry without its own; an entry's own value wins. |
| `network` | string[] | none | The servers the page may reach, once the user allows them: `"api.example.com"`, `"*.example.com"` (subdomains only) or `"api.example.com:8443"`, over `https` and `wss`. **Without it the page reaches no server but LUNA on this computer.** See [Network](#network). LUNA drops an entry it cannot read and keeps the rest; `ua-builder` rejects it. In the `add_ons` shape it can also go at the top level, where it is the default for every entry without its own; an entry's own value (even `[]`) wins. |
| `icon` | string | none | Image path, resolved like `html`: the Add On's icon for its listing. Works for `url` entries too. `ua-builder pack` makes one when there is none: a 512 x 512 PNG picturing what the Add On does, written as `icon.png` (`icon-<id>.png` in the `add_ons` shape) and added here. It warns about an icon that is not a square PNG of at least 256 px. See below. |
| `screenshot` | string | none | Image path, resolved like `html`: a picture of the Add On for its listing. Every Add On should have one: `ua-builder pack` makes a missing one with `ua-builder probe --mock --screenshot` and, when there is no `screenshot`, writes it as `screenshot.png` (`screenshot-<id>.png` in the `add_ons` shape) and adds it here. Replace the file with your own picture any time, or delete it to make a fresh one. When it cannot make one (it needs Chrome, and the page to load on the mock engine) it warns and packs without. A path outside the Add On folder is refused. |
| `presets` | boolean or string | none | Whether the Add On keeps presets (`luna.presets.addOn(id)`): LUNA lists only Add Ons that declare them. `true` for the user's own presets only, or a folder inside the Add On, relative to `manifest.json`, holding its factory presets: one `.json` file each, `{ "name": "Warm", "data": ... }`, in subfolders if you like, which LUNA lists read-only beside the user's own. Per Add On only, not at the top level of the `add_ons` shape. See [Presets](#presets). |
| `local_content_offset` | string | none | `html` only. Relative path from the manifest folder to the folder your page loads resources from. See below. |

`target` values:

LUNA lists every Add On in its **Add Ons** menu, in one submenu per target: **Apps** (apps
and pages), **Browsers**, **Editors** and **Windows**. A submenu with nothing in it is left out. **Windows** lists the
`show_with_session` Add Ons first, then a separator, then the rest.

- **`"window"`**: its own window. Choosing the menu item opens the window, brings it to the
  front if it is behind, and closes it if it is already in front. The item is check-marked
  while the window is open. See `floating` for how it layers.
- **`"browser"`**: a panel in LUNA's secondary browser, the right-hand side panel that also
  shows Media, Markers and Lyrics, with the Add On's `title` as its header. Its menu item is
  enabled only on the Timeline and Mixer pages, where that panel lives, and disabled
  everywhere else, including while no session is open. Choosing the menu item shows the Add On,
  replacing whatever the panel showed (another browser Add On included); choosing it while it
  is showing closes the panel. The item is check-marked while it is showing. The panel's width
  is LUNA's and the user's to set; `width` and `height` are not needed and not used. Only one browser Add On
  shows at a time. When the panel moves on to something else, your page stays loaded (it keeps
  running, hidden), unless it sets `unload_on_close`; it reloads only when another browser Add On takes the panel. Which browser
  Add On is showing is saved with the session: reopening the session shows it again (if it is
  still installed), and a session that was not showing one opens without it.
- **`"editor"`**: the editor panel docked at the bottom of the Timeline, in place of LUNA's
  Clip Editor, with the Add On's `title` in the panel's header. Its menu item is enabled only
  on the Timeline page, where that panel lives, and disabled everywhere else. Choosing the menu
  item opens the panel on the Add On, replacing the Clip Editor or another editor Add On;
  choosing it while it is showing closes the panel, and the panel shows the Clip Editor the
  next time it opens. The item is check-marked while it is showing. The panel keeps the Clip
  Editor's position and size: it spans the Timeline's width, and its height is the one the
  user set for the Clip Editor, resized from its top edge and shared with it. `width` and
  `height` are not needed and not used; lay the page out for a wide, short panel whose height
  the user changes. Only one editor Add On shows at a time.
  - Closing the panel any other way (its close button, or the Timeline's editor toggle)
    keeps the Add On in it: the panel reopens on it.
  - Opening a clip for editing (double-clicking a MIDI clip, for instance) switches the panel
    back to the Clip Editor.
  - The panel does not follow the Timeline's selection: selecting clips, tracks or a range
    never changes, reloads or hides your Add On. If it should react to the selection, read
    the selection through the SDK.
  - Your page loads the first time the panel shows it. It stays loaded (it keeps running,
    hidden) while the panel is closed or shows the Clip Editor, and reloads only when another
    editor Add On takes the panel. With `unload_on_close` it is unloaded instead.
  - Which editor Add On the panel holds is saved with the session: reopening the session
    shows it again (if it is still installed, and open if the panel was open), and a new
    session opens on the Clip Editor.
- **`"app"`**: fills LUNA's main window, for an Add On that **stands on its own**: it manages
  the sessions it needs itself and does not rely on the Timeline, Mixer or the rest of LUNA's
  window. LUNA's dashboard lists apps, and only apps, in its apps section. It is
  check-marked while it is the current page. A session keeps its app Add On: closed while
  showing it, the session reopens on it (if it is still installed); closed on the Timeline,
  Mixer or Clip Editor after it, the session reopens there with the Add On a click away, on the
  toolbar and in the view toggle's Timeline, Mixer, Add On cycle. Going to another page of the
  session (LUNA Play, say) forgets it.
- **`"page"`**: fills LUNA's main window the same way, for an Add On that is **one more LUNA
  page** beside the Timeline and Mixer and relies on them (the session open in LUNA, switching
  to the Timeline to edit). LUNA shows, opens and closes it exactly as an app, but does not
  list it with the apps on the dashboard. It always goes with the open session: the
  session remembers it, so reopening the session reopens it (or holds it a click away, as for
  an app); closing the session closes it, and LUNA goes to its start page when no session is
  left (another session replacing it shows that session's own page); while no session is
  open its menu item is disabled and it cannot be opened (`AddOn.show()` and `/gui/show_add_on`
  refuse it with `uasrv.not_permitted`). `show_with_session` does not apply. Which of the two an Add On is, is the developer's call:
  LUNA does not check. LUNA releases before this read `"page"` as `"app"`.

An unrecognized `target` silently becomes `"window"`, so in LUNA a typo shows up as an Add
On in the wrong menu rather than an error. `ua-builder` rejects it.

`targets`:

- Lists every host the Add On can be shown in, for an Add On that works as more than one: a
  panel beside the Timeline that the user can also pop out into a window, say
  (`"targets": ["browser", "window"]`). Only `"window"`, `"browser"` and `"editor"` can be
  listed together. An `"app"` or `"page"` is always on its own: `"targets": ["app"]` makes an
  app Add On, the same as `"target": "app"` (and likewise for `"page"`), and LUNA ignores any
  other host listed with it. When both are named, `target` decides if it names one of them,
  else the first listed. LUNA 3.1.2 and earlier ignore `"app"` and `"page"` in `targets` and
  treat the Add On as a window, which they do not list at all without `width` and `height`; for
  them, write `"target": "app"` (or `"page"`) as well.
- The default host is `target` when `targets` lists it, else the first entry of `targets`.
  The Add On opens there and sits in that host's **Add Ons** submenu until the user moves it.
- The user moves it with the host switch in its header: one glyph per host, the current one
  lit. LUNA closes it where it is, opens it in the new host, and remembers the choice across
  launches. The menu item moves to the new host's submenu.
- Each host keeps its own rules: as a `"window"` it uses `width`, `height`, `floating` and the
  rest; as a `"browser"` or `"editor"` it is sized by LUNA. Write a page that lays itself out
  for every host it lists, and read the host it is in with `Luna.addOnTarget()` (the page
  URL's `target`, before connecting) or [`luna.gui.thisInstance()`](#how-luna-loads-the-page)
  (`target`).
- LUNA drops a name it does not know and a repeat, and an entry whose `targets` holds
  nothing usable falls back to its single `target`. `ua-builder` rejects an unknown name in
  `targets`, and warns about a repeat, a `target` it does not list, other hosts beside an
  `"app"` or `"page"`, and an `"app"` or `"page"` in `targets` that `target` does not name.
- `"remote"` is not a host. Listed with the others, it lets the user also open the Add On in
  a browser on a phone, tablet or other computer on the same network; LUNA lists the Add On by
  its other targets, as a `"window"` when there are none (which then needs `width` and
  `height`). `"target": "remote"` is an error. See "On another device" below.
- LUNA reports the list, default first, as the `targets` property under `/gui/add_ons/<id>`
  (`targets` on `luna.gui.addOns` items in the SDK). An Add On without `targets` reports its
  single `target` as a one-entry list. There is no single `target` property; the host a page
  is in now is its instance's `target`.

`floating`:

- `true` (the default): the window floats like a plugin window. It stays above LUNA's own
  windows while LUNA is the active app and drops behind other apps when LUNA is not. **Hide
  Floating Windows** hides it along with the plugin windows and **Show Floating Windows**
  brings it back; LUNA may also hide and restore floating windows itself as its main window
  changes page. A window hidden that way still counts as open: it comes back when floating
  windows are shown and when LUNA relaunches.
- `false`: an ordinary window. Other LUNA windows can cover it, and it ignores **Show/Hide
  Floating Windows**.
- A value that is not a boolean (such as the string `"false"`) is ignored, so the window
  floats. `ua-builder` rejects it.
- It has no effect on `"app"`, `"page"`, `"browser"` or `"editor"` entries.
- If you change it while LUNA is running and the window has already been opened, the change
  applies after LUNA restarts.
- LUNA reports it as the `floating` property under `/gui/add_ons/<id>`
  (`luna.gui.addOns` in the SDK).

`show_with_session`:

- `true`: the Add On belongs to a session. While no session is open it is still listed in
  LUNA's menus (the **Add Ons** menu in current LUNA builds) but disabled, and its window is
  hidden.
- Each session keeps its own window: whether it is open, its size and position, and whether
  it is full screen are saved in the session, not in LUNA's preferences. Opening a session
  reopens the window if it was open when that session was last used, where it was, and a
  session that never had it open leaves it closed until the user chooses it from the menu.
  A window opened from an Add On (`show()`) while no session is open opens with the next
  session.
- Closing the session (or switching to another) closes the window and unloads its page; the
  page loads fresh when the session opens again. It comes back as the same instance (its
  `add_on_inst`, see [How LUNA loads the page](#how-luna-loads-the-page)), so a page can keep
  its own records in `session.storage` keyed by it. Save what must survive as it changes:
  LUNA removes the page as the session closes.
- A LUNA from before this kept one window state for all sessions, in its preferences; that
  state is not carried into sessions, so each session starts with the window closed.
- `false` (the default): the window and its menu item do not depend on a session.
- An Add On that opens, creates or closes sessions itself must not be `show_with_session`:
  its page unloads as the session it is in closes, before it can open the next one. See
  [An Add On with a session of its own](#an-add-on-with-a-session-of-its-own).
- A value that is not a boolean is ignored, so the default applies. `ua-builder` rejects it.
- It has no effect on `"app"`, `"page"`, `"browser"` or `"editor"` entries (an app and a page
  always go with the session; `ua-builder` warns when a page sets it).
- LUNA reports it as the `show_with_session` property under `/gui/add_ons/<id>`
  (`showWithSession` on `luna.gui.addOns` items in the SDK).

`fixed_size`:

- `true`: the window has no resize controls. Its edges and corners do not resize it, and it has no
  maximize button (Windows) or working zoom and full-screen button (macOS, where the green
  button is greyed out). It keeps its close and minimize buttons.
- It always opens at the manifest's `width` and `height`. LUNA still remembers where the user
  put the window and reopens it there, but not a size the user gave it before the Add On set
  `fixed_size`, and not full screen. Changing `width` and `height` changes the window's size
  the next time LUNA creates it.
- Lay the page out for exactly that size: the user cannot make the window bigger to show
  content that does not fit.
- `false` (the default): the window opens at `width` and `height` the first time, and the user
  can resize it; LUNA reopens it at the size the user left it.
- A value that is not a boolean is ignored, so the window is resizable. `ua-builder` rejects it.
- It has no effect on `"app"`, `"page"`, `"browser"` or `"editor"` entries.
- If you change it while LUNA is running and the window has already been opened, the change
  applies after LUNA restarts (or after the Add On is uninstalled and installed again).
- LUNA reports it as the `fixed_size` property under `/gui/add_ons/<id>`
  (`fixedSize` on `luna.gui.addOns` items in the SDK). A LUNA that predates `fixed_size`
  ignores it and the window is resizable.

`keep_aspect_ratio`:

- `true`: the page keeps the ratio of the manifest's `width` to `height` whenever the window
  is resized. When the user drags a side edge the height follows, when they drag the top or
  bottom edge the width follows, and when they drag a corner the side they moved more decides.
  Use it for a page that scales a fixed layout, such as video, a picture or a drawn instrument.
- The ratio is the page's: the window's title bar, and the strip above a page that the user can
  move to another host, are not part of it.
- A size the page asks for with `resize()` keeps it too: the width or height given sets the
  other; given both, the width decides. A size LUNA saved before you declared it takes the
  ratio the next time the window opens, its width deciding.
- It works with `min_width`, `min_height`, `max_width` and `max_height`: a resize stops where
  either side reaches a limit. If the limits allow no size at the ratio, LUNA keeps the limits
  and lets the ratio go; `ua-builder` warns.
- Full screen and maximize still fill the screen; lay the page out so it can show more than
  its ratio there.
- A value that is not a boolean is ignored, so the window resizes freely. `ua-builder` rejects it.
- A `fixed_size` window ignores it (it cannot be resized). It has no effect on `"app"`,
  `"page"`, `"browser"` or `"editor"` entries; `ua-builder` warns about both.
- LUNA reports it as the `keep_aspect_ratio` property under `/gui/add_ons/<id>`, `true` only
  when LUNA applies it (`keepAspectRatio` on `luna.gui.addOns` items in the SDK). A LUNA that
  predates `keep_aspect_ratio` ignores it and the window resizes freely.

`min_width`, `min_height`, `max_width`, `max_height`:

- The page sizes, in pixels, the user's resize stops at. Declare only the ones you need; an
  undeclared one does not limit the window. Use a minimum to keep the controls you need on
  screen.
- They also clamp the manifest `width` and `height`, a size LUNA saved before you declared
  them, and a size your page asks for with `resize()` (see [How LUNA loads the
  page](#how-luna-loads-the-page)).
- A value that is not a whole number above 0 is ignored, and so are both of a min above its
  max. `ua-builder` rejects them.
- A `fixed_size` window ignores them. They have no effect on `"app"`, `"page"`, `"browser"` or `"editor"`
  entries; `ua-builder` warns.
- LUNA reports them as the `min_width`, `min_height`, `max_width` and `max_height` properties
  under `/gui/add_ons/<id>`, `null` when not declared (`minWidth` and so on on
  `luna.gui.addOns` items in the SDK). A LUNA that predates them ignores them.

`run_hidden`:

- A hidden page normally sleeps: when another LUNA page is in front of an `"app"` or `"page"` Add On, a
  window Add On is closed (LUNA keeps its page loaded), or LUNA's window is covered, the web
  view slows the page's timers to about once a second and may suspend it. That suits most Add
  Ons and saves power.
- `true`: the page keeps running at full speed while hidden. Use it only for an Add On that
  must keep time with nobody looking, such as a sequencer that sends MIDI from a timer.
  `requestAnimationFrame` still stops while the page is not shown, so drive timing from
  `setInterval` or `setTimeout`, not from animation frames.
- It applies to every target.
- LUNA reports it as the `run_hidden` property under `/gui/add_ons/<id>` (`runHidden` on
  `luna.gui.addOns` items in the SDK). A LUNA that predates `run_hidden` ignores it, and the
  page sleeps when hidden.

`unload_on_close`:

- By default LUNA unloads an Add On's page when the user closes it, as if the tab were
  closed, which releases everything the page held, its memory included. Opening it again
  loads the page fresh, from its first screen. LUNA removes the page's web view as it hides
  it, so do not count on `pagehide`, `beforeunload` or `visibilitychange` running first:
  save what must survive as it changes (`session.storage`, or LUNA itself).
- The default is `false` for an Add On that sets `run_hidden`: it keeps running when closed,
  as a sequencer that keeps time must.
- `false`: closing the Add On keeps its page loaded, so it reopens at once, where the user
  left it. Until then the page keeps running hidden: a microphone it opened stays open, audio
  it plays keeps playing, its timers keep firing (slowed, unless `run_hidden`), and it keeps
  its memory, which adds up across Add Ons. Use it only when reopening must be instant.
- LUNA 3.1.2 and earlier keep a closed page loaded unless the manifest says `true`. Declare
  `"unload_on_close": true` (as `ua-builder new` does) for the same behaviour on every LUNA.
- What counts as closing it:
  - `"window"`: its close button, Close Window, choosing its menu item while the window is in
    front, and, for a `show_with_session` window, the session closing.
  - `"browser"`: the secondary browser closing, or moving on to another browser Add On or to
    something else (Media, Markers, Lyrics).
  - `"editor"`: the editor panel closing, or going back to the Clip Editor or to another
    editor Add On.
- What does not: **Hide Floating Windows** (or LUNA hiding floating windows as its page
  changes), minimizing the window, another LUNA page in front, and LUNA's window being
  covered. The page stays loaded and is only hidden; `document.visibilityState` tells it so.
- It has no effect on `"app"` and `"page"` entries: closing one already unloads its page.
- It works with `run_hidden`: a page that sets both runs at full speed while hidden but open,
  and is unloaded when closed.
- A value that is not a boolean is ignored, so the default applies. `ua-builder` rejects it.
- LUNA reports what it will do on close as the `unload_on_close` property under
  `/gui/add_ons/<id>` (`unloadOnClose` on `luna.gui.addOns` items in the SDK), default
  included. A LUNA that predates `unload_on_close` ignores it, and the page stays loaded when
  closed.

`icon`:

- LUNA does not check that the file exists or read it when the manifest loads; a bad path is
  not an error, and an empty string is the same as leaving it out.
- LUNA reports the resolved absolute path as the `icon` property under `/gui/add_ons/<id>`
  (next to `id`, `name`, `targets`, `floating`, `show_with_session`, `fixed_size`, `keep_aspect_ratio`, `run_hidden`, `unload_on_close`, `manufacturer`, `description`, `categories`, `network` and `network_allowed`), or an empty string when there is none. It is not yet
  drawn in LUNA's menus.
- Listings use a square PNG, 512 x 512 at best and at least 256 px, with square corners
  (listings round them).
- `ua-builder pack` makes sure there is one:
  - With no `icon`, it draws one from the Add On's name, description and categories (faders,
    knobs, a waveform, piano keys and so on, on a dark tile), writes it as `icon.png`
    (`icon-<id>.png` in the `add_ons` shape) and adds `"icon"` here. An `icon.png` already in
    the folder is named as it is, not replaced.
  - An `icon` naming a `.png` that does not exist is drawn at that path.
  - An `icon` naming a file that is not a square PNG of at least 256 px is kept and packed,
    with a warning.
  - A path outside the Add On folder is refused.
  - Replace a made icon with your own square PNG any time; it is kept on the next pack.

`local_content_offset`:

By default a local page can only load resources from inside the folder holding
`manifest.json`. If your page references files above that folder (shared scripts in a
sibling folder, say), set `local_content_offset` to the relative path from the manifest
folder up to the folder that contains everything the page needs. With `".."`, a page at
`my-add-on/index.html` can load `../../shared/lib.js`.

- The `html` file has to be inside the resulting folder. If it is not, the offset is
  silently ignored and the page is served from its own folder instead.
- It is ignored for `url` entries, and an empty string is the same as leaving it out.
- It applies on macOS and Windows alike (see "How LUNA loads the page" below). LUNA before
  3.1.2 ignored it on Windows.

### Added by the builder SDK

LUNA ignores fields it does not know, so these are safe today and let tooling reason about
compatibility.

| Field | Type | Notes |
|---|---|---|
| `sdk_version` | string | The `@uaudio/luna-builder-sdk` version it was built against. Top-level or per entry. |
| `min_luna_version` | string | Lowest LUNA the Add On supports, e.g. `"3.1.1"`. Top-level or per entry. When the running LUNA is older, the Add On stays installed but LUNA will not open it: the Add Ons menu lists it disabled with the version it needs ("My Add On (Requires LUNA 3.2.0)"), Settings > Add Ons shows it dimmed with the same note, it is not reopened at launch, and installing it says which LUNA it needs instead of opening it. LUNA releases before 3.1.1 do not check it. |
| `requires_plugins` | object[] | The plugins the Add On needs, each with `plugin_id`, `name`, `min_version` and `optional`. Top-level or per entry; an entry's own list (even `[]`) replaces the top-level one. While one that is not `optional` is missing or too old, LUNA will not open the Add On, the same way as for `min_luna_version`, with the plugin it needs as the note ("My Add On (Requires Clingy Ex 0.4.3)"). See [Required plugins](#required-plugins). LUNA releases that predate it ignore it. |

### Tooling only

Read only by whatever installs the Add On: `ua-builder install`, or LUNA when it opens a
`.lunaaddon` file. It has no effect once the Add On is loaded.

`ua-builder pack` zips the Add On folder, leaving out what the page never loads: dotfiles
(`.env`, `.git`), `node_modules/`, `tests/`, TypeScript and JSX sources, source maps
(`--source-maps` keeps them), `tsconfig.json` and bundler configs, and, when one of those
configs is present, the top-level `src/`. It refuses to pack when an `html` page loads a
local script or stylesheet that is missing or left out, and warns about a module script.

| Field | Notes |
|---|---|
| `package_name` | Name of the Add Ons folder entry: the symlink (or copy) `ua-builder install` creates, or the folder LUNA unzips a `.lunaaddon` file into. Without it the entry is named after the Add On folder (for a `.lunaaddon`, the folder at the top of the zip, else the file's name). Surrounding whitespace is trimmed. Does not affect menu names, which come from `title`. |

`package_name` has to be a bare name, not a path. When LUNA installs a `.lunaaddon` file it
falls back to that default name, with a warning, if the value is not a string, is blank, is
`.` or `..`, or contains a path separator, or if the manifest cannot be read. `ua-builder
install` uses the folder name when `package_name` is missing or blank and refuses a value
that is `.`, `..` or contains a path separator; `--name` overrides it.

Because it is what appears in the Add Ons folder, `package_name` is the knob to use when your
source folder has a working name you would not want shown there (`add-ons` → `Add Ons SDK`).


## Required plugins

An Add On made to go with a plugin can say so, and LUNA tells the user when the plugin is
missing or too old instead of opening a page that cannot work:

```json
{
    "id": "com.eventfield.clingy_ex_panel",
    "title": "Clingy Ex Panel",
    "requires_plugins": [
        {
            "name": "Clingy Ex",
            "plugin_id": ["com.evfd.au.aufx_clex", "com.evfd.vst3.clex"],
            "min_version": "0.4.3"
        },
        { "name": "Emotional Baggage", "plugin_id": "com.evfd.vst3.ebag", "optional": true }
    ]
}
```

| Key | Type | Notes |
|---|---|---|
| `plugin_id` | string or string[] | The plugin's id as LUNA lists it (`luna.plugins`, `/plugins/<id>`). A plugin has a different id in each format (AU, VST3, UADx), so list every one you support; any of them meets the requirement. Required. |
| `name` | string | What LUNA shows the user. Without it LUNA shows the first id, since a plugin that is not installed has no name to look up. `ua-builder` warns when it is missing. |
| `min_version` | string | The lowest plugin version that works, e.g. `"0.4.3"`, compared part by part as numbers (`0.4.10` is after `0.4.3`). Leave it out for any version. |
| `optional` | boolean | `true` when the Add On still works without it: LUNA opens it and only adds the note. Default `false`. |

When a requirement that is not `optional` is unmet, LUNA:

- lists the Add On disabled in the Add Ons menu, the Add On header's switcher and the Add Ons
  browser, with what it needs: "Clingy Ex Panel (Requires Clingy Ex 0.4.3)";
- shows it dimmed with the same note in Settings > Add Ons;
- does not open it, reopen it at launch or with a session, or show it in the editor panel;
- says which plugin it needs when it is installed, instead of opening it.

It enables the Add On again by itself once the plugin is installed or updated. An unmet
`optional` requirement only adds the note. LUNA does not block anything until it has its
plugin list, a moment after launch.

A page can check the same thing to explain itself, or to turn off a feature an optional
plugin provides. `Luna.AddOn.requiresPlugins` reads the list back from LUNA, and
`luna.plugins.unmetRequirements()` applies LUNA's rule to the plugin catalog:

```js
await Promise.all([luna.plugins.load(), luna.gui.addOns.load()]);
const me = luna.gui.addOns.byId('com.eventfield.clingy_ex_panel');
const missing = luna.plugins.unmetRequirements(me?.requiresPlugins.value ?? []);
if (missing.length) console.warn(`Install ${missing.map((r) => r.name).join(', ')}`);
```

## Categories

Pick the one or two that describe what the Add On is mostly for; `Utility` is for what fits
nowhere else. `Luna.ADD_ON_CATEGORIES` holds this list in the SDK, and
`Luna.suggestAddOnCategories(text)` guesses from a description.

| Category | For |
|----------|-----|
| `AI Tools` | Add Ons that use an AI model or agent as the core feature: assistants that answer questions about your session, generate or transform material from a prompt, or carry out tasks on your behalf. |
| `Control` | Add Ons that control something (LUNA, plugins, other) from a custom interface: Add On UI, hardware controllers and surfaces, and control surface protocols. |
| `Create` | Add Ons for starting something new: idea generators, chord and melody helpers, beat and pattern makers, lyric and arrangement prompts, and other sketching tools. |
| `MIDI` | Add Ons that generate, process, route or edit MIDI data: arpeggiators, quantizers, humanizers and MIDI mapping tools. |
| `Recording` | Add Ons that support capturing audio and MIDI: take management, punch and comp helpers, input and monitoring setup, and count-in or click tools. |
| `Editing` | Add Ons that change existing material on the timeline: clip slicing, rearranging, fades, time and pitch adjustments, and batch edits across clips and tracks. |
| `Mixing & Mastering` | Add Ons that shape the sound of a mix or master: level and pan balancing, EQ and dynamics helpers, reference and loudness tools, and metering built for mix decisions. |
| `Workflow` | Add Ons that save steps: automation of repeated tasks, session setup and templates, track naming and organizing, shortcuts and macros, and other session tools. |
| `Session Management` | Add Ons that show what is in a session and help keep it in order: session stats, track and plugin summaries, version and project notes, and audits of what a session contains. |
| `Import & Export` | Add Ons that move material in and out of LUNA: file and stem export, format conversion, sample library and web source import, and exchange with other apps. |
| `Education` | Add Ons for learning and teaching music and LUNA: lessons and tutorials, ear training, theory and practice tools, and visual guides that show what is playing. |
| `Utility` | Small single-purpose Add Ons and everything that does not fit above: custom displays and panels, and other general helpers. |

## How LUNA loads the page

- LUNA appends `port=<engine port>` to the page URL for `html` and `url` alike;
  `Luna.connect()` reads it. If the manifest's `html` or `url` already has a query string,
  `port` joins it (`index.html?page=a&port=...`).
- LUNA also appends `target=<host>`, the host it loaded the page in (`window`, `browser`,
  `editor`, `app` or `page`, or `remote` on another device); `Luna.addOnTarget()` reads it
  without connecting. Moving the Add On to
  another host reloads the page, so it never goes stale.
- LUNA also appends `add_on_inst=<id>`, which names this page among the Add On's open pages:
  `/gui/add_ons/<add on id>/instances/<add_on_inst>` reports its `target` and its `width` and
  `height` in points. `luna.gui.thisInstance()` finds it. A `"window"` page can resize its own
  window with `resize(width, height)`, clamped to `min_*`/`max_*`, kept at its ratio for
  `keep_aspect_ratio`, and saved like a user resize;
  another target's size is LUNA's and the user's, and `resize()` is refused. A window's
  instance lasts as long as the window, and a `show_with_session` window keeps it in its
  session; any other page gets a new one each time LUNA shows the Add On.
  `addOn.instances` lists an Add On's open pages once `luna.gui.addOns.watch()` has run, and
  `addOn.show()` resolves to the page it opened.
- Spaces in an `html` path are percent-encoded, so folder and file names with spaces work. A
  `url` is otherwise used exactly as written; encode it yourself.
- Local pages are served from a custom scheme (`ua-content://`, not `file://`) on macOS and
  Windows alike, so `fetch()` of local resources and module scripts work, but only inside the
  manifest folder or the `local_content_offset` folder; a reference outside it fails to load.
  Keep resource references relative to the `html` file so they resolve either way.
- Each local page is its own origin, belonging to this install of the Add On (see
  "What an install keeps" below): its `localStorage`, IndexedDB, cookies and cache are its
  own, and no other Add On can read or change them, even one that declares the same `id`.
  They last across launches and edits to the installed files; a reinstall or an update
  starts with empty storage; keep what must survive in `luna.storage` (see "Keeping data
  across updates"). Web storage is still not a place for secrets such as API keys;
  use `luna.secrets` (see "Secrets" below).
- LUNA before 3.1.2 loaded the page from `file://` on Windows, where module scripts are
  blocked and Add Ons do not get separate origins. An Add On that has to run there uses the
  script-tag bundle (`vendor/luna.global.js`) and bundles its own code to a classic script,
  which works on every version. The `add-on-typescript` template
  (`ua-builder new --template add-on-typescript`) builds TypeScript, and React or any other
  bundled library, into one (`dist/main.js`).
- A `url` page is loaded from your server, so normal web rules apply (CORS, mixed content).

The native bridge is minimal: native file drops, which deliver absolute **paths** rather
than `File`s, and secrets. Use them through `Luna.onPathDrop()` and `luna.secrets`, not
directly; without the bridge, file drops reach the page as ordinary HTML `drop` events with
`File`s (see [FILES.md](FILES.md) for which to use) and secrets stay in page memory.
Everything else goes over the engine connection, including LUNA UI actions through `luna.gui`.

## An Add On with a session of its own

An Add On can keep one session of its own, a practice or demo session, and find it again
each time it runs, by giving it a fixed package uid:

```js
const OWN = '7d3c0f9e2b8a4c61a5e4f0b9c2d1e3a7';   // a UUID you make once, kept in your code

async function ownSession() {
  const row = (await luna.workspace.query()).find((r) => r.uid === OWN);
  if (row?.online) return luna.sessions.open(OWN);
  return luna.sessions.create({ name: 'My Add On', sessionPackageUid: OWN });
}
```

- Look the uid up in the rows' `uid`: `workspace.query({ sessionPackageUid })` does not filter
  the sessions list, it lists every package.
- `online: false` means LUNA remembers the package but its file is gone (the user deleted or
  moved it); creating it again under the same uid starts it afresh.
- `sessionType: 'standalone'` with a `standaloneId` (your Add On's `id` is a good one) keeps
  it in a standalone sessions folder of its own instead of with the user's sessions.
- LUNA has one session open at a time: opening yours closes the user's. Ask first, save
  theirs if they want (`session.save()`), and remember its package uid
  (`session.sessionPackageUid.value`) to reopen it when they are done.
- The Add On that switches sessions must not be `show_with_session`, or its page unloads as
  the user's session closes. Use a `"window"` without it, or an `"app"`; a `"page"` always closes with the session.

## Network

An Add On page can reach LUNA on this computer (`Luna.connect()`, `http`/`ws` to `localhost`
and `127.0.0.1` on any port), its own files, and `data:`/`blob:` URLs. To reach anything else,
list the server in `network` and the user must allow it:

```json
{ "id": "com.example.lyrics", "title": "Lyrics", "html": "index.html", "network": ["api.example.com"] }
```

- LUNA asks when the Add On is installed (the install prompt names the servers) or, for one
  installed another way (`ua-builder install`, a folder copied in), when it first opens. Until
  the user allows them, requests to them fail. DON'T ALLOW holds until LUNA restarts. The user
  can allow or remove each server in **Settings > Add Ons > SERVERS**; either reloads your page.
- What the user allowed belongs to this install of the Add On (see "What an install keeps"):
  an Add On that declares the same `id` gets none of it, and an update asks again.
- It covers every way a page reaches out: `fetch`, XHR, `WebSocket`, `EventSource`, images,
  media, fonts, style sheets, frames, workers and scripts (a CDN must be listed too). Only
  `https` and `wss`, never plain `http` or `ws` off this computer. A blocked request fails and
  fires a `securitypolicyviolation` event in the page.
- The page's own frame cannot be navigated to an unlisted site either. To open a web page for
  the user, use `luna.gui.openUrl(url)`, which opens their browser.
- Read what LUNA allowed from `luna.gui.addOns`: `network` (what you asked for) and
  `networkAllowed`. Tell the user when a feature needs a server they have not allowed.
- An Add On whose `url` is a hosted page asks for that page's server the same way, and LUNA
  does not load the page until it is allowed. LUNA cannot confine what a hosted page loads.
- The prompt tells the user the server could receive anything the Add On sees in LUNA. Ask
  only for what you use.

## On another device

An Add On that lists `"remote"` in `targets` can also run in a browser on a phone, tablet or
other computer on the same network as LUNA, connected live to the same session:

```json
{ "id": "com.example.faders", "title": "Faders", "html": "index.html",
  "targets": ["window", "remote"], "width": 480, "height": 320 }
```

Open on Device is not in released LUNA builds yet.

- The user chooses **Add Ons > Open on Device...** (or the phone glyph on the Add On's row in
  the ADD ONS browser) and scans the QR code LUNA shows, or opens its link. LUNA asks them to
  type the 4-digit code the device shows into its **Pair Device** prompt. A paired device stays
  paired until the user removes it in **Settings > Add Ons > DEVICES**, and can open any remote
  Add On from then on.
- LUNA serves the page's files read-only from the Add On's folder, the same files it shows in
  its own window, and relays the page's engine connection. The page URL carries `host`,
  `port` and `target=remote`; `Luna.connect()` reads them, so the same code connects on both.
  Check `Luna.addOnTarget() === 'remote'` to lay the page out for touch.
- Only Add Ons with local files (`html`) can be opened on a device, not a hosted `url`.
- A paired device has the same engine access as the page inside LUNA: it can read and change
  the session, and `luna.gui` commands act on LUNA on the computer.
- These need LUNA's window and are refused at once with `Luna.Unsupported` on a device:
  `luna.secrets` (its `storage` is `'none'`), `luna.gui.chooseFiles`, `chooseFolders`,
  `chooseSavePath`, `addBlessedFolder` and `serveMediaFile`. There is no native bridge, so
  `Luna.canDropPaths()` is false and file drops arrive as HTML `drop` events with `File`s.
  `listFiles` still lists the blessed folders, and `importPath` works on paths on the
  computer.
- `luna.gui.openUrl` opens the link on the computer; on the device, use an ordinary link.
- The page is served over plain HTTP, so browser features that need a secure context
  (`crypto.subtle`, clipboard writes, the camera and microphone, service workers) are not
  available on the device.
- `network` applies as inside LUNA: only servers the user allowed, over `https` and `wss`.
- Web storage on the device is the device browser's own, apart from the page's storage in
  LUNA. Keep what both should see in `session.storage` or `luna.storage`.

## Keeping data across updates

An update of an Add On starts with empty web storage (see "What an install keeps"), so
anything a user would mind losing, such as presets, settings or MIDI mappings, goes somewhere
that outlives the install:

| Where | Survives an update | Who can read it | Use it for |
|---|---|---|---|
| `luna.presets.addOn(id)` | Yes, and a removal | Any Add On, and LUNA | Presets the user saves, names and organises in folders, beside factory presets you ship (see "Presets") |
| `luna.storage.context(name)` | Yes, and a removal (fact 267) | Any Add On, and LUNA | Settings, mappings: small JSON values kept on this computer |
| `session.storage.context(name)` | Yes: it is in the session | Any Add On with the session open | Data that belongs with one session |
| `localStorage`, IndexedDB | Do not count on it | On macOS, only this install of the Add On | Data other Add Ons must not read, and caches |
| `luna.secrets` | No | Only this install of the Add On | API keys, tokens, passwords (see "Secrets") |

```js
const store = luna.storage.context('com.example.my-add-on');
const presets = (await store.get('presets')) ?? [];
await store.set('presets', [...presets, { name: 'Warm', gain: 3 }]);
await store.remove('presets');
```

- Prefer `luna.storage` for what the user would mind losing. It is global storage, kept in
  LUNA's preferences on this computer, under `/preferences/<name>`.
- It is shared and unprotected. A context is only a name: any Add On can read and write any
  context, LUNA's own included. Name yours after your Add On's `id` (or the `id` plus a suffix
  per kind of data, `com.example.my-add-on.presets`), and keep anything other Add Ons must not
  read in web storage, accepting that an update loses it, or in `luna.secrets`.
- It is flat: a context holds keys, each one JSON value that `set` replaces whole.
  `session.storage` is not flat: it has records and fields. Keep values small: LUNA writes a
  value to disk as soon as it is set (fact 232).
- `get` answers `undefined` for a key never set. `remove(key)` stores `null`, since LUNA
  cannot delete a key (fact 267). `luna.storage` has no way to list a context's keys, so keep
  track of your own (a fixed set, or one key that holds a list).
- Nothing removes a context when the Add On is removed. Clear your keys yourself if the user
  asks for their data to go.
- `luna.preferences.context(name)` is the older name for the same values and still works.

## Presets

An Add On with settings worth saving can keep them as presets: LUNA stores each one as a file,
in folders the user can organise, beside read-only factory presets that ship with the Add On.
LUNA never reads a preset's data: it is whatever JSON your page saves, up to 1 MB, and your
page applies it. Presets need a LUNA with Add On presets; `examples/add-on-presets.html` is a
whole page.

Declare them in your manifest entry: LUNA lists only Add Ons whose entry has `"presets"`.
Give `true` for the user's own presets only, or the folder of the factory presets you ship
(below):

```json
{ "id": "com.example.synth", "name": "Synth", "html": "index.html", "presets": true, ... }
```

```js
const presets = luna.presets.addOn('com.example.synth'); // your manifest id
await presets.watch().ready;                             // presets.list follows every change

const saved = await presets.save('Warm', { cutoff: 1800, wave: 'triangle' }, { folder: 'Pads', addOnVersion: '1.2.0' });
const { data, addOnVersion } = await presets.loadPreset(saved.uid);
await presets.update(saved.uid, { cutoff: 2000, wave: 'triangle' });

for (const p of presets.list.items) console.log(p.folder.value, p.name.value, p.factory.value);
```

- **Factory presets** come from the folder your manifest entry names in `"presets"`, instead
  of `true`. A folder LUNA can't use (not inside the Add On) leaves it with user presets only,
  and `ua-builder` reports it. Each
  `.json` file in it, subfolders included, is one preset: `{ "name": "Warm", "data": {...} }`
  (without `name`, the file name is used). They are listed with `factory` true and cannot be
  changed, moved or deleted. An update of the Add On replaces them; their uids stay the same
  as long as the file keeps its name and folder.
  ```json
  { "id": "com.example.synth", "name": "Synth", "html": "index.html", "presets": "presets", ... }
  ```
  ```
  presets/Init.json
  presets/Bass/Sub.json
  ```
- **User presets** are files in `Documents/Universal Audio/Presets/Add Ons/<id>/`
  (`presets.userRoot`), so they outlive an update and a removal of the Add On, and the user
  can back them up. `save`, `update`, `rename`, `move` and `delete` change them;
  `newFolder`, `renameFolder` and `deleteFolder` organise them. A folder is written `A/B`,
  `''` is the top. Saving a name already in the folder gives `Warm 1`.
- **Names** of presets and folders are 1-128 bytes, do not start with `.` nor end with `.` or
  a space, and hold no `/ \ :` or control characters; the SDK refuses others with
  `out_of_range` before asking LUNA.
- **Versions.** Pass your Add On's version as `addOnVersion` when saving; `loadPreset` gives it
  back, so a newer page can convert data an older one saved. Expect data with keys missing or
  added.
- **Sharing.** `export()` gives every preset with its data, ready for a file; `import(list,
  { folder })` adds them as new user presets.
- **Whose.** `id` is any manifest id LUNA lists (`presets.listed`): an installed Add On's
  whose entry declares `"presets"` (`presets.installed`), or one with user presets on disk.
  Use your own; without `"presets"` in your entry, `presets.listed` is false and every command
  fails with `uasrv.invalid_object`. Other Add Ons can read and change them, as with
  `luna.storage`.
- Keep a preset's `uid`, not its object from `presets.list`: LUNA sends a rename or a move as
  the preset going and coming back, so the list then holds a new object for it and the old one
  is disposed (fact 296). The uid stays.
- LUNA has no preset UI for Add Ons: the list, Save and the folders are your page's.

## Secrets

Keep API keys, tokens and passwords in `luna.secrets`, never in `localStorage`, IndexedDB,
cookies, the manifest or the Add On's files. Anything in the Add On folder ships with it when
you share the `.lunaaddon`, and web storage is readable by any script the page loads.

```js
let key = await luna.secrets.get('openai.api_key'); // null if never stored
if (!key) {
  key = await askTheUser(); // your own settings form
  await luna.secrets.set('openai.api_key', key);
}
await luna.secrets.delete('openai.api_key'); // a "Disconnect" button
```

- Inside LUNA, values go to the OS credential store: the login keychain on macOS, Credential
  Manager on Windows. They belong to this install of the Add On (see "What an install
  keeps" below), so no other Add On can read them, even one that declares the same `id`, and
  LUNA answers only the Add On's own page: not an iframe in it, and not a page it navigated
  to.
- Elsewhere (a browser, `ua-builder serve`, a LUNA that predates secrets) values live in page
  memory and are gone on reload; the first `set` warns on the console. `luna.secrets.storage`
  is `'keychain'` or `'memory'`; tell the user when keys will not be remembered.
- On another device (see "On another device"), `storage` is `'none'` and `get`, `set` and
  `delete` reject with `Luna.Unsupported`. Leave out features that need a stored key there,
  or offer them only inside LUNA.
- Names are 1 to 128 characters from `A-Z a-z 0-9 . _ -`; namespace them by service, for
  example `openai.api_key`. A value is a string of at most 2560 UTF-8 bytes.
- Errors carry a `code`: `invalid_name`, `too_large`, `store_error` (the OS store refused, for
  example the user denied keychain access), `timeout` (no answer).
- Removing the Add On deletes its secrets, and so does installing an update over it: ask for
  them again when `get` answers `null`. Offer a way to delete them too.
- On macOS, LUNA may ask the user once to allow keychain access, for example after an update.

## What an install keeps

An `id` proves nothing on its own: any package can declare any `id`. So LUNA keeps an Add On's
secrets, the servers the user allowed it and, on macOS, its web storage for one **install**:
the folder it was installed into in the Add Ons folder, not the `id` in its manifest.

- They last while that folder stays: across launches, edits to its files, and renaming or
  moving the folder within the Add Ons folder.
- A new folder is a new install that starts with nothing: installing a `.lunaaddon` (an
  update that replaces the installed Add On included), copying a folder in, or swapping
  the folder while LUNA is closed. Changing the manifest's `id` starts over too.
- When the folder goes (removed in LUNA, deleted, or moved out of the Add Ons folder), LUNA
  deletes its secrets and forgets its servers. LUNA's replace prompt tells the user an update
  deletes them.
- While you develop, keep the same folder installed. `ua-builder install` links your project
  folder on macOS, so rebuilding and reinstalling keep everything; on Windows it copies, and
  installing again copies over that folder in place rather than replacing it, which keeps
  it too.
- Never rely on secrets or web storage surviving an update: when they are missing, ask again.
  Keep what the user would mind losing in `luna.storage` instead (see "Keeping data across
  updates"), which LUNA keeps by name, not by install.

## Checklist

1. `manifest.json` at the Add On root, with `id`, `title` and exactly one of `html`/`url`,
   plus `width` and `height` for one that can be a `"window"`.
2. Keep `id` and `title` unique across everything installed, ignoring case, and write `id` in
   lowercase. `ua-builder new` and `install` check both against the Add Ons folder and
   refuse a clash.
3. Relative `html`; set `local_content_offset` only if the page reaches above its folder.
4. `target: "app"` for a full-window Add On that stands on its own (its own sessions, no need
   for the Timeline or Mixer), `"page"` for a full-window Add On that is one more LUNA page and
   relies on the rest of LUNA and always goes with the open session; `"browser"` for a panel beside the Timeline
   or Mixer, which should lay out for a narrow, user-resizable width; `"editor"` for the
   panel under the Timeline, which should lay out for a wide, short, user-resizable height.
   For a `"window"`, set `floating: false` if it should be an ordinary window rather than
   float with the plugin windows, `show_with_session: true` if it only makes sense with
   a session open, `fixed_size: true` if its page is laid out for one size only, and
   `keep_aspect_ratio: true` if it scales to any size of one shape. Leave
   `floating`, `show_with_session`, `fixed_size`, `keep_aspect_ratio`, `width` and `height` out of browser,
   editor, app and page entries. If the page works in more than one of window, browser and editor,
   list them in `targets` (default first) and lay the page out for each.
5. Fill `version`, `manufacturer`, `description`, `categories`, `sdk_version`, `min_luna_version`,
   `requires_plugins` if the Add On goes with a plugin, and `presets` if it keeps presets
   (`true`, or its factory presets folder).
6. Add `icon` with a relative path if the Add On ships one (a square PNG, 512 x 512);
   without one, `ua-builder pack` makes it.
7. Add `package_name` if the folder name is not what the Add Ons folder should show.
8. `ua-builder install` and look in LUNA's **Add Ons** menu, under **Windows**, **Browsers**,
   **Editors** or **Apps** by target (`install` prints which; one with `targets` starts
   under its default).
