# Developing luna-builder-sdk

For work on the SDK itself, at `packages/sdk/luna/builder/sdk` in the `sdk-luna` repo. None of this
ships: package.json "files" lists what does, and `README.md` is the consumer-facing page.
Architecture and recorded decisions are in `design/DESIGN.md`, phases and status in
`design/PLAN.md`, and `design/PLATFORM.md` maps every piece of the platform.

## Develop the SDK

```sh
npm install                 # dev dependencies only; the SDK itself has none
npm test                    # unit lane, no LUNA needed
npm run build               # dist/index.{js,cjs}, dist/wire/, dist/luna.global.js, dist/luna-devtools.js, dist/cli.js, plugins/
npm run docs:api            # regenerate docs/api with TypeDoc
UA_LIVE=1 npm run test:live # against LUNA on ws://localhost:4718
npm run test:engine         # against a wasm engine build in headless Chrome (UA_WASM_ENGINE=<dir>)
```

## Published wasm engines (unreleased)

`serve` and `eject-wasm` can use a published wasm engine instead of a local build. Like the rest
of the wasm support, this is hidden: it is not in `usage()` or the shipped docs. Which engine a
command uses is decided in `cli/engine.ts`; the remote and cache are `cli/engine-remote.ts`.

**The remote** is `https://universe-sites.stage.uaudio.com/apps/luna/wasm` (`DEFAULT_ENGINE_REMOTE`),
universe sites stage: a CloudFront distribution in front of the S3 bucket `universe-sites-stage.uaudio`,
where ejected sites are also hosted (`/sites/<site_id>`), on the same origin as the engines they
link to. Prod is `https://universe-sites.uaudio.com/apps/luna/wasm` (bucket `universe-sites.uaudio`).
Use these `uaudio.com` names, not the CloudFront hostnames they alias: a site's origin, and the
web storage the engine saves to, is the hostname it is opened under, and the CloudFront ids change
when the infrastructure is rebuilt. `--engine-remote <url>`
or `UA_WASM_ENGINE_REMOTE` names another; an empty value turns the remote off. Each engine is
in a folder named by its engine version, `major_minor_patch_build` (`1_0_0_10/`: the engine
build's own version and build number, from its Bamboo release name `1.0.0.10`; not LUNA's),
unpacked, with a `files.json` listing its files. `latest.json` in the remote's base names the latest engine of each major (`{ "schema": 1, "latest": { "1": "1_0_0_10" } }`).
Folders are never changed or deleted, so a site ejected against an older engine keeps working.
The layout, file formats and rules are at the top of `cli/engine-remote.ts`, with `EngineFiles`
and `LatestEngines`.

The CLI reads only this remote. The engine plan's deploy publishes each build into it (tools
`deploy/deploy_houston.py`, platform `wasm`, HBH-36845): the build's files a page loads, unpacked
into a version folder named from the plan's release name, with its `files.json`, then
`latest.json`. Stage deploys (every nightly) go to universe sites stage, prod deploys to universe
sites prod. Files are stored gzip-encoded; `files.json` gives the
sizes and hashes of the decoded files, which a download checks.

That deploy is the only thing that writes to the stage and prod remotes. Never publish into them
by hand: a hand-made folder takes a version name a later build will use, and the deploy uploads
over it without checking, while every cache that downloaded the hand-made one keeps it (the cache
remembers which engine a version is). A hand edit of `latest.json` can also undo a deploy that
lands while it is in flight. `publish-engine` (below) is for a local test remote only.

**The SDK's wasm major.** `WASM_ENGINE_MAJOR` in `cli/engine.ts` is the engine major this SDK
works with. The latest engine is the latest of that major, so an older SDK keeps getting engines
it supports after a new major is published. A remote with only newer majors tells the author to
install a newer SDK; `--engine-version` of another major is refused. Bump it in the SDK release
that supports a new engine major.

**Using it:**

```sh
ua-builder eject-wasm --out <folder>                          # the latest engine
ua-builder eject-wasm --engine-version 1_0_0_10 --out <folder> # that engine
ua-builder serve --engine-remote https://universe-sites.stage.uaudio.com/apps/luna/wasm
```

- `--engine-version` takes the version exactly as the remote names its folder, and must be of
  the SDK's major. It can't be combined with `--engine` (a local build).
