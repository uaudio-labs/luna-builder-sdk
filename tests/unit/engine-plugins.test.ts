// @vitest-environment jsdom
/**
 * On-request plug-ins (SUB-782): the wasm engine loads some of its plug-ins only when asked. An
 * ejected page names them in `<meta name="luna-engine-plugins">` (from its Add Ons'
 * `requires_plugins`), `Luna.connect()` reads it, and the loader hands it to the engine as
 * `UAPlugins`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { bootWasmEngine, resetWasmBoot, type BootOptions, type WasmHooks, type WasmModule } from '../../src/engine/loader';
import { Luna } from '../../src/index';
import { declaredPlugins, enginePluginsMeta, pagePluginLines, pagePlugins, pluginCheck, withEnginePlugins } from '../../cli/eject-wasm';
import type { ManifestEntry } from '../../cli/util';

/** Stands in for the Emscripten module: answers sends with ids, and the audio exports. */
class FakeModule implements WasmModule {
  nextId = 1;
  ccall(name: string): unknown {
    if (name === 'wasmd_send_export') return this.nextId++;
    if (name === 'wasmd_is_running_export' || name === 'wasmd_audio_state_export') return 1;
    return 0;
  }
}

/** Boot options whose factory records the module options it was given. */
function recording(seen: Record<string, unknown>[]): BootOptions {
  const target: { WasmDeviced?: WasmHooks } = {};
  return {
    hooksTarget_: target,
    resumeOnGesture: false,
    log: () => undefined,
    factory_: async (options) => {
      seen.push(options);
      queueMicrotask(() => target.WasmDeviced!.onState('running', ''));
      return new FakeModule();
    },
  };
}

function setSearch(search: string): void {
  window.history.replaceState(null, '', `/${search}`);
}

afterEach(() => {
  resetWasmBoot();
  document.head.innerHTML = '';
  setSearch('');
});

