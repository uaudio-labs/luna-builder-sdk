/** `ua-builder probe` reads Chrome's DevToolsActivePort; on Windows the read can fail with EBUSY. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

let busy = 0;
vi.mock('node:fs', async (orig) => {
  const fs = await orig<typeof import('node:fs')>();
  return {
    ...fs,
    readFileSync: ((path: string, ...rest: unknown[]) => {
      if (String(path).endsWith('DevToolsActivePort') && busy > 0) {
        busy--;
        throw Object.assign(new Error(`EBUSY: resource busy or locked, open '${path}'`), { code: 'EBUSY' });
      }
      return (fs.readFileSync as (...a: unknown[]) => unknown)(path, ...rest);
    }) as typeof fs.readFileSync,
  };
});

const { devtoolsPort } = await import('../../cli/probe');
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('probe devtoolsPort', () => {
  it('retries while the port file is locked (EBUSY) instead of failing', async () => {
    const profile = mkdtempSync(join(tmpdir(), 'ua-probe-test-'));
    dirs.push(profile);
    writeFileSync(join(profile, 'DevToolsActivePort'), '45678\n/devtools/browser/x\n');
    busy = 2;
    await expect(devtoolsPort(profile, 5000)).resolves.toBe(45678);
    expect(busy).toBe(0);
  });
});