- The first use downloads the engine into a per-user cache, keyed by the `engine_id` in its
  `files.json`: on macOS that's `~/Library/Caches/ua-builder/engines`, and
  `UA_WASM_ENGINE_CACHE` overrides it. Every file's size and SHA-256 are checked, and the
  build's `build.json` `engine_id` too, before the folder is renamed into place. A failed
  download leaves nothing in the cache.
- A pinned version already resolved needs no network: the cache remembers, per remote, which
  engine each version is (`<cache>/engine-versions.json`). The latest engine is asked for every
  time, since it changes. To force a fresh download, delete `<cache>/<engine_id>`.
- `serve` mounts the cached engine at `/__engine/`, so a page runs the engine an ejected build
  would carry.

**Which engine, without flags.** `cli/engine.ts` applies one order to both commands, the first
that applies:

1. `--engine <dir>` or `--engine-version <version>`
2. `UA_WASM_ENGINE` (a local build; one with no `luna-engine.js` is an error)
3. the engine remote's latest engine of `WASM_ENGINE_MAJOR`, from its `latest.json`. When the
   remote can't be reached at all, the newest cached engine of that major from it, with a
   warning. Anything else (no engine of that major, a remote without a usable `latest.json`,
   nothing cached) is an error, not a fall back to a local build.
4. a local build: an `engine/` folder in the installed SDK, or the sibling
   `hbsystem/wasm_engine/dist/{Release,Debug}`.

`eject-wasm` uses the default remote when none is named. `serve` uses a remote only when one is
named (or for `--engine-version`), so an author who never runs wasm gets no download and needs no
network. Both commands print which step chose the engine, and its version.

An Add On's manifest does not choose its engine. An ejected Add On keeps the engine it was
ejected with; ejecting again takes the latest.

**Where an ejected page finds its engine.** `serve` mounts the engine at the server's root,
`/__engine/`, which is the loader's default. An ejected site may be hosted in any folder (such as
`/sites/<site_id>/`), so `eject-wasm` gives each page `<meta name="luna-engine" content="wasm">`
and `<meta name="luna-engine-url" content="__engine/">`, the engine folder relative to that page
(`../__engine/` one folder down). `Luna.connect()` resolves it against the page's URL;
`?engine_url=` on the URL still wins (`src/client/detect.ts`).

**Icon, screenshot and favicon** (SUB-714). So that the eject can be the one deliverable (its
zip renamed to `.lunaaddon` is what LUNA installs), `eject-wasm` makes a missing icon and
screenshot in the Add On's own folder and names them in its `manifest.json`, as `pack` does
(`ensureIconsAndScreenshots()` in `cli/pack.ts`); a screenshot that can't be made is a warning.
Each page that names no icon gets `<link rel="icon">` to its Add On's manifest `icon`, relative
to the page (`../icon.png` one folder down). Without it the browser asks for `/favicon.ico` at the origin's
root, outside the site. A page with its own icon link keeps it.

**An eject upgrades the Add On's SDK** (SUB-721). The eject replaces every vendored
`luna.global.js` with the ejecting SDK's, so breaking changes since the Add On's own SDK come
along unannounced (Listening Booth, built against 3.1.1, broke on the stricter `insertClip()`).
`eject-wasm` warns when the manifest's `sdk_version` (per entry, or the top-level default; the
oldest counts) is older than its own version, or missing or not a version; the eject still
completes. No warning when it's the same or newer, or when no page loads a vendored SDK, since
then nothing is replaced (`sdkUpgradeWarning()` in `cli/eject-wasm.ts`).

**Plug-ins the engine lacks** (SUB-722). The wasm engine carries a fixed set of plug-ins, so
an Add On that loads another works in LUNA and fails on the web (`mixer.missing_plug-in`) when it
inserts it. `eject-wasm` checks the manifest's `requires_plugins` (an entry's own list, else the
top-level one) against the engine: a required plug-in it lacks stops the eject, naming it and
listing what the engine has; `--allow-missing-plugins` makes that a warning, and an `optional`
one is only ever a warning. A requirement is met by any of its ids; `min_version` is not checked,
since the engine publishes no plug-in versions. The engine's plug-ins are read from its file
paths (`enginePluginIds()` in `cli/engine-build.ts`): each `plugins/<id>.lunacomponent/` folder
is plug-in `<id>`, as the engine embeds it at `/opt/uad/plugins/<id>.lunacomponent` for LUNA's
plug-in scan. A carried engine's paths come from its `build.json` `files` or its `plugins/`
folder, a linked one's from the remote's `files.json`. An engine with no such path says nothing
about its plug-ins, and the eject warns that it did not check. An Add On that declares no
`requires_plugins` is not checked, and its code is not scanned for plug-in ids: authors are
asked to declare them (docs/MANIFEST.md), which also has LUNA name a missing one.

