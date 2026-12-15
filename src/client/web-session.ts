/**
 * @hidden The session an ejected Add On asks for on the web. The wasm engine boots with no session
 * (fact 36), so an Add On that needs one waits forever. An Add On opts in with `"web_session": "new"`
 * (or `"fresh"`) in its manifest; `ua-builder eject-wasm` writes that into each page as a meta tag
 * ({@link pageWebSession}), and `Luna.connect()` calls {@link ensureWebSession} on the wasm engine
 * before it resolves, so the Add On sees the session from its first read.
 */
import type { Client } from './client';

/**
 * @hidden What a page asks for: an empty session in the package `packageUid`, named `name`.
 * `'new'` makes it on the first visit and reopens it on every later one; `'fresh'` replaces it
 * with an empty one on every visit.
 */
export interface WebSessionRequest {
  mode: 'new' | 'fresh';
  /** 32 hex digits, fixed per Add On, so a reload reopens the same package instead of making another. */
  packageUid: string;
  name: string;
}

/** The meta `ua-builder eject-wasm` writes: `<meta name="luna-web-session" content="new" data-package-uid="…" data-name="…">` (or `content="fresh"`). */
export const WEB_SESSION_META = 'luna-web-session';

type Doc = { querySelector?: (selector: string) => { getAttribute(name: string): string | null } | null };

/** @hidden The request in the page's {@link WEB_SESSION_META} meta, if it has a valid one. */
export function pageWebSession(): WebSessionRequest | undefined {
  const doc = (globalThis as { document?: Doc }).document;
  const meta = doc?.querySelector?.(`meta[name="${WEB_SESSION_META}"]`);
  const mode = meta?.getAttribute('content');
  if (!meta || (mode !== 'new' && mode !== 'fresh')) return undefined;
  const packageUid = (meta.getAttribute('data-package-uid') ?? '').replaceAll('-', '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(packageUid)) return undefined;
  const name = meta.getAttribute('data-name')?.trim() || 'Web Session';
  return { mode, packageUid, name };
}

/**
 * @hidden Makes sure `client` has a session open. When none is, and the workspace lists the
 * package `request.packageUid` (an earlier visit, fact 277), `'new'` reopens it and `'fresh'`
 * deletes it (fact 278) and makes it again, empty; with no such package both make it. Never
 * throws: a failure is logged and the Add On carries on without a session, as it would without
 * the meta. Answers what it did.
 */
export async function ensureWebSession(client: Client, request: WebSessionRequest): Promise<'present' | 'opened' | 'replaced' | 'created' | 'failed'> {
  try {
    await client.sessions.ready();
    if (client.sessions.current()) return 'present';
    let listed = false;
    try {
      listed = (await client.workspace.query()).some((row) => row.uid.replaceAll('-', '').toLowerCase() === request.packageUid && row.online);
    } catch (err) {
      client.log('debug', `web session: could not query the workspace (${(err as Error).message}); creating the session`);
    }
    if (listed && request.mode === 'new') {
      try {
        await client.sessions.open(request.packageUid);
        return 'opened';
      } catch (err) {
        client.log('warn', `web session: could not reopen "${request.name}" (${(err as Error).message}); creating a new one`);
        await client.sessions.create({ name: request.name });
        return 'created';
      }
    }
    if (listed) {
      try {
        await client.sessions.deletePackage(request.packageUid);
      } catch (err) {
        // The old package is still there, so a new one cannot take its uid.
        client.log('warn', `web session: could not delete the last "${request.name}" (${(err as Error).message}); creating a new one beside it`);
        await client.sessions.create({ name: request.name });
        return 'created';
      }
      await client.sessions.create({ name: request.name, sessionPackageUid: request.packageUid });
      return 'replaced';
    }
    await client.sessions.create({ name: request.name, sessionPackageUid: request.packageUid });
    return 'created';
  } catch (err) {
    client.log('warn', `web session: could not open a session (${(err as Error).message})`);
    return 'failed';
  }
}
