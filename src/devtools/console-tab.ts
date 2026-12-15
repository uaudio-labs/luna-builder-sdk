/**
 * The dev tools' Console tab: raw requests to the wasm engine, its reply, and the engine's
 * output. Ported from LUNA Play Web's Engine Tools, which ported it from the engine's own page.
 */

import type { EngineOutputLine, DevToolsHost } from '../client/devtools';
import { buildPaneSplitter } from './pane-splitter';
import type { PanelStyle } from './style';

/** The server's method numbers, in the engine page's menu order. */
const METHODS: { label: string; value: number }[] = [
  { label: 'GET', value: 0 },
  { label: 'POST', value: 2 },
  { label: 'SET', value: 1 },
  { label: 'SUBSCRIBE', value: 3 },
  { label: 'UNSUBSCRIBE', value: 4 },
];

/** The output pane keeps at most this many lines, the same cap as the feed. */
const OUTPUT_LIMIT_LINES = 2000;

function formatTime(time: number): string {
  const date = new Date(time);
  const pad = (n: number, width = 2): string => String(n).padStart(width, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

/**
 * What a rejected raw() says. It rejects with an Error when the engine is down, and with
 * `{ error, data }` when the server answered with an error.
 */
function describeFailure(failure: unknown): string {
  if (failure instanceof Error) return `ERROR: ${failure.message}`;
  const { error, data } = (failure ?? {}) as { error?: unknown; data?: unknown };
  if (error === undefined) return `ERROR: ${String(failure)}`;
  return `ERROR: ${String(error)}${data !== undefined && data !== null ? `\n\n${JSON.stringify(data, null, 2)}` : ''}`;
}

/**
 * Build the tab. The panel keeps it for the life of the page, so reopening the
 * panel finds the reply, the output and the request history as they were. The
 * server output is only followed between start() and stop(), which the panel
 * calls as it is shown and closed: a closed panel does no output work at all.
 */
export function buildConsoleTab(host: DevToolsHost, style: PanelStyle): {
  body: HTMLDivElement;
  focus(): void;
  start(): void;
  stop(): void;
} {
  const { text, mutedText, errorText, stroke } = style;
  const fieldStyle = [
    `color:${text}`, 'background:transparent', `border:1px solid ${stroke}`, 'border-radius:4px',
    'font-family:monospace', 'font-size:12px', 'padding:5px 8px', 'outline:none',
  ];
  const smallButtonStyle = [
    'flex:0 0 auto', 'padding:2px 8px', 'border-radius:4px', 'cursor:pointer', 'font-size:12px',
    'font-family:inherit', `color:${text}`, 'background:transparent', `border:1px solid ${stroke}`,
  ].join(';');
  const paneStyle = [
    'flex:1 1 0', 'min-height:48px', 'margin:0', 'overflow:auto', 'padding:8px',
    `border:1px solid ${stroke}`, 'border-radius:4px',
    'font-size:12px', 'white-space:pre-wrap', 'word-break:break-all',
  ].join(';');
  const sectionHeader = (label: string, ...extras: HTMLElement[]): HTMLDivElement => {
    const row = document.createElement('div');
    row.setAttribute('style', 'display:flex;align-items:center;gap:8px;');
    const title = document.createElement('div');
    title.textContent = label;
    title.setAttribute('style', 'font-size:13px;font-weight:600;flex:1 1 auto;');
    row.append(title, ...extras);
    return row;
  };

  // ── Request form: method, path, Send; the JSON body under them ──────────
  const method = document.createElement('select');
  method.setAttribute('aria-label', 'Method');
  method.setAttribute('style', [...fieldStyle, 'flex:0 0 auto', 'cursor:pointer'].join(';'));
  for (const { label, value } of METHODS) {
    const option = document.createElement('option');
    option.textContent = label;
    option.value = String(value);
    method.append(option);
  }
  const path = document.createElement('input');
  path.type = 'text';
  path.value = '/';
  path.spellcheck = false;
  path.autocomplete = 'off';
  path.setAttribute('aria-label', 'UANet path');
  path.setAttribute('style', [...fieldStyle, 'flex:1 1 auto', 'min-width:0'].join(';'));
  const send = document.createElement('button');
  send.textContent = 'Send';
  send.setAttribute('style', [
    'flex:0 0 auto', 'padding:5px 14px', 'border-radius:4px', 'cursor:pointer', 'font-size:12px',
    'font-family:inherit', 'font-weight:600', `color:${text}`, 'background:transparent', `border:1px solid ${text}`,
  ].join(';'));
  const formRow = document.createElement('div');
  formRow.setAttribute('style', 'display:flex;gap:8px;align-items:stretch;');
  formRow.append(method, path, send);

  const body = document.createElement('textarea');
  body.rows = 2;
  body.spellcheck = false;
  body.placeholder = '{ "name": "value" }   — request body (JSON) for POST / SET; ⌘↩ sends';
  body.setAttribute('aria-label', 'Request body (JSON)');
  body.setAttribute('style', [...fieldStyle, 'resize:vertical', 'min-height:32px'].join(';'));

  // ── Reply ─────────────────────────────────────────────────────────────────
  const timing = document.createElement('span');
  timing.setAttribute('style', `font-size:12px;color:${mutedText};font-family:monospace;`);
  const copy = document.createElement('button');
  copy.textContent = 'Copy';
  copy.setAttribute('style', smallButtonStyle);
  const reply = document.createElement('pre');
  reply.setAttribute('style', paneStyle);
  const showReply = (message: string, color: string): void => {
    reply.textContent = message;
    reply.style.color = color;
  };
  showReply('No requests yet.', mutedText);
  copy.addEventListener('click', () => { void navigator.clipboard?.writeText(reply.textContent ?? ''); });

  // ── Server output ─────────────────────────────────────────────────────────
  const clear = document.createElement('button');
  clear.textContent = 'Clear';
  clear.setAttribute('style', smallButtonStyle);
  const output = document.createElement('pre');
  output.setAttribute('style', paneStyle);
  const outputEmpty = document.createElement('span');
  outputEmpty.textContent = 'Nothing yet: the engine’s output, its states and subscription updates appear here. Without ?debug=1 on the page they are kept only from the first time these tools opened.';
  outputEmpty.style.color = mutedText;
  const KIND_LABEL: Record<EngineOutputLine['kind'], string> = { print: '', error: 'err     ', state: 'state   ', update: 'update  ' };
  const KIND_COLOR: Record<EngineOutputLine['kind'], string> = { print: text, error: errorText, state: mutedText, update: text };

  // Lines are queued and added once per animation frame, never one at a
  // time. A line can arrive from a blocking call on the engine's daemon thread
  // (an update for a path subscribed here comes through MAIN_THREAD_EM_ASM),
  // so the listener must only queue: any layout it caused would stall the
  // engine, once per update. The scroll position is read once per batch.
  let queued: EngineOutputLine[] = [];
  let frame: number | undefined;
  const flush = (): void => {
    frame = undefined;
    if (queued.length === 0) return;
    const lines = queued.length > OUTPUT_LIMIT_LINES ? queued.slice(-OUTPUT_LIMIT_LINES) : queued;
    queued = [];
    // Follow the tail only when already at it, so reading back is not
    // yanked down by the next batch.
    const atBottom = output.scrollHeight - output.scrollTop - output.clientHeight < 4;
    outputEmpty.remove();
    const batch = document.createDocumentFragment();
    for (const line of lines) {
      const span = document.createElement('span');
      span.textContent = `${formatTime(line.time)}  ${KIND_LABEL[line.kind]}${line.text}\n`;
      span.style.color = KIND_COLOR[line.kind];
      batch.append(span);
    }
    output.append(batch);
    while (output.childElementCount > OUTPUT_LIMIT_LINES) output.firstElementChild?.remove();
    if (atBottom) output.scrollTop = output.scrollHeight;
  };
  // The newest line queued so far. The feed hands back the same line objects
  // on every lines() call, so on the next start() this finds where the pane
  // left off; Clear leaves it alone, so a cleared pane does not refill.
  let lastQueued: EngineOutputLine | undefined;
  const enqueue = (line: EngineOutputLine): void => {
    queued.push(line);
    lastQueued = line;
    frame ??= requestAnimationFrame(flush);
  };
  clear.addEventListener('click', () => {
    queued = [];
    output.replaceChildren(outputEmpty);
  });

  const splitter = buildPaneSplitter(reply, output, {
    label: 'reply and engine output', activeColor: text, idleColor: stroke,
  });

  const feed = host.output;
  output.append(outputEmpty);
  let unlisten: (() => void) | undefined;
  const start = (): void => {
    if (unlisten) return;
    // Catch up on what arrived while closed (or since boot, the first time),
    // then follow live lines.
    const buffered = feed.lines();
    const resumeAt = lastQueued ? buffered.indexOf(lastQueued) : -1;
    if (lastQueued && resumeAt < 0) {
      // The feed is capped too: the line the pane stopped at has aged out,
      // so something between it and the oldest buffered line was lost.
      // Queued directly, not through enqueue(): the marker is not in the
      // feed, so it must not become the line the next start() looks for.
      queued.push({ kind: 'state', text: '… older output dropped while the panel was closed', time: Date.now() });
      frame ??= requestAnimationFrame(flush);
    }
    for (const line of buffered.slice(resumeAt + 1)) enqueue(line);
    unlisten = feed.listen(enqueue);
  };
  const stop = (): void => {
    unlisten?.();
    unlisten = undefined;
    // Whatever is queued is added now, while the panel is hidden and adding
    // costs no layout, so the next start() resumes after it.
    if (frame !== undefined) cancelAnimationFrame(frame);
    flush();
  };

  // ── Sending ───────────────────────────────────────────────────────────────
  // Requests are numbered so a slow reply that lands after a newer request
  // cannot overwrite the newer one's reply.
  let latest = 0;
  const history: string[] = [];
  let historyIndex = 0;
  const sendRequest = (): void => {
    const methodValue = Number(method.value);
    const pathValue = path.value.trim() || '/';
    const bodyValue = body.value.trim();
    if (history[history.length - 1] !== pathValue) history.push(pathValue);
    historyIndex = history.length;

    const request = ++latest;
    const label = METHODS.find(m => m.value === methodValue)?.label ?? String(methodValue);
    const t0 = performance.now();
    timing.textContent = `${label} …`;
    showReply('…', mutedText);
    host.raw(methodValue, pathValue, bodyValue)
      .then((data) => {
        if (request !== latest) return;
        showReply(typeof data === 'string' ? data : JSON.stringify(data, null, 2), text);
      })
      .catch((failure: unknown) => {
        if (request !== latest) return;
        showReply(describeFailure(failure), errorText);
      })
      .finally(() => {
        if (request === latest) timing.textContent = `${label} · ${Math.round(performance.now() - t0)} ms`;
      });
  };
  send.addEventListener('click', sendRequest);
  path.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      sendRequest();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      historyIndex = Math.max(0, Math.min(history.length, historyIndex + (e.key === 'ArrowUp' ? -1 : 1)));
      path.value = history[historyIndex] ?? '';
      path.setSelectionRange(path.value.length, path.value.length);
    }
  });
  body.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      sendRequest();
    }
  });

  const tab = document.createElement('div');
  tab.append(
    formRow, body,
    sectionHeader('Reply', timing, copy), reply,
    splitter,
    sectionHeader('Engine output', clear), output,
  );
  return { body: tab, focus: () => { path.focus(); }, start, stop };
}