**Which plug-ins the engine loads** (SUB-782). Every plug-in the engine loads costs memory in
each of its threads, so a page chooses them. Told nothing, the engine loads its default set, which
leaves out some of the plug-ins it carries (the UAD Explore FREE set); told a list, it loads exactly
that list. `eject-wasm` gives each page `<meta name="luna-engine-plugins" content="a,b">` from the
`requires_plugins` of the Add Ons opening it, optional ones included, kept to the ones the engine
has (`pagePlugins()`). An Add On that declares nothing gets no meta, so the default set; a
declared `[]` gets an empty meta, so no plug-ins at all. On a page shared by Add Ons of both kinds
the list starts with `@default`, which the engine reads as its default set. `Luna.connect()` reads
the meta (`?engine_plugins=a,b` wins, for a page served without it, such as `serve`'s engine
mount) and the loader passes it to the engine as `UAPlugins` (the `plugins` boot option). A
plug-in not loaded is missing for the page's lifetime, as if the engine lacked it. With none
loaded, deviced still creates sessions and tracks: it adds no plug-in by itself unless the scan
found it. How the engine does it: `docs/wasm/plugin-builds.md`, "Loaded on request", in hbsystem.
`pluginCheck()` and `pagePlugins()` read a manifest the same way, through `declaredPlugins()`.
The eject and `pack --web` print what each page loads (`pagePluginLines()`), and warn when a
declared list leaves a page with none: an Add On declaring only plug-ins the engine lacks (a
third-party one) ejects `content=""`.

`docs/MANIFEST.md` ("Required plugins") does not say any of this yet, because it ships and wasm
does not. When wasm ships, add this there: *On the web, `requires_plugins` is also the exact list
of plug-ins the page's engine loads, optional ones included, and it replaces the engine's default
set. List every plug-in the page inserts, LUNA Channel (`uaudio_luna_channel`) among them if the
page uses the console: an Add On that declares only PolyMAX gets PolyMAX and nothing else.
`"requires_plugins": []` loads no plug-ins. An Add On that leaves it out gets the default set.*

