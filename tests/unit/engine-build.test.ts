/** Which files of a local wasm engine build a page needs: build.json's `files` list, else the old by-name rule. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { engineFiles, engineIdOf, enginePluginIds, listsFiles } from '../../cli/engine-build';
import { fakeEngine, listingEngine, removeTemps } from '../helpers/cli';

afterEach(removeTemps);

const paths = (dir: string): string[] => engineFiles(dir).map((f) => f.path);
/** Rewrites `dir`'s build.json with `fields` replacing its own. */
const editBuild = (dir: string, fields: Record<string, unknown>): void => {
  const build = JSON.parse(readFileSync(join(dir, 'build.json'), 'utf8')) as Record<string, unknown>;
  writeFileSync(join(dir, 'build.json'), JSON.stringify({ ...build, ...fields }));
};

describe('engineFiles', () => {
  it('takes build.json and the files it lists, including one outside plugins/, and nothing else', () => {
    const dir = listingEngine({ 'luna-engine.worker.js': '// worker' });
    // In the build folder but not listed: left behind like the test harness.
    mkdirSync(join(dir, 'plugins', 'uaudio_unlisted'), { recursive: true });
    writeFileSync(join(dir, 'plugins', 'uaudio_unlisted', 'plugin.wasm'), 'u');
    expect(listsFiles(dir)).toBe(true);
    expect(paths(dir)).toEqual(['build.json', 'luna-engine.js', 'luna-engine.wasm', 'luna-engine.worker.js', 'plugins/uaudio_luna_channel.lunacomponent/plugin.wasm']);
  });

  it('takes the engine, build.json and plugins/ by name for a build.json that lists no files', () => {
    const dir = fakeEngine();
    writeFileSync(join(dir, 'luna-engine.worker.js'), '// worker');
    expect(listsFiles(dir)).toBe(false);
    expect(paths(dir)).toEqual(['luna-engine.js', 'luna-engine.wasm', 'build.json', 'plugins/uaudio_luna_channel.lunacomponent/plugin.wasm']);
  });

  it('accepts a list that names build.json itself', () => {
    const dir = listingEngine();
    editBuild(dir, { files: ['build.json', 'luna-engine.js', 'luna-engine.wasm'] });
    expect(paths(dir)).toEqual(['build.json', 'luna-engine.js', 'luna-engine.wasm']);
  });

  it.each([
    ['not a list', 'luna-engine.js', /is not a list of paths/],
    ['not paths', ['luna-engine.js', 'luna-engine.wasm', 7], /is not a list of paths/],
    ['a file the build lacks', ['luna-engine.js', 'luna-engine.wasm', 'luna-engine.worker.js'], /lists luna-engine\.worker\.js, which the build does not have/],
    ['a folder', ['luna-engine.js', 'luna-engine.wasm', 'plugins'], /lists plugins, which the build does not have/],
    ['a path out of the folder', ['luna-engine.js', 'luna-engine.wasm', '../serve.py'], /"\.\.\/serve\.py" is not a path inside the folder/],
    ['an absolute path', ['luna-engine.js', 'luna-engine.wasm', '/etc/hosts'], /"\/etc\/hosts" is not a path inside the folder/],
    ['a backslash path', ['luna-engine.js', 'luna-engine.wasm', 'plugins\\x'], /is not a path inside the folder/],
    ['the manifest', ['luna-engine.js', 'luna-engine.wasm', 'files.json'], /lists files\.json, the manifest/],
    ['no engine wasm', ['luna-engine.js'], /leaves out luna-engine\.wasm, which the engine starts from/],
  ])('refuses a files list with %s', (_name, files, message) => {
    const dir = listingEngine();
    writeFileSync(join(dir, 'files.json'), '{}');
    editBuild(dir, { files });
    expect(() => engineFiles(dir)).toThrow(message);
  });
});

describe('enginePluginIds', () => {
  it('names each plugins/<id>.lunacomponent folder once, sorted, and nothing when there is none', () => {
    expect(enginePluginIds([
      'luna-engine.js',
      'plugins/uaudio_qi_eq.lunacomponent/algo.bundle/Contents/Wasm/uaudio_qi_eq.wasm.so',
      'plugins/uaudio_gate.lunacomponent/algo.bundle/Contents/Wasm/uaudio_gate.wasm.so',
      'plugins/uaudio_gate.lunacomponent/other.bin',
      'plugins/not_a_bundle/x.wasm',
    ])).toEqual(['uaudio_gate', 'uaudio_qi_eq']);
    expect(enginePluginIds(engineFiles(fakeEngine()).map((f) => f.path))).toEqual(['uaudio_luna_channel']);
    expect(enginePluginIds(['luna-engine.js', 'luna-engine.wasm'])).toBeUndefined();
  });
});

describe('engineIdOf', () => {
  const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

  it('is the 12-digit SHA-256 of sorted "<path> <sha256>" lines, leaving out build.json', () => {
    const files = { 'luna-engine.wasm': sha('w'), 'build.json': sha('b'), 'luna-engine.js': sha('j') };
    const lines = `luna-engine.js ${sha('j')}\nluna-engine.wasm ${sha('w')}\n`;
    expect(engineIdOf(files)).toBe(sha(lines).slice(0, 12));
    expect(engineIdOf({ ...files, 'build.json': sha('other') })).toBe(engineIdOf(files));
  });

  it('changes when a path changes as much as when the bytes do', () => {
    const files = { 'luna-engine.js': sha('j'), 'luna-engine.wasm': sha('w') };
    expect(engineIdOf({ ...files, 'luna-engine.js': sha('j2') })).not.toBe(engineIdOf(files));
    expect(engineIdOf({ 'engine.js': sha('j'), 'luna-engine.wasm': sha('w') })).not.toBe(engineIdOf(files));
  });
});