describe('on-request plug-ins', () => {
  it('are passed to the engine as UAPlugins, and left out when there are none', async () => {
    const seen: Record<string, unknown>[] = [];
    await bootWasmEngine({ ...recording(seen), plugins: ['uaudio_polymax'] });
    resetWasmBoot();
    await bootWasmEngine(recording(seen));
    expect(seen[0]!['UAPlugins']).toEqual(['uaudio_polymax']);
    expect('UAPlugins' in seen[1]!).toBe(false);
  });

  it("are read from the page's luna-engine-plugins meta by connect(), unless the wasm options name them", async () => {
    document.head.innerHTML = enginePluginsMeta(['uaudio_polymax', 'uaudio_ua_1176']);
    expect(Luna.locationOptions().enginePlugins).toEqual(['uaudio_polymax', 'uaudio_ua_1176']);
    const seen: Record<string, unknown>[] = [];
    await (await Luna.connect({ engine: 'wasm', wasm: recording(seen) })).close();
    resetWasmBoot();
    await (await Luna.connect({ engine: 'wasm', wasm: { ...recording(seen), plugins: [] } })).close();
    expect(seen.map((o) => o['UAPlugins'])).toEqual([['uaudio_polymax', 'uaudio_ua_1176'], []]);
  });

  it('come from ?engine_plugins= ahead of the meta, for a page served without one', () => {
    document.head.innerHTML = enginePluginsMeta(['uaudio_polymax']);
    setSearch('?engine_plugins=uaudio_610_a,%20uaudio_610_b,');
    expect(Luna.locationOptions().enginePlugins).toEqual(['uaudio_610_a', 'uaudio_610_b']);
  });

  it('are each page\'s Add Ons\' requires_plugins, kept to what the engine has', () => {
    const a = { id: 'a', name: 'A', html: 'index.html' } as ManifestEntry;
    const b = { id: 'b', name: 'B', html: 'index.html', requires_plugins: [{ plugin_id: ['com.uaud.au.lchn', 'uaudio_luna_channel'] }, { plugin_id: 'uaudio_polymax', optional: true }] } as unknown as ManifestEntry;
    const c = { id: 'c', name: 'C', html: 'pages/mix.html', requires_plugins: [] } as unknown as ManifestEntry;
    const top = { requires_plugins: [{ plugin_id: 'uaudio_ua_1176' }] };
    const engine = ['uaudio_luna_channel', 'uaudio_polymax', 'uaudio_ua_1176'];
    // a takes the top-level list; c's own [] means none.
    expect([...pagePlugins(top, [a, b, c], engine)]).toEqual([
      ['index.html', ['uaudio_luna_channel', 'uaudio_polymax', 'uaudio_ua_1176']],
      ['pages/mix.html', []],
    ]);
    // An engine that lists no plug-ins gets every id.
    expect(pagePlugins({}, [b], undefined).get('index.html')).toEqual(['com.uaud.au.lchn', 'uaudio_luna_channel', 'uaudio_polymax']);
  });

  it('are left to the engine\'s default set on a page whose Add Ons declare none, and add to it when only some do', () => {
    const a = { id: 'a', name: 'A', html: 'index.html' } as ManifestEntry;
    const b = { id: 'b', name: 'B', html: 'index.html', requires_plugins: [{ plugin_id: 'uaudio_polymax' }] } as unknown as ManifestEntry;
    const engine = ['uaudio_luna_channel', 'uaudio_polymax'];
    expect(pagePlugins({}, [a], engine).size).toBe(0);
    expect(pagePlugins({}, [a, b], engine).get('index.html')).toEqual(['@default', 'uaudio_polymax']);
  });

  it('an empty meta or ?engine_plugins= asks for none, which is not the same as asking for nothing', async () => {
    document.head.innerHTML = enginePluginsMeta([]);
    expect(Luna.locationOptions().enginePlugins).toEqual([]);
    const seen: Record<string, unknown>[] = [];
    await (await Luna.connect({ engine: 'wasm', wasm: recording(seen) })).close();
    expect(seen[0]!['UAPlugins']).toEqual([]);
    document.head.innerHTML = '';
    setSearch('?engine_plugins=');
    expect(Luna.locationOptions().enginePlugins).toEqual([]);
    setSearch('');
    expect(Luna.locationOptions().enginePlugins).toBeUndefined();
  });

  it('are read from a manifest the same way by the plug-in check and the meta', () => {
    const top = { requires_plugins: [{ plugin_id: ['com.uaud.au.lchn', 'uaudio_luna_channel'], name: 'LUNA Channel' }, { plugin_id: '' }] };
    const a = { id: 'a', name: 'A', html: 'index.html' } as ManifestEntry;
    const own = { id: 'b', name: 'B', html: 'index.html', requires_plugins: [] } as unknown as ManifestEntry;
    expect(declaredPlugins(top, a)!.map((d) => d.ids)).toEqual([['com.uaud.au.lchn', 'uaudio_luna_channel'], []]);
    expect(declaredPlugins(top, own)).toEqual([]);
    expect(declaredPlugins({}, a)).toBeUndefined();
    // LUNA Channel is met by either id, and the blank requirement neither checks nor loads anything.
    expect(pluginCheck(top, [a], ['uaudio_luna_channel']).missing).toEqual([]);
    expect(pagePlugins(top, [a], ['uaudio_luna_channel']).get('index.html')).toEqual(['uaudio_luna_channel']);
  });

  it("are reported per page in words, with a warning where a declared list leaves the page with none", () => {
    const engine = ['uaudio_luna_channel', 'uaudio_polymax'];
    const site = (addOns: object[]) => ({ manifest: {}, addOns: addOns as ManifestEntry[], pages: [...new Set(addOns.map((a) => (a as ManifestEntry).html!))] });
    const undeclared = { id: 'a', name: 'A', html: 'index.html' };
    const polymax = { id: 'b', name: 'B', html: 'index.html', requires_plugins: [{ plugin_id: 'uaudio_polymax' }] };
    const none = { id: 'c', name: 'C', html: 'none.html', requires_plugins: [] };
    const thirdParty = { id: 'd', name: 'D', html: 'clingy.html', requires_plugins: [{ plugin_id: 'com.evfd.vst3.clex', optional: true }] };

    expect(pagePluginLines(site([undeclared]), engine)).toEqual({
      lines: ['On the web, index.html loads the engine\'s default set (its Add Ons declare no "requires_plugins")'], warnings: [] });
    expect(pagePluginLines(site([polymax]), engine).lines).toEqual(['On the web, index.html loads only uaudio_polymax']);
    expect(pagePluginLines(site([undeclared, polymax]), engine).lines).toEqual(['On the web, index.html loads the engine\'s default set and uaudio_polymax']);
    // A declared [] is taken as meant; a list the engine has none of is not.
    expect(pagePluginLines(site([none]), engine)).toEqual({ lines: ['On the web, none.html loads no plug-ins'], warnings: [] });
    const report = pagePluginLines(site([thirdParty]), engine);
    expect(report.lines).toEqual(['On the web, clingy.html loads no plug-ins']);
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toContain('com.evfd.vst3.clex');
    expect(report.warnings[0]).toContain('replaces the engine\'s default set');
  });

  it('meta goes first in the head, once', () => {
    const html = withEnginePlugins('<head></head>', ['a', 'b']);
    expect(html).toBe('<head>\n<meta name="luna-engine-plugins" content="a,b"></head>');
    expect(withEnginePlugins(html, ['c'])).toBe(html);
  });
});