**A session on the web** (SUB-762, a prototype for the team to discuss). The wasm engine boots
with no session (fact 36), so an Add On that needs one waits on the web for a session nobody can
open. An Add On opts in with `"web_session"` (an entry's own, else the top-level one):
`"new"` makes an empty session on the first visit and reopens it on every later one; `"fresh"`
gives it an empty one on every visit. `readManifest()` refuses any other value. `eject-wasm`
writes it into each of that Add On's pages as `<meta name="luna-web-session" content="new"
data-package-uid="…" data-name="…">` (`pageWebSessions()`), the package uid fixed per Add On id
(`webSessionPackageUid()`), so nothing has to be remembered: the workspace lists the package or
it doesn't. On the wasm engine only, `Luna.connect()` calls `ensureWebSession()`
(`src/client/web-session.ts`) before it resolves. With no session open and the package listed
(an earlier visit, fact 277), `"new"` reopens it and `"fresh"` deletes it (fact 278) and makes it
again; with no package both make it, named after the Add On. A failure is logged and the Add On
carries on. Edits reach the browser's storage only when the engine flushes them, every 15 s, so
the last seconds before a tab closes can be lost (fact 277). LUNA ignores the field, and with
`?port=` the page talks to LUNA, so desktop is unaffected. It is `@hidden` and out of the
shipped docs, like the rest of the wasm support.

**Each site saves in its own store** (SUB-833, fact 279). The engine saves to the browser's
OPFS from one tab per store, and every ejected site is hosted on one origin, so with one store
per origin a second site's tab was read-only and lost its edits. `eject-wasm` and `pack --web` now
give every page `<meta name="luna-engine-store" content="<id>">`: the manifest's first Add On
`id`, lower-cased, anything outside `[a-z0-9._-]` made `-` (`engineStoreId()` in
`cli/eject-wasm.ts`), so Add Ons sharing a manifest share a store and a re-eject keeps it.
`Luna.connect()` reads it (`locationOptions().engineStore`) and boots with `store`, which the
loader passes to the engine as `UAPersistStore`; the engine then keeps the site's files in
`luna-engine-sites/<id>/` under its own lock (hbsystem `docs/wasm/opfs-persistence.md`, "Site
stores"). Tabs of different sites all save; two tabs of one site still get one writer. Pages
without the meta (`serve`, the engine's test page, LUNA Play Web) keep the shared store. A site
store starts empty: nothing migrates from the shared one. An engine older than this ignores the
option and keeps the shared store, so the meta is harmless on it.

**A tab that won't save says so** (SUB-833, facts 279-280). Two tabs of one site still share one
writer: the second restores read-only, never saves, and stays read-only after the first closes.
So that its edits aren't lost without a word, `Luna.connect()` on the wasm engine puts a bar at the
top of a read-only tab (`showReadOnlyNotice()` in `src/client/read-only-notice.ts`, in its own
shadow root so the Add On's CSS can't reach it): only another tab can save, changes here won't be
saved. On a site's own store that tab is this Add On's; on the shared store (`persistStatus().site`
null: `"web_store": "shared"`, a page without a site, an engine from before site stores) it may be
another Add On's, so the bar says another tab shares this one's storage. It can be dismissed. Every 3 s it reads `navigator.locks.query()` for the saving tab's lock
(`WasmEngine.storeLock()`); once nobody holds it, the bar comes back saying the other tab closed,
with a Reload button. `readOnlyNotice: false` turns it off for an Add On that tells the user
itself (`luna.wasm?.persistStatus()?.mode === 'readonly'`).

The manifest's top-level `"web_store"` makes the choice explicit: `"own"` (the default) or
`"shared"`, which writes an empty `luna-engine-store` meta, so the site keeps the shared store and
its single writer (`siteStore()`). It is top level only: in the `add_ons` shape, `readManifest()`
refuses it on an entry, since Add Ons sharing a manifest share their pages. `pack --web` reports
the store it chose. Custom names (several sites sharing one store) are left out until the shared
engine question in SUB-833 is decided.

**Linking the engine instead of carrying it** (`eject-wasm --link-engine`, HBH-36602). A
carried eject copies the 25 MB engine into every site. A linked one leaves `__engine/` and
`serve.py` out and gives every page the engine's version folder on the remote, by root-relative
path: `<meta name="luna-engine-url" content="/apps/luna/wasm/1_0_0_10/">`. The engine starts
its workers from its own URL and browsers refuse workers from another origin, so a linked site
runs only when hosted on the remote's origin (under `/sites/<site_id>/`); it does not run from
disk, `serve`, or another host. To try one locally, eject without `--link-engine`.

```sh
ua-builder eject-wasm --link-engine --out <folder>                            # the latest engine
ua-builder eject-wasm --link-engine --engine-version 1_0_0_10 --out <folder>    # that engine
```

- The engine is chosen as for a carried eject (the remote's latest of `WASM_ENGINE_MAJOR`, or
  `--engine-version`), from `--engine-remote`, `UA_WASM_ENGINE_REMOTE` or the default remote.
  `resolveLinkedEngine()` in `cli/engine.ts`.
- Nothing is downloaded or cached. `checkRemoteEngine()` reads the version's `files.json` and
  checks each listed file with a `HEAD` (its size; `Accept-Encoding: identity`, so it is the
  file's own length). A missing or wrong-sized file refuses the eject, naming the files. A file
  the remote sends compressed anyway (`Content-Encoding: gzip`, which the remote's deploy sets
  on `.js`, `.wasm`, `.wasm.so` and `.json` objects) has the compressed copy's length, so only
  its presence is checked. A download decodes it, so the listing's sizes and hashes are the
  raw files' either way.
- Refused, writing nothing: `--engine` or `UA_WASM_ENGINE` (a local build has no folder on the
  remote), a turned-off remote, an unreachable remote (there is no cached fall back: the pages
  will load from the remote, so it must be there now), and `--devtools` (the panel loads from
  beside the engine, and the remote's version folders don't carry it).
- `--link-engine` takes no value, and goes after the Add On folder: `parseArgs` would take the
  folder as its value otherwise, which is refused.
- The ejected manifest's `wasm_version` names the linked engine, and `README.txt` says where the
  engine is and that the site needs the remote's origin. A linked output in the Add On folder is
  left out of packs and ejects like a carried one (`isEjectOutput()` in `cli/pack.ts`: a
  `README.txt` beside a manifest with a `wasm_version`).

**One `.lunaaddon` for LUNA and the web** (`pack --web`, SUB-761). A linked eject also runs in
desktop LUNA: LUNA opens Add On pages with `?port=`, and the SDK then talks to LUNA and ignores the
engine metas. So `pack` makes that one file when the manifest lists `"wasm"` in `targets`, and
authors opt in to the web with that manifest change alone. While wasm is unreleased the hidden
`--web` switch is needed too; it goes away when wasm ships, and then `"wasm"` in `targets` alone
does it.

```sh
ua-builder pack --web                               # the latest engine
ua-builder pack --web --engine-version 1_0_0_10     # that engine
```

- It is a linked eject (`packWeb()` in `cli/eject-wasm.ts`, sharing `prepareSite()` and
  `siteFiles()` with `eject-wasm`): the same checks, SDK upgrade warning, metas, bundle swap and
  `wasm_version`, with the engine chosen by `resolveLinkedEngine()`. It needs the remote.
- The zip's top folder is the Add On folder's name, as a plain `pack` writes it, not
  `ejectFolderName()`'s `-web` one, so it installs over the desktop-only copy. It writes only the
  `.lunaaddon`: no folder, no `.zip`, no `README.txt`.
- A required plug-in the engine lacks refuses it; there is no `--allow-missing-plugins`.
  `--engine`, `--devtools`, `--allow-missing-plugins` and `--link-engine` are refused as
  `eject-wasm`'s own. `--web` takes no value.
- Without `--web`, or with it but no entry listing `"wasm"` (a warning), `pack` is unchanged and
  needs no network.
- It prints the manifest id, the SDK version, the linked engine and how it was chosen, and the
  plug-in check, then that the file is ready and that it uploads nothing: UA hosts the site.

**Uploading an ejected site by hand** (until a command does it): a site's files keep their names
when their content changes (`vendor/luna.global.js`, `main.js`, `__engine/luna-engine.js`), and
CloudFront keeps serving a cached copy until it expires, even after the file is replaced or
deleted in S3. It caches each encoding apart, so a browser (Brotli) can get an old copy that
`curl` (no compression) doesn't. Upload every file of a site with `--cache-control no-cache`,
or invalidate `/sites/<site_id>/*` after each upload (that needs `cloudfront:CreateInvalidation`);
a new folder is the only fix without it:

```sh
aws s3 sync <ejected folder> s3://universe-sites-stage.uaudio/sites/<site_id> --exclude serve.py --cache-control no-cache
```

The same command uploads a linked site (it has no `serve.py` or `__engine/`). The engine it
names must already be published on the same distribution; `eject-wasm --link-engine` checked
that it was, when it ran.

**Stage or prod is chosen by where a site is uploaded.** A linked site's pages name the engine by
a root-relative path (`/apps/luna/wasm/<version>/`), so the same folder loads stage's engine from
the stage bucket and prod's from the prod bucket. The remote an eject reads only chooses the
version and checks its folder is there, so eject against the remote the site will be uploaded
to: for prod, `--engine-remote https://universe-sites.uaudio.com/apps/luna/wasm` (or
`UA_WASM_ENGINE_REMOTE`), with an `--engine-version` already promoted there.

Hosted on CloudFront, the console shows `Permissions-Policy` warnings for ad features the
distribution's header names; they are harmless. A page ejected before SUB-714 also shows a 403
for `/favicon.ico`.

**Manifest fields** (hidden, like the rest):
- `"web_store"` (top level): `"own"` (default) or `"shared"`, the browser store an ejected site
  keeps its sessions in (SUB-833, above).
- `"wasm"` in `targets` (or as `target`) says the Add On also runs on the web. LUNA skips it,
  and does not load an Add On whose only target it is (HBH-36551); `ua-builder` warns about
  that one. `eject-wasm` warns, but ejects, when a page's entry does not list it.
- `eject-wasm` writes the version of the engine it carries, as the remote names it, as the
  ejected manifest's top-level `wasm_version` (`"1_0_0_10"`). A local build has no version,
  so the ejected manifest has no `wasm_version`. The engine's id is in the ejected
  `__engine/build.json`. The Add On's own folder gets only a missing icon and screenshot.

**A local test remote** comes from the hidden `publish-engine` command:

```sh
ua-builder publish-engine <engine stage> --engine-version 1_0_0_10 --to <remote folder>
```

It copies the same files `eject-wasm` would (the stage's test page and servers stay behind)
into `<version>/`, then writes `files.json`, then names the version in `latest.json` when it is
the newest of its major there. It refuses a version already published with another engine, and a
build whose `engine_id` is not that of its files (one changed after the build).

**Which files of a local build a page needs** (`cli/engine-build.ts`, for `eject-wasm --engine`
and `publish-engine`): `build.json` and the files its `files` lists. The engine build writes that
list (hbsystem `wasm_engine/source/stage_build_json.cmake`), the same files its `engine_id` covers,
and the engine deploy publishes from it too, so a file the engine adds needs no SDK change. A list
naming a missing file, a path outside the folder or `files.json`, or leaving out `luna-engine.js`
or `luna-engine.wasm`, is refused. A `build.json` from before the list (Dec 2026) has none: then
it's the engine, `build.json` and everything under `plugins/`. `serve --engine` mounts the whole
folder, so it needs no list.
Publish the engine stage that `pac build -nt -r -t wasm hbsystem/wasm_engine`
writes (`hbsystem/wasm_engine/output/<platform>/Release/wasm/UAWasmEngine`) into a scratch
folder, then serve that folder:

```sh
node dist/cli.js publish-engine <stage> --engine-version 1_0_0_10 --to /tmp/engine-remote
python3 -m http.server 8799 --bind 127.0.0.1 --directory /tmp/engine-remote
cd <add-on> && UA_WASM_ENGINE_CACHE=/tmp/engine-cache \
  node <sdk>/dist/cli.js serve --engine-version 1_0_0_10 --engine-remote http://127.0.0.1:8799
```

Without `--engine-version`, the same command gets the remote's latest engine from its
`latest.json`.

The real remotes are written only by the engine plan's deploy (above), which uploads the
version folder first and `latest.json` last with `Cache-Control: no-cache`; version folders
never change and can be cached forever. The AWS credentials stay with the deploy; nothing in the
SDK or an ejected site holds them.

Open `http://localhost:8790/?engine=wasm`. An Add On that vendors the SDK must carry a bundle
with the engine loader: if its `vendor/luna.global.js` predates it, the page asks for
`devicedwasm.js` and fails to load. Refresh the copy first (`ua-builder pack` does, or copy
`dist/luna.global.js` in).

Still to decide:
- when the default remote moves from universe sites stage to prod,
  `https://universe-sites.uaudio.com/apps/luna/wasm`: planned for the release that unhides wasm,
  once engines are promoted there (a one-line change to `DEFAULT_ENGINE_REMOTE`; stage is then
  `--engine-remote` or `UA_WASM_ENGINE_REMOTE`);
- when `pack` drops `--web` (the release that unhides wasm), and whether the templates then
  list `"wasm"` in `targets`, so new Add Ons are web-capable by default.

## Dev tools on ?debug=1 (unreleased)

A wasm Add On opened with `?debug=1` gets a small "Dev tools" button (bottom left) that
opens a floating panel of developer tools, ported from LUNA Play Web's Engine Tools. For now it
works with the wasm engine only; tools for other engines (a Console over the WebSocket to
desktop LUNA, a view of the Store) can join it as tabs. It has:

- **Console**: send a raw request (GET, SET, POST, SUBSCRIBE, UNSUBSCRIBE) straight to the
  engine, past the SDK's Store, and see the reply and the engine's output: its prints, states
  and subscription updates, kept from boot.
- **Files**: download the workspace database, list what the engine keeps in the browser's
  storage (OPFS), reset that storage, and browse the engine's file system from a read-only
  shell.

It works the same under `ua-builder serve`, in an `eject-wasm --devtools` copy and on any host, with no
change to the Add On. Everything it touches is in the visitor's own browser.

How it fits together:

- `src/client/devtools.ts` is in the SDK bundle. `connect()` checks for `?debug=1`: when it's
  there the loader keeps the engine's output from boot (`BootOptions.keepOutput`) and the button is
  added. Without it nothing is added and no output is kept.
- The panel is a separate build, `dist/luna-devtools.js` (`src/devtools/`), loaded from beside
  the engine (`<engineUrl>luna-devtools.js`) only when opened. It defines
  `globalThis.LunaDevTools`, and the SDK hands it a `DevToolsHost`, the only way the
  panel reaches the engine. Its `version` must match, so a panel from another SDK build refuses
  rather than half-works.
- `serve` answers `/__engine/luna-devtools.js` with this SDK's copy. `eject-wasm` leaves it out
  by default and adds `<meta name="luna-devtools" content="off">` to the pages, so `?debug=1`
  does nothing: an ejected folder is what gets published, so the tools must be asked for.
  `--devtools` copies the panel into `__engine/` and adds no meta.
- An Add On with its own debug menu passes `devToolsButton: false` to `connect()` and calls
  `luna.showDevTools()` from it.
- The panel lives in a shadow root, so the Add On's styles don't reach it, and keys pressed in
  it don't reach the Add On.

To try it: `ua-builder serve --engine <stage>` in an Add On whose `vendor/luna.global.js` is
current, and open `http://localhost:8790/?engine=wasm&debug=1`.

## Self-test against a LUNA build (QA)

`ua-builder selftest` checks that the SDK does what it claims against a running LUNA: each new
API from HBH-36711 (and the ones before it) is exercised and the result compared with the fact
in `docs/EVIDENCE.md` it rests on. It is hidden (not in `usage()` or the shipped docs) and
ships with the SDK, so it needs no checkout: the installed SDK has it.

**Prerequisites**
- The LUNA build to verify, running, with **no session open**. The self-test refuses to start
  otherwise: it makes its own session ("SDK self-test <date and time>", in the computer's own
  time zone), works only in it, and closes it.
  Its package stays in LUNA's session folder; delete it afterwards.
- The LUNA Builder SDK, installed with the installer (it puts the SDK in
  `~/Library/Application Support/LUNA Builder SDK` on macOS, with Node.js 22 or later).
- For the full set: an audio interface with inputs (inputs, input analysis, tracks from
  inputs), a track preset installed (presets), and an AU effect (inserts). Missing ones skip
  with the reason, they don't fail.

**Run**

```sh
node "$HOME/Library/Application Support/LUNA Builder SDK/dist/cli.js" selftest \
  --junit ~/Desktop/sdk-selftest.xml
```

- `--list` shows the checks without running them; `--only tracks,session.lyrics` runs some
  (an area or a check id).
- `--host` / `--port` reach a LUNA elsewhere (default `localhost:4718`).
- `UA_SELFTEST_UI=1` also runs the check that opens a plug-in window in LUNA: it switches LUNA
  to the session's Timeline, opens the window, keeps it up for 2 s so you can see it, and
  closes it, failing unless LUNA reports it open and then closed.

It prints `PASS`, `FAIL` or `SKIP` per check with the facts it verifies, then a total. Exit code
0 when nothing failed, 1 when a check failed, 2 when it could not start. The JUnit file has one
suite per area, with LUNA's name and version as properties.

**Reporting:** attach the JUnit file, the console output and LUNA's version to the ticket. A
`FAIL` names the check and what differed. A `SKIP` is not a problem unless the machine had what
it says is missing. `analysis.chords.detect` uses the cloud chord service, so it needs a signed-in
UA account, and it skips when the service refuses or isn't reachable (`job.provider_*`): those
are the service's answers, not the SDK's.

**For SDK developers:** the checks are plain functions in `cli/selftest/checks/`, run by
`cli/selftest/runner.ts`. `UA_LIVE=1 npm run test:live -- selftest` runs the same checks
through vitest (`tests/live/selftest.test.ts`; `UA_SELFTEST_ONLY` narrows them), and
`tests/unit/selftest.test.ts` runs every one against `Luna.MockEngine`, so a check that breaks
shows up in `npm test`. When a check passes on a LUNA build, the facts it lists can be marked
`verified` with that build and date. Add a check with every new engine-facing API.

## The agent plugin

### Work in this checkout with Codex

Open `luna-builder-sdk` as the Codex project, or launch `codex` from this directory.
`AGENTS.md` points to the shared guidance in `CLAUDE.md`; `.agents/skills/` contains
relative symlinks to the six original skill folders. No plugin installation is
needed for checkout work. Start a new task after changing project instructions.
Opening the enclosing HB tree does not automatically discover this nested folder's
skills; use the SDK folder as the task's working directory.

For example, ask: "Use the create-add-on skill to scaffold a LUNA Add On with a
bar/beat counter." Build first (`npm run build`) so the local CLI is available.
For Add On projects elsewhere, install the plugin as described in the README.
Use either the checkout skills or the installed plugin to avoid duplicate skill
entries. When adding a skill, also add its relative symlink in `.agents/skills/`.

### Generate and verify the plugin

`plugins/ua-luna-builder/` is generated and git-ignored, like `dist/`. `npm run build` writes
it: the hand-written shell from `plugin/` (the two `plugin.json` files, `package.json`,
`README.md`, `NOTICE`, `scripts/`), plus copies of the builds, skills, template, examples and
consumer docs. Edit `plugin/` and the originals — `skills/`, `examples/`, `templates/`,
`docs/`, `src/`, `cli/` — then:

```sh
npm run build          # dist/ and the generated plugin
npm run check:plugin   # fail if anything generated is stale
```

`npm run check:plugin` also checks one version across the manifests and catalogs, that the
skills carry front matter and no provider-specific paths, that no example reaches outside
the plugin, and that the plugin still scaffolds an Add On when relocated. It runs as part
of `npm run check`.

## Commit

This folder is the SDK source, inside the `sdk-luna` repo next to its consumers; it is not a
pac target. Commit with the rest of `sdk-luna` after `npm run check` passes.

`dist/` and `plugins/` are git-ignored; `npm ci` regenerates them through the `prepare`
script. Two tree targets consume this folder: `sdk/luna/builder/installer` (`npm ci` +
`npm pack` of it, zipped with setup scripts) and `add-ons/luna/studiolo`
(npm-installs it, so run `npm ci` here first after a pull).

## Source layout

```
src/wire/     Luna.Port, Luna.WebSocketPort, Luna.MockEngine/MockPort, codec, multi-update decoder, errors
src/store/    Luna.Prop, Luna.Cell, Luna.Store (path-keyed mirror, optimistic writes)
src/model/    Luna.Sessions, Session, Transport, Track, Bus, Control, Meter, Effect, Plugins, Playlist, Clip, AudioSource,
              Musical, Markers, Context, Automation, Workspace, Gui, Drivers, Preferences, Renders, Jobs
src/client/   Luna.connect, Luna.Client, host detection
examples/     the ua-luna plugin's example set on Luna.*: addon (master mute), mixer, inserts,
              ruler, sends, tracks (raw wire), plus check-*.mjs probes
cli/          ua-builder: new, serve, test, probe, install, pack, doctor, tree
templates/    add-on-basic scaffold
docs/         consumer docs: QUICKSTART.md, RECIPES.md, MANIFEST.md, PROTOCOL.md, EVIDENCE.md, llms.txt, api/
design/       DESIGN.md, PLAN.md, PLATFORM.md (not shipped)
skills/       create-add-on, add-feature, test-add-on, debug-connection, verify-add-on
plugin/       the agent plugin's hand-written shell; catalogs in .claude-plugin/ and .agents/plugins/
plugins/      generated, git-ignored: ua-luna-builder, the shell plus copies of everything it carries
scripts/      sync-plugin.mjs (generate the plugin), check-plugin.mjs (prove it is current)
src/engine/   wasm engine loader and lifecycle (Luna.bootWasmEngine, Luna.WasmEngine), dev tools loading
src/devtools/    the dev tools panel, built on its own into dist/luna-devtools.js
tests/        unit/ (always), live/ (UA_LIVE=1), engine/ (real wasm engine in headless Chrome)
```

The protocol reference is `packages/hbsystem/networking/docs/` in the tree.
