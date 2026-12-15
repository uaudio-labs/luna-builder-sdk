// @vitest-environment jsdom
/**
 * The site store (SUB-833): an ejected page names its site in `<meta name="luna-engine-store">`,
 * `Luna.connect()` reads it, and the loader hands it to the engine as `UAPersistStore`, so the
 * engine persists to that site's own OPFS store and tabs of different sites each save.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { bootWasmEngine, resetWasmBoot, type BootOptions, type WasmHooks, type WasmModule } from '../../src/engine/loader';
import { Luna } from '../../src/index';
import { engineStoreId, engineStoreMeta, withEngineStore } from '../../cli/eject-wasm';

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

afterEach(() => {
  resetWasmBoot();
  document.head.innerHTML = '';
});

describe('the site store', () => {
  it('is passed to the engine as UAPersistStore, and left out when there is none', async () => {
    const seen: Record<string, unknown>[] = [];
    await bootWasmEngine({ ...recording(seen), store: 'com.example.site' });
    resetWasmBoot();
    await bootWasmEngine(recording(seen));
    expect(seen[0]!['UAPersistStore']).toBe('com.example.site');
    expect('UAPersistStore' in seen[1]!).toBe(false);
  });

  it("is read from the page's luna-engine-store meta by connect(), unless the wasm options name one", async () => {
    document.head.innerHTML = engineStoreMeta('com.example.site');
    expect(Luna.locationOptions().engineStore).toBe('com.example.site');
    const seen: Record<string, unknown>[] = [];
    await (await Luna.connect({ engine: 'wasm', wasm: recording(seen) })).close();
    resetWasmBoot();
    await (await Luna.connect({ engine: 'wasm', wasm: { ...recording(seen), store: 'other' } })).close();
    expect(seen.map((o) => o['UAPersistStore'])).toEqual(['com.example.site', 'other']);
  });

  it('is named from the manifest id: lower-cased, only safe characters, at most 128', () => {
    expect(engineStoreId('com.uaudio.StudioLo')).toBe('com.uaudio.studiolo');
    expect(engineStoreId('My Add On/2')).toBe('my-add-on-2');
    expect(engineStoreId('-.x')).toBe('x');
    expect(engineStoreId('a'.repeat(200))).toHaveLength(128);
    // Nothing usable left: a stable hash of the id instead.
    expect(engineStoreId('***')).toMatch(/^[0-9a-f]{32}$/);
    expect(engineStoreId('***')).toBe(engineStoreId('***'));
    for (const id of ['com.uaudio.StudioLo', 'My Add On/2', '***']) expect(engineStoreId(id)).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
  });

  it('is none for an empty meta, the shared store that "web_store": "shared" asks for', () => {
    document.head.innerHTML = engineStoreMeta('');
    expect(Luna.locationOptions().engineStore).toBeUndefined();
  });

  it('goes first in <head>, and a page that names a store keeps it', () => {
    expect(withEngineStore('<head></head>', 's')).toBe(`<head>\n${engineStoreMeta('s')}</head>`);
    const named = '<head><meta name="luna-engine-store" content="mine"></head>';
    expect(withEngineStore(named, 's')).toBe(named);
  });
});
