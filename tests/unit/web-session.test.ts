/**
 * The web session an ejected Add On asks for with `"web_session": "new"` (src/client/web-session.ts).
 * The wasm engine boots with no session (fact 36); these run against the mock, which models it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { Luna } from '../../src/index';
import { ensureWebSession, pageWebSession } from '../../src/client/web-session';

const uid = '0123456789abcdef0123456789abcdef';
const request = { mode: 'new' as const, packageUid: uid, name: 'Frosty Faders' };
const fresh = { ...request, mode: 'fresh' as const };

async function engineWithPosts() {
  const engine = new Luna.MockEngine();
  const port = engine.port();
  const posted: string[] = [];
  const post = port.post.bind(port);
  port.post = (path, data) => { posted.push(path); return post(path, data); };
  const luna = await Luna.connect({ port_: port });
  const logged: string[] = [];
  luna.log = (level, message) => { logged.push(`${level}: ${message}`); };
  return { engine, luna, posted, logged };
}

describe('ensureWebSession()', () => {
  it('creates the session in the Add On\'s package when none is open, named after the Add On', async () => {
    const { luna, posted } = await engineWithPosts();
    expect(await ensureWebSession(luna, request)).toBe('created');
    const session = luna.sessions.current();
    expect(session?.name.value).toBe('Frosty Faders');
    expect(session?.sessionPackageUid.value).toBe(uid);
    expect(posted).toContain('/sessions/new_session');
  });

  it('reopens the package on a reload instead of making another', async () => {
    const { engine, luna, posted } = await engineWithPosts();
    engine.addPackage(uid, { name: 'Frosty Faders' });
    await engine.settled();
    expect(await ensureWebSession(luna, request)).toBe('opened');
    expect(luna.sessions.current()?.sessionPackageUid.value).toBe(uid);
    expect(posted).not.toContain('/sessions/new_session');
  });

  it('with "fresh", replaces the package from an earlier visit with an empty session', async () => {
    const { engine, luna, posted } = await engineWithPosts();
    engine.addPackage(uid, { name: 'Frosty Faders' });
    await engine.settled();
    expect(await ensureWebSession(luna, fresh)).toBe('replaced');
    expect(posted.indexOf('/sessions/delete_session')).toBeLessThan(posted.indexOf('/sessions/new_session'));
    expect(posted).not.toContain('/sessions/open_session');
    expect(luna.sessions.current()?.sessionPackageUid.value).toBe(uid);
    expect((await luna.workspace.query()).filter((r) => r.uid === uid)).toHaveLength(1);
  });

  it('with "fresh" and no earlier visit, creates the session', async () => {
    const { luna, posted } = await engineWithPosts();
    expect(await ensureWebSession(luna, fresh)).toBe('created');
    expect(posted).not.toContain('/sessions/delete_session');
  });

  it('with "fresh", makes a session beside the old one when the old one cannot be deleted', async () => {
    const { engine, luna, logged } = await engineWithPosts();
    engine.addPackage(uid, { name: 'Frosty Faders' });
    await engine.settled();
    luna.sessions.deletePackage = () => Promise.reject(new Error('device.database_error'));
    expect(await ensureWebSession(luna, fresh)).toBe('created');
    expect(luna.sessions.current()?.sessionPackageUid.value).not.toBe(uid);
    expect(logged.some((l) => l.startsWith('warn: web session: could not delete the last "Frosty Faders"'))).toBe(true);
  });

  it('leaves an open session alone, "fresh" too', async () => {
    const { engine, luna, posted } = await engineWithPosts();
    engine.addSession('s1', { name: 'Already Open' });
    await engine.settled();
    expect(await ensureWebSession(luna, request)).toBe('present');
    expect(await ensureWebSession(luna, fresh)).toBe('present');
    expect(luna.sessions.current()?.name.value).toBe('Already Open');
    expect(posted).not.toContain('/sessions/new_session');
  });

  it('logs and carries on when the engine refuses, rather than failing connect()', async () => {
    const { luna, logged } = await engineWithPosts();
    luna.sessions.create = () => Promise.reject(new Error('disk full'));
    expect(await ensureWebSession(luna, request)).toBe('failed');
    expect(logged.some((l) => l.startsWith('warn: web session: could not open a session (disk full)'))).toBe(true);
  });
});

describe('pageWebSession()', () => {
  const original = (globalThis as { document?: unknown }).document;
  afterEach(() => {
    (globalThis as { document?: unknown }).document = original;
  });
  /** A document whose only meta is `attrs`. */
  function page(attrs: Record<string, string> | undefined): void {
    (globalThis as { document?: unknown }).document = {
      querySelector: (selector: string) => (attrs && selector === 'meta[name="luna-web-session"]' ? { getAttribute: (n: string) => attrs[n] ?? null } : null),
    };
  }

  it('reads what the eject wrote', () => {
    page({ content: 'new', 'data-package-uid': uid.toUpperCase(), 'data-name': 'Frosty Faders' });
    expect(pageWebSession()).toEqual(request);
    page({ content: 'fresh', 'data-package-uid': uid, 'data-name': 'Frosty Faders' });
    expect(pageWebSession()).toEqual(fresh);
  });

  it('asks for nothing without the meta, with another value, or with a bad package uid', () => {
    page(undefined);
    expect(pageWebSession()).toBeUndefined();
    page({ content: 'demo.luna', 'data-package-uid': uid });
    expect(pageWebSession()).toBeUndefined();
    page({ content: 'new', 'data-package-uid': 'not-a-uid' });
    expect(pageWebSession()).toBeUndefined();
  });

  it('names the session "Web Session" when the meta names none', () => {
    page({ content: 'new', 'data-package-uid': uid });
    expect(pageWebSession()?.name).toBe('Web Session');
  });
});
