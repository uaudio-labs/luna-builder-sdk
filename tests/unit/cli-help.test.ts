/** `ua-builder <command> --help` prints that command's usage and runs nothing (GitHub #37). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMMANDS, commandUsage, helpRequest, parseArgs, usage } from '../../cli/util';

const HIDDEN = ['eject-wasm', 'publish-engine', 'selftest'];

describe('ua-builder help', () => {
  it('knows every command the CLI dispatches', () => {
    const source = readFileSync(join(__dirname, '../../cli/index.ts'), 'utf8');
    const cases = [...source.matchAll(/case '([a-z-]+)':/g)].map((m) => m[1]!).filter((c) => c !== 'help' && !c.startsWith('-'));
    expect([...COMMANDS].sort()).toEqual(cases.sort());
  });

  it.each(COMMANDS.map((c) => [c]))('%s --help and -h print help instead of running', (command) => {
    for (const argv of [['--help'], ['-h'], ['.', '--help'], ['--help', 'my-dir'], ['--out', 'x.lunaaddon', '-h'], ['--source-maps', '-h'], ['--help=1']]) {
      const help = helpRequest(command, parseArgs(argv));
      expect(help, `${command} ${argv.join(' ')}`).toBeDefined();
      if (HIDDEN.includes(command)) expect(help).toBe(usage());
      else expect(help).toContain(`ua-builder ${command}`);
    }
  });

  it('shows only the asked-for command', () => {
    const pack = commandUsage('pack');
    expect(pack).toContain('ua-builder pack [dir] [--out Name.lunaaddon] [--source-maps]');
    expect(pack).not.toContain('ua-builder serve');
    // Wasm stays out of every help a user can reach.
    for (const c of COMMANDS) expect(commandUsage(c)).not.toMatch(/wasm|publish-engine|selftest/);
  });

  it('runs the command when help is not asked for', () => {
    expect(helpRequest('pack', parseArgs([]))).toBeUndefined();
    expect(helpRequest('pack', parseArgs(['dir', '--out', 'x.lunaaddon']))).toBeUndefined();
    expect(helpRequest(undefined, parseArgs(['--help']))).toBeUndefined();
    expect(helpRequest('bogus', parseArgs(['--help']))).toBeUndefined();
  });

  it('lists every public command in the general usage', () => {
    for (const c of COMMANDS.filter((c) => !HIDDEN.includes(c))) expect(usage()).toContain(`ua-builder ${c} `.trimEnd());
  });
});
