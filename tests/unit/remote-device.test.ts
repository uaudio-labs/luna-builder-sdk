// @vitest-environment jsdom
/**
 * A page LUNA opened in a browser on another device (`?target=remote`): no webview bridge, and
 * LUNA's dialogs would open on the computer, out of the user's sight. What needs the bridge or
 * a dialog refuses at once; the engine, `/gui` lists and the bridge-free fallbacks work.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';
import { resetSecretsForTests } from '../../src/client/secrets';

const REMOTE = '/index.html?host=dougs-mac.local&port=50123&target=remote&device=device-1';

async function connected() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { tracks: ['Vocal'], name: 'Demo', packageUid: 'pkg_abc' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  await luna.session();
  return { engine, luna };
}

const posts = (engine: Luna.MockEngine) => engine.requests.filter((r) => r.verb === 'post').map((r) => r.path);

beforeEach(() => {
  window.history.replaceState(null, '', REMOTE);
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
  resetSecretsForTests();
});

describe('a page on another device', () => {
  it('knows it is remote from the URL', () => {
    expect(Luna.addOnTarget()).toBe('remote');
    expect(Luna.hasNativeBridge()).toBe(false);
  });

  it('keeps no secrets, rather than page memory that would look stored', async () => {
    const { luna } = await connected();
    expect(luna.secrets.storage).toBe('none');
    await expect(luna.secrets.set('openai.api_key', 'sk-123')).rejects.toBeInstanceOf(Luna.Unsupported);
    await expect(luna.secrets.get('openai.api_key')).rejects.toBeInstanceOf(Luna.Unsupported);
    await expect(luna.secrets.delete('openai.api_key')).rejects.toBeInstanceOf(Luna.Unsupported);
    // A bad name is still a bad name.
    expect(() => luna.secrets.get('no spaces')).toThrow(Luna.Error);

    window.history.replaceState(null, '', '/');
    expect(luna.secrets.storage).toBe('memory');
  });

  it('refuses the dialogs, the folder prompt and served files without asking LUNA', async () => {
    const { engine, luna } = await connected();
    for (const call of [
      () => luna.gui.chooseFiles(),
      () => luna.gui.chooseFolders(),
      () => luna.gui.chooseSavePath(),
      () => luna.gui.addBlessedFolder('/Users/me/Samples'),
      () => luna.gui.serveMediaFile('com.example.add-on', '/Users/me/Samples/kick.wav'),
    ]) {
      const error = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Luna.Unsupported);
      expect((error as Luna.Error).code).toBe('unsupported');
    }
    await engine.settled();
    expect(posts(engine)).toEqual([]);
  });

  it('still lists blessed folders and drives LUNA', async () => {
    const { engine, luna } = await connected();
    const error = await luna.gui.listFiles('/Users/me/Samples').catch((e: unknown) => e);
    // The mock has blessed nothing: LUNA's own refusal, not the SDK's.
    expect((error as Luna.Error).code).toBe('uasrv.not_permitted');
    await luna.gui.setPage('mixer');
    await engine.settled();
    expect(posts(engine).some((p) => p.endsWith('/list_files'))).toBe(true);
  });

  it('takes drops as HTML drops, not paths', () => {
    expect(Luna.canDropPaths()).toBe(false);
    expect(() => Luna.onPathDrop(() => undefined)).toThrow(Luna.Unsupported);
  });

  it('binds LUNA’s keys itself, since no LUNA window gets them', async () => {
    const { engine, luna } = await connected();
    const binding = Luna.bindShortcuts(luna, { platform: 'mac' });
    try {
      expect(binding.installed).toBe(true);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', metaKey: true, bubbles: true, cancelable: true }));
      await engine.settled();
      await luna.settled();
      expect(posts(engine).some((p) => p.endsWith('/undo'))).toBe(true);
    } finally {
      binding.dispose();
    }
  });
});
