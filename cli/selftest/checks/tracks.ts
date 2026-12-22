/** @hidden Self-test checks for tracks, buses, effects, presets and plug-ins (facts 165-178). */
import type { Effect } from '../../../src/model/effect';
import type { Session } from '../../../src/model/session';
import type { Track } from '../../../src/model/track';
import { BAR, audioClip, newAudioTrack, sleep, uniqueName, waitFor } from '../fixtures';
import type { Check, CheckContext } from '../runner';

const area = 'tracks';

/** How long the plug-in window check keeps the window up, so whoever runs it can see it. */
const PLUGIN_WINDOW_HOLD_MS = 2000;

/** A track's takes (playlists), as the session lists them. */
const takesOf = (session: Session, track: Track) => session.playlists.items.filter((p) => p.trackUid.value === track.id);

/** An effect plug-in this LUNA can load into an insert: an Apple AU effect if there is one. */
async function effectPluginId(ctx: CheckContext): Promise<string> {
  await ctx.luna.plugins.load();
  const ids = ctx.luna.plugins.items.map((p) => p.pluginId.value ?? p.id).filter((id): id is string => typeof id === 'string');
  const pick = ids.find((id) => id.startsWith('com.appl.au.aufx_')) ?? ids.find((id) => id.includes('.au.') && !id.includes('aumu'));
  if (!pick) ctx.skip('no AU effect plug-in to load into an insert');
  return pick;
}

/** A track with `pluginId` in its first insert slot. */
async function trackWithEffect(ctx: CheckContext, pluginId: string): Promise<{ track: Track; effect: Effect }> {
  const track = await newAudioTrack(ctx);
  await track.effects.load();
  const effect = await track.insert(pluginId);
  if (!effect) throw new Error('insert() found no free slot');
  await waitFor(() => effect.pluginId.value === pluginId, 'the plug-in in the slot');
  return { track, effect };
}

export const TRACK_CHECKS: Check[] = [
  {
    id: 'tracks.rename',
    area,
    title: "Rename a track as the user's own name",
    facts: [165],
    async run(ctx) {
      const track = await newAudioTrack(ctx);
      const name = uniqueName('Self-test renamed');
      await track.rename(name);
      await waitFor(() => track.name.value === name, 'the new name');
      await waitFor(() => track.nameModified.value === true, 'name_modified true');
    },
  },
  {
    id: 'tracks.duplicate',
    area,
    title: 'Duplicate a track after another and get the new Track',
    facts: [166],
    async run(ctx) {
      const first = await newAudioTrack(ctx);
      const track = await newAudioTrack(ctx);
      const copy = await track.duplicate({ after: first });
      ctx.assert(copy.id !== track.id, 'a new track');
      // Right after `first`, so before the source, which came after it.
      await waitFor(() => (copy.order.value ?? -1) === (first.order.value ?? -2) + 1 && (track.order.value ?? 0) > (copy.order.value ?? 0), 'the copy right after the other track');
    },
  },
  {
    id: 'tracks.automationMode.bus',
    area,
    title: 'Set a bus automation mode',
    facts: [167],
    async run({ session }) {
      const bus = await session.newBus({ name: uniqueName('Self-test bus') });
      await bus.setAutomationMode('read');
      const read = bus.automationMode.value;
      await bus.setAutomationMode('touch');
      await waitFor(() => bus.automationMode.value !== read, 'the bus automation mode to change');
    },
  },
  {
    id: 'tracks.bus.delete',
    area,
    title: 'Delete a bus, and a folder with its contents',
    facts: [168],
    async run(ctx) {
      const { session, assert } = ctx;
      const bus = await session.newBus({ name: uniqueName('Self-test bus') });
      await bus.delete();
      assert(!session.buses.byId(bus.id), 'the bus is gone');
      const folder = await session.newFolder({ name: uniqueName('Self-test folder') });
      const inside = await newAudioTrack(ctx);
      await session.moveToFolder([inside], folder);
      await waitFor(() => inside.folderUid.value === folder.id, 'the track inside the folder');
      await folder.deleteWithContents();
      assert(!session.buses.byId(folder.id) && !session.tracks.byId(inside.id), 'the folder and its track are gone');
    },
  },
  {
    id: 'tracks.newTrack.uid',
    area,
    title: 'Create a track with a chosen uid, and refuse the uid a second time',
    facts: [283],
    async run(ctx) {
      const { session, luna } = ctx;
      const uid = globalThis.crypto.randomUUID().replaceAll('-', '');
      const [track] = await session.newTrack({ name: uniqueName('Self-test uid'), uid: uid.toUpperCase() });
      ctx.equal(track?.id, uid, 'the track id is the uid, lowercase');
      ctx.assert(session.tracks.byId(uid) === track, 'listed under the uid');
      let code = '';
      await session.newTrack({ name: uniqueName('Self-test uid again'), uid }).catch((e: { code?: string }) => (code = e.code ?? 'error'));
      ctx.equal(code, 'uid_in_use', 'a second newTrack with the uid');
      // LUNA itself refuses the uid of a listed track, and makes no track.
      const before = session.tracks.items.length;
      code = '';
      await luna.raw.post(`${session.path}/new_track`, { uid: session.uid, name: 'Self-test duplicate', track_type: 'audio', stem_format: 'mono', track_uid: uid }).catch((e: { code?: string }) => (code = e.code ?? 'error'));
      ctx.equal(code, 'device.database_error', "LUNA's answer to a raw new_track with the uid");
      await session.tracks.reload();
      ctx.equal(session.tracks.items.length, before, 'no track made by the refused new_track');
      ctx.assert(track?.name.value?.startsWith('Self-test uid') === true, 'the first track keeps its name');
    },
  },
  {
    id: 'tracks.playlists.delete',
    area,
    title: "Delete a track's unused playlists",
    facts: [170],
    async run(ctx) {
      const { session } = ctx;
      const track = await newAudioTrack(ctx);
      const mine = () => takesOf(session, track);
      await session.newPlaylists([track.id]);
      await waitFor(() => mine().length >= 2, 'a second playlist');
      await session.deleteUnusedPlaylists([track]);
      await waitFor(() => mine().length === 1, 'only the active playlist left');
      ctx.equal(mine()[0]?.id, track.playlistUid.value, 'the active playlist is the one kept');
    },
  },
  {
    id: 'tracks.playlists.setActive',
    area,
    title: "Make a track's first take active again by its uid",
    facts: [290],
    async run(ctx) {
      const { session } = ctx;
      const track = await newAudioTrack(ctx);
      const other = await newAudioTrack(ctx);
      await waitFor(() => track.playlistUid.value !== undefined, 'the first take, playing');
      const first = track.playlistUid.value!;
      await session.newPlaylists([track.id, other.id]);
      await waitFor(() => takesOf(session, track).length === 2 && takesOf(session, other).length === 2 && track.playlistUid.value !== first, 'a second take on each track, playing');
      const count = session.playlists.items.length;
      await session.setActivePlaylist(track, first);
      ctx.equal(track.playlistUid.value, first, 'the first take plays again');
      ctx.equal(session.playlists.items.length, count, 'no take made');
      // A take the other track is not playing: LUNA would move it onto this track (fact 290).
      const foreign = takesOf(session, other).find((p) => p.id !== other.playlistUid.value);
      if (!foreign) throw new Error('the other track has no second take');
      const refused = await session.setActivePlaylist(track, foreign).then(() => 'resolved', (e: { code?: string }) => e.code);
      ctx.equal(refused, 'uasrv.invalid_property', "another track's take is refused");
      ctx.equal(track.playlistUid.value, first, 'the first take still plays');
      ctx.equal(foreign.trackUid.value, other.id, "the other track's take stays with it");
    },
  },
  {
    id: 'tracks.effect.power',
    area,
    title: "Turn an insert's power off and on",
    facts: [171],
    async run(ctx) {
      const { effect } = await trackWithEffect(ctx, await effectPluginId(ctx));
      await effect.setPower(false);
      ctx.equal(effect.pluginPower.value, false, 'power off');
      await effect.setPower(true);
      ctx.equal(effect.pluginPower.value, true, 'power on');
    },
  },
  {
    id: 'tracks.effect.copy',
    area,
    title: 'Copy an insert to another track, and refuse a slot of another kind',
    facts: [173],
    async run(ctx) {
      const pluginId = await effectPluginId(ctx);
      const { effect } = await trackWithEffect(ctx, pluginId);
      const other = await newAudioTrack(ctx);
      await other.effects.load();
      const dest = other.effectSlots.find((e) => e.isEmpty);
      if (!dest) throw new Error('no empty slot on the second track');
      await effect.copyTo(dest);
      ctx.equal(dest.pluginId.value, pluginId, 'the copy');
      ctx.equal(effect.pluginId.value, pluginId, 'the original stays');
      const console = other.effects.items.find((e) => e.id === 'console');
      if (console) {
        let code = '';
        await effect.copyTo(console).catch((e: { code?: string }) => (code = e.code ?? 'error'));
        ctx.equal(code, 'invalid_slot', 'copying into the console slot');
      } else {
        ctx.note('no console slot on this track; the slot-kind guard was not exercised');
      }
    },
  },
  {
    id: 'tracks.effect.meters',
    area,
    title: "Read LUNA Channel's meters, and follow undo, redo, clear and a swap",
    facts: [288, 289],
    timeoutMs: 60_000,
    async run(ctx) {
      const { session, luna, note } = ctx;
      await luna.plugins.load();
      if (!luna.plugins.byId('uaudio_luna_channel')) ctx.skip('this LUNA lists no uaudio_luna_channel');
      const { track } = await audioClip(ctx);
      await track.effects.load();
      const slot = await track.insert('uaudio_luna_channel');
      if (!slot) throw new Error('insert() found no free slot');
      await slot.waitForPlugin(10_000, 'uaudio_luna_channel');
      await slot.meters.load();
      await waitFor(() => slot.meters.items.length > 0, "LUNA Channel's meters");
      const channelIds = slot.meters.items.map((m) => m.id);
      ctx.equal(slot.meters.items.every((m) => typeof m.name.value === 'string'), true, 'every meter has a name');
      let calls = 0;
      const offs = slot.meters.items.map((m) => m.onChange(() => calls++));
      try {
        await session.transport.play();
        await sleep(2000);
        await session.transport.stop();
      } finally {
        for (const off of offs) off();
      }
      note(`${channelIds.length} meters, ${calls} listener calls in 2 s of audio`);
      ctx.equal(calls > 0, true, 'a meter moved while playing');
      await session.undo();
      await waitFor(() => slot.meters.items.length === 0, 'no meters after undoing the insert');
      await session.redo();
      await waitFor(() => slot.meters.items.length === channelIds.length, 'the meters back after redo');
      await slot.clear();
      await waitFor(() => slot.meters.items.length === 0, 'no meters after clear');
      await slot.setPlugin(await effectPluginId(ctx));
      await waitFor(() => slot.loaded.value === true, 'the AU loaded');
      await slot.meters.reload();
      ctx.equal(slot.meters.items.filter((m) => channelIds.includes(m.id)).length, 0, "none of LUNA Channel's meters left");
      note(`the AU has ${slot.meters.items.length} meters`);
      await slot.setPlugin('uaudio_luna_channel');
      await waitFor(() => slot.meters.items.length === channelIds.length, "LUNA Channel's meters back");
      // Listed is not live: the meters that came back must move too (fact 289).
      let after = 0;
      const backOffs = slot.meters.items.map((m) => m.onChange(() => after++));
      try {
        await session.transport.play();
        await sleep(2000);
        await session.transport.stop();
      } finally {
        for (const off of backOffs) off();
      }
      note(`${after} listener calls in 2 s after LUNA Channel came back`);
      ctx.equal(after > 0, true, 'a meter moved after LUNA Channel came back');
    },
  },
  {
    id: 'tracks.newTracksFromInputs',
    area,
    title: 'Make a track from an audio input',
    facts: [172],
    async run({ luna, session, skip, assert, note }) {
      const inputs = await luna.audioInputs();
      const input = inputs.find((i) => !i.inUse) ?? inputs[0];
      if (!input) return skip('no audio inputs (connect an audio interface)');
      const tracks = await session.newTracksFromInputs({ inputUids: [input.uid] });
      note(`input "${input.name}" made ${tracks.length} track(s)`);
      assert(tracks.length >= 1, 'at least one track');
      await waitFor(() => tracks[0]!.inputNodeUid.value === input.uid, 'the track on the input');
    },
  },
  {
    id: 'tracks.moveClips.crossTrack',
    area,
    title: 'Move a clip to another track',
    facts: [174],
    async run(ctx) {
      const { session } = ctx;
      const { track } = await audioClip(ctx);
      const target = await newAudioTrack(ctx);
      const from = session.playlistFor(track);
      const to = session.playlistFor(target);
      if (!from || !to) throw new Error('a track has no playlist');
      await Promise.all([from.clips.load(), to.clips.load()]);
      await session.moveClips(0, { startTick: 0, stopTick: BAR * 2, trackUids: [track.id], playlists: [{ from, to }] });
      await waitFor(() => to.clips.items.length === 1, 'the clip on the second track');
      await waitFor(() => from.clips.items.length === 0, 'the first track empty');
    },
  },
  {
    id: 'tracks.presets',
    area,
    title: "Preset favourites, descriptions and a track preset's plug-ins",
    facts: [169, 175, 176],
    timeoutMs: 60_000,
    async run({ luna, session, skip, note, equal, cleanup }) {
      const rows = await luna.presets.query({ deviceTypeId: 'track', withDescriptions: true });
      const preset = rows[0];
      if (!preset) return skip('no track presets installed');
      note(`${rows.length} track presets; "${preset.name}" description ${JSON.stringify(preset.description)}`);
      const before = preset.favorite;
      cleanup(() => luna.presets.setFavorite(preset, before));
      await luna.presets.setFavorite(preset, !before);
      const after = (await luna.presets.query({ deviceTypeId: 'track' })).find((r) => r.uid === preset.uid);
      equal(after?.favorite, !before, 'the favourite flag');
      const plugins = await luna.presets.trackPresetPlugins(preset);
      note(`its plug-ins: ${plugins === undefined ? 'unknown' : plugins.map((p) => p.pluginId).join(', ') || 'none'}`);
      const bus = await session.newBus({ name: uniqueName('Self-test bus') });
      await bus.loadPreset(preset);
      await waitFor(() => bus.presetUid.value === preset.uid, 'the preset on the bus');
    },
  },
  {
    id: 'tracks.plugin.sdkType',
    area,
    title: "LUNA reports each plug-in's format",
    facts: [177],
    async run({ luna, skip, assert, note }) {
      await luna.plugins.load();
      const plugins = luna.plugins.items;
      if (plugins.length === 0) skip('no plug-ins listed');
      if (plugins.every((p) => p.sdkType.value === undefined)) return skip('this LUNA publishes no sdk_type on its plug-ins (newer builds do, fact 177)');
      const types = new Map<string, number>();
      for (const p of plugins) types.set(String(p.sdkType.value), (types.get(String(p.sdkType.value)) ?? 0) + 1);
      note([...types].map(([t, n]) => `${t}: ${n}`).join(', '));
      assert(plugins.every((p) => typeof p.sdkType.value === 'string'), 'every plug-in has an sdk_type');
    },
  },
  {
    id: 'tracks.gui.pluginWindow',
    area,
    title: "Open and close a plug-in's window in the main window",
    facts: [126, 178],
    async run(ctx) {
      const { luna, session, cleanup, note } = ctx;
      if (process.env['UA_SELFTEST_UI'] !== '1') ctx.skip('opens a plug-in window in LUNA; set UA_SELFTEST_UI=1 to run it');
      if (!(await luna.gui.available())) ctx.skip('this LUNA has no /gui tree');
      await Promise.all([luna.gui.watch().ready, luna.gui.watchPluginWindows()]);
      const { track, effect } = await trackWithEffect(ctx, await effectPluginId(ctx));
      // Without /gui/plugin_windows nothing says whether the window opened, so the check can't pass.
      if (effect.editorOpen.value === undefined) ctx.skip("this LUNA doesn't report plug-in windows (/gui/plugin_windows, fact 126)");
      // The runner makes its session while LUNA shows its dashboard, and LUNA stays there, so
      // there is no session page for a window to open on: show the Timeline first.
      const before = luna.gui.main.page.value;
      if (before !== 'timeline') {
        await luna.gui.setPage('timeline');
        if (before && before !== 'lunaplay') cleanup(() => luna.gui.setPage(before as 'timeline'));
      }
      const target = { sessionUid: session.uid, contextType: 'main' } as const;
      await luna.gui.showPlugin(track.id, effect.id, target);
      cleanup(() => (effect.editorOpen.value ? luna.gui.hidePlugin(track.id, effect.id, target) : undefined));
      await waitFor(() => effect.editorOpen.value === true, 'LUNA to report the plug-in window open');
      note(`${effect.pluginId.value} open for ${PLUGIN_WINDOW_HOLD_MS / 1000} s`);
      await sleep(PLUGIN_WINDOW_HOLD_MS);
      await luna.gui.hidePlugin(track.id, effect.id, target);
      await waitFor(() => effect.editorOpen.value === false, 'LUNA to report the plug-in window closed');
    },
  },
];
