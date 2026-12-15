/**
 * The dev tools panel: a floating window with a status line, a Console tab
 * (`console-tab.ts`) and a Files tab (the actions in `files-actions.ts`, and the read-only shell
 * in `files-shell.ts`). Ported from LUNA Play Web's Engine Tools, without its theme and its
 * LUNA Play template actions.
 *
 * A floating window rather than a modal: there is no backdrop, so the Add On stays usable beside
 * it. It is built once and Close only hides it, so reopening finds the output, the shell's
 * directory and history, the tab, size and position as they were. It lives in a shadow root on
 * `document.body`, so the Add On's styles and the panel's don't mix.
 */
import type { DevToolsHost } from '../client/devtools';
import { buildConsoleTab } from './console-tab';
import { downloadWorkspaceDB, listOPFSFiles, resetFileSystem, type EngineModule } from './files-actions';
import { EngineShell, displayPath } from './files-shell';
import { buildPaneSplitter } from './pane-splitter';
import { PANEL_CSS, PANEL_STYLE } from './style';

type PanelTab = 'console' | 'files';

/** The shell keeps at most this many lines of output, as the Console does. */
const SHELL_OUTPUT_LIMIT_LINES = 2000;

/** How often the status line is read while the panel shows. */
const STATUS_INTERVAL_MS = 1000;

/** The panel, once built. */
let panelInstance: { show(): void } | undefined;

/** Show the panel for `host`, building it on first use. */
export function showPanel(host: DevToolsHost): void {
  if (typeof document === 'undefined') return;
  panelInstance ??= buildPanel(host);
  panelInstance.show();
}

const AUDIO_STATE = ['suspended', 'running', 'closed', 'interrupted'];

/** The status line's text: what is running and how it is doing. */
export function statusText(host: DevToolsHost): { text: string; ok: boolean } {
  const state = host.state();
  const parts = [`engine ${state}`];
  let ok = state === 'running';
  try {
    const audio = host.audio();
    const audioState = audio.contextState < 0 ? 'no context' : (AUDIO_STATE[audio.contextState] ?? String(audio.contextState));
    parts.push(`audio ${audioState}${audio.underruns ? `, ${audio.underruns} underruns` : ''}`);
    if (audio.contextState !== 1) ok = false;
  } catch {
    parts.push('audio ?');
  }
  const persist = host.persistStatus();
  parts.push(persist ? `storage ${persist.mode}` : 'storage off');
  parts.push(`SDK ${host.sdkVersion}`);
  parts.push(host.engineUrl);
  return { text: parts.join(' · '), ok };
}

function buildPanel(host: DevToolsHost): { show(): void } {
  const { text, mutedText, errorText, stroke, background } = PANEL_STYLE;
  const mod = (): EngineModule | undefined => host.module as EngineModule | undefined;

  const root = document.createElement('div');
  root.id = 'luna-devtools';
  const shadow = root.attachShadow({ mode: 'open' });
  const css = document.createElement('style');
  css.textContent = PANEL_CSS;
  shadow.append(css);

  // Placed by explicit left/top (set on first show) rather than centered: a centered panel would
  // re-center on every resize and grow both ways. resize:both needs the overflow:hidden.
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Dev tools');
  panel.setAttribute(
    'style',
    [
      'position:fixed',
      'z-index:2147483647',
      'box-shadow:0 2px 32px rgba(0,0,0,0.35)',
      `background:${background}`,
      `color:${text}`,
      `border:1px solid ${stroke}`,
      'border-radius:8px',
      'padding:14px 16px 16px',
      'width:min(720px, 90vw)',
      'height:min(720px, 90vh)',
      'min-width:min(420px, 100vw)',
      'min-height:min(360px, 100vh)',
      'max-width:100vw',
      'max-height:100vh',
      'resize:both',
      'display:flex',
      'flex-direction:column',
      'gap:10px',
      'overflow:hidden',
    ].join(';'),
  );

  // The header is the drag handle: the title and status line, with Close at the right.
  const headerRow = document.createElement('div');
  headerRow.setAttribute('style', 'display:flex;align-items:flex-start;justify-content:space-between;gap:16px;cursor:move;user-select:none;touch-action:none;');
  const heading = document.createElement('div');
  heading.setAttribute('style', 'flex:1 1 auto;min-width:0;');
  const title = document.createElement('div');
  title.textContent = 'Dev tools';
  title.setAttribute('style', 'font-size:14px;font-weight:600;');
  const status = document.createElement('div');
  status.setAttribute('style', `font-size:12px;color:${mutedText};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`);
  heading.append(title, status);
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '✕';
  close.title = 'Close';
  close.setAttribute('aria-label', 'Close');
  close.setAttribute('style', `flex:0 0 auto;width:24px;height:24px;padding:0;line-height:1;background:transparent;border:1px solid ${stroke};border-radius:4px;cursor:pointer;color:${mutedText};`);
  headerRow.append(heading, close);

  let statusTimer: ReturnType<typeof setInterval> | undefined;
  const readStatus = (): void => {
    const { text: line, ok } = statusText(host);
    status.textContent = line;
    status.title = line;
    status.style.color = ok ? mutedText : errorText;
  };
  const startStatus = (): void => {
    readStatus();
    statusTimer ??= setInterval(readStatus, STATUS_INTERVAL_MS);
  };
  const stopStatus = (): void => {
    if (statusTimer !== undefined) clearInterval(statusTimer);
    statusTimer = undefined;
  };

  // ── Files: actions and their result ────────────────────────────────────
  const smallButtonStyle = `padding:2px 8px;border-radius:4px;cursor:pointer;font-size:12px;background:transparent;border:1px solid ${stroke};`;
  const result = document.createElement('pre');
  result.setAttribute('style', `flex:1 1 0;min-height:48px;margin:0;overflow:auto;padding:8px;border:1px solid ${stroke};border-radius:4px;font-size:12px;white-space:pre-wrap;word-break:break-all;`);
  const showResult = (message: string, color = text): void => {
    result.textContent = message;
    result.style.color = color;
  };
  showResult('Nothing yet: the buttons above report here.', mutedText);

  const actions = document.createElement('div');
  actions.setAttribute('style', 'display:flex;flex-direction:column;gap:8px;');
  const buttons: HTMLButtonElement[] = [];
  /**
   * One action row: a button and what it does. While an action runs every button is disabled,
   * so a slow zip can't be started twice. An action may report progress.
   */
  const addAction = (label: string, description: string, busyMessage: string, run: () => Promise<string | undefined>): void => {
    const row = document.createElement('div');
    row.setAttribute('style', 'display:flex;align-items:baseline;gap:12px;');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('style', `flex:0 0 180px;padding:5px 10px;border-radius:4px;cursor:pointer;background:transparent;border:1px solid ${stroke};`);
    const note = document.createElement('div');
    note.textContent = description;
    note.setAttribute('style', `font-size:12px;color:${mutedText};`);
    button.addEventListener('click', () => {
      for (const b of buttons) b.disabled = true;
      showResult(busyMessage, mutedText);
      run()
        .then((message) => {
          if (message !== undefined) showResult(message);
        })
        .catch((error: unknown) => {
          showResult(`ERROR: ${error instanceof Error ? error.message : String(error)}`, errorText);
          console.warn(`Luna dev tools: ${label} failed`, error);
        })
        .finally(() => {
          for (const b of buttons) b.disabled = false;
        });
    });
    buttons.push(button);
    row.append(button, note);
    actions.append(row);
  };
  addAction('Download workspace.db', 'Save the live workspace database, zipped with its WAL file. Extract both to one folder before opening.', 'collecting the workspace database…', () =>
    downloadWorkspaceDB(mod()),
  );
  addAction('List OPFS files', "List everything the engine keeps in the browser's Origin Private File System. Works in a read-only tab too.", 'reading OPFS…', () => listOPFSFiles(mod()));
  addAction('Reset file system', 'Erase everything the engine keeps in this browser for this site, and reload with an empty file system. Asks first.', 'erasing stored files…', () =>
    resetFileSystem(
      mod(),
      (message) => window.confirm(message),
      () => window.location.reload(),
    ),
  );

  const resultHeader = document.createElement('div');
  resultHeader.setAttribute('style', 'display:flex;align-items:center;justify-content:space-between;');
  const resultLabel = document.createElement('div');
  resultLabel.textContent = 'Result';
  resultLabel.setAttribute('style', 'font-size:13px;font-weight:600;');
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy';
  copy.setAttribute('style', smallButtonStyle);
  copy.addEventListener('click', () => void navigator.clipboard?.writeText(result.textContent ?? ''));
  resultHeader.append(resultLabel, copy);

  // ── Files: the shell, output above and a prompt below ──────────────────
  const shell = new EngineShell(() => mod()?.FS);
  const shellClear = document.createElement('button');
  shellClear.type = 'button';
  shellClear.textContent = 'Clear';
  shellClear.setAttribute('style', smallButtonStyle);
  const shellOutput = document.createElement('pre');
  shellOutput.setAttribute('style', `flex:1 1 0;min-height:80px;margin:0;overflow:auto;padding:8px;border:1px solid ${stroke};border-radius:4px;font-size:12px;white-space:pre-wrap;word-break:break-all;`);
  // Each command's output goes in as one batch with a single scroll; old output is dropped past
  // SHELL_OUTPUT_LIMIT_LINES, oldest first, keeping the newest piece even when it alone is longer.
  const spanLines = new WeakMap<Element, number>();
  let shellLineCount = 0;
  const writeShell = (entries: { text: string; color: string }[]): void => {
    const batch = document.createDocumentFragment();
    for (const { text: message, color } of entries) {
      const span = document.createElement('span');
      span.textContent = `${message}\n`;
      span.style.color = color;
      const lines = message.split('\n').length;
      spanLines.set(span, lines);
      shellLineCount += lines;
      batch.append(span);
    }
    shellOutput.append(batch);
    while (shellLineCount > SHELL_OUTPUT_LIMIT_LINES && shellOutput.childElementCount > 1) {
      const oldest = shellOutput.firstElementChild;
      if (!oldest) break;
      shellLineCount -= spanLines.get(oldest) ?? 1;
      oldest.remove();
    }
    shellOutput.scrollTop = shellOutput.scrollHeight;
  };
  const clearShell = (): void => {
    shellOutput.replaceChildren();
    shellLineCount = 0;
  };
  writeShell([{ text: "Read-only shell over the engine's file system. Type help for the commands.", color: mutedText }]);

  const inputRow = document.createElement('div');
  inputRow.setAttribute('style', `display:flex;align-items:center;gap:8px;padding:4px 8px;border:1px solid ${stroke};border-radius:4px;font-family:ui-monospace,Menlo,monospace;font-size:12px;`);
  const prompt = document.createElement('span');
  prompt.setAttribute('style', `flex:0 0 auto;color:${mutedText};white-space:nowrap;`);
  const promptText = (): string => `${displayPath(shell.cwd)} $`;
  prompt.textContent = promptText();
  const input = document.createElement('input');
  input.type = 'text';
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.setAttribute('aria-label', 'Shell command');
  input.setAttribute('style', `flex:1 1 auto;min-width:0;border:none;outline:none;background:transparent;color:${text};font:inherit;padding:2px 0;`);
  inputRow.append(prompt, input);

  const shellHeader = document.createElement('div');
  shellHeader.setAttribute('style', 'display:flex;align-items:center;justify-content:space-between;');
  const shellLabel = document.createElement('div');
  shellLabel.textContent = 'Shell';
  shellLabel.setAttribute('style', 'font-size:13px;font-weight:600;');
  shellHeader.append(shellLabel, shellClear);

  const history: string[] = [];
  let historyIndex = 0;
  const runShellLine = (line: string): void => {
    const echo = { text: `${promptText()} ${line}`, color: mutedText };
    if (line.trim() !== '' && history[history.length - 1] !== line) history.push(line);
    historyIndex = history.length;
    const lines = shell.run(line);
    if (lines === 'clear') clearShell();
    else writeShell([echo, ...lines.map((out) => ({ text: out.text, color: out.isError ? errorText : text }))]);
    prompt.textContent = promptText();
  };
  shellClear.addEventListener('click', () => {
    clearShell();
    input.focus();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      // Kept from moving focus: in the input, Tab completes.
      e.preventDefault();
      const completion = shell.complete(input.value, input.selectionStart ?? input.value.length);
      input.value = completion.line;
      input.setSelectionRange(completion.cursor, completion.cursor);
      if (completion.candidates.length > 0) {
        writeShell([
          { text: `${promptText()} ${input.value}`, color: mutedText },
          { text: completion.candidates.join('    '), color: text },
        ]);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const line = input.value;
      input.value = '';
      runShellLine(line);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      historyIndex = Math.max(0, Math.min(history.length, historyIndex + (e.key === 'ArrowUp' ? -1 : 1)));
      input.value = history[historyIndex] ?? '';
      input.setSelectionRange(input.value.length, input.value.length);
    }
  });
  // A click in the output that isn't the end of a selection puts the caret back in the input.
  shellOutput.addEventListener('mouseup', () => {
    if (window.getSelection()?.isCollapsed !== false) input.focus();
  });

  // ── Tabs ────────────────────────────────────────────────────────────────
  const consoleTab = buildConsoleTab(host, PANEL_STYLE);
  close.addEventListener('click', () => {
    panel.style.display = 'none';
    stopStatus();
    // After hiding: stop() adds any queued output, which costs no layout now.
    consoleTab.stop();
  });
  // Keys pressed in the panel must not reach the Add On, which may bind shortcuts on document
  // (Space to play, Cmd+Z), and the panel's fields need them.
  for (const type of ['keydown', 'keyup', 'keypress'] as const) {
    panel.addEventListener(type, (e) => e.stopPropagation());
  }

  // Dragged by its header. The pointer is captured so a fast drag can't outrun it, and the panel
  // stays where it can be grabbed again.
  const DRAG_KEEP_VISIBLE = 48;
  const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(value, max));
  headerRow.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || close.contains(e.target as Node)) return;
    e.preventDefault();
    const rect = panel.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;
    const minLeft = DRAG_KEEP_VISIBLE - rect.width;
    const maxLeft = window.innerWidth - DRAG_KEEP_VISIBLE;
    const maxTop = window.innerHeight - headerRow.offsetTop - headerRow.offsetHeight;
    const move = (m: PointerEvent): void => {
      panel.style.left = `${clamp(m.clientX - offsetX, minLeft, maxLeft)}px`;
      panel.style.top = `${clamp(m.clientY - offsetY, 0, maxTop)}px`;
    };
    const end = (): void => {
      headerRow.removeEventListener('pointermove', move);
      headerRow.removeEventListener('lostpointercapture', end);
    };
    headerRow.setPointerCapture(e.pointerId);
    headerRow.addEventListener('pointermove', move);
    headerRow.addEventListener('lostpointercapture', end);
  });

  const tabBar = document.createElement('div');
  tabBar.setAttribute('role', 'tablist');
  tabBar.setAttribute('style', `display:flex;gap:4px;margin-top:4px;border-bottom:1px solid ${stroke};`);
  const tabBodyStyle = 'flex:1 1 0;min-height:0;flex-direction:column;gap:10px;';
  consoleTab.body.setAttribute('style', tabBodyStyle);
  const filesBody = document.createElement('div');
  filesBody.setAttribute('style', tabBodyStyle);
  const filesSplitter = buildPaneSplitter(result, shellOutput, { label: 'result and shell', activeColor: text, idleColor: stroke, initialShare: 0.35 });
  filesBody.append(actions, resultHeader, result, filesSplitter, shellHeader, shellOutput, inputRow);

  const tabs: { id: PanelTab; button: HTMLButtonElement; body: HTMLDivElement }[] = [];
  let currentTab: PanelTab = 'console';
  const selectTab = (id: PanelTab): void => {
    currentTab = id;
    for (const tab of tabs) {
      const selected = tab.id === id;
      tab.button.setAttribute('aria-selected', String(selected));
      tab.button.style.color = selected ? text : mutedText;
      tab.button.style.borderBottomColor = selected ? text : 'transparent';
      tab.body.style.display = selected ? 'flex' : 'none';
    }
    if (id === 'files') input.focus();
    if (id === 'console') consoleTab.focus();
  };
  for (const [id, label, body] of [
    ['console', 'Console', consoleTab.body],
    ['files', 'Files', filesBody],
  ] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('role', 'tab');
    button.setAttribute('style', 'padding:6px 12px;margin-bottom:-1px;cursor:pointer;font-size:13px;font-weight:600;background:transparent;border:none;border-bottom:2px solid transparent;');
    button.addEventListener('click', () => selectTab(id));
    tabBar.append(button);
    tabs.push({ id, button, body });
  }

  panel.append(headerRow, tabBar, consoleTab.body, filesBody);
  panel.style.display = 'none';
  shadow.append(panel);
  document.body.append(root);

  let placed = false;
  return {
    show: () => {
      // An Add On that rebuilds its body (innerHTML, a framework's root) takes the panel with it.
      if (!root.isConnected) document.body.append(root);
      panel.style.display = 'flex';
      startStatus();
      consoleTab.start();
      // Centered on first show, once it has a size; later shows leave it where it was put.
      if (!placed) {
        placed = true;
        panel.style.left = `${Math.max(0, (window.innerWidth - panel.offsetWidth) / 2)}px`;
        panel.style.top = `${Math.max(0, (window.innerHeight - panel.offsetHeight) / 2)}px`;
      }
      selectTab(currentTab);
    },
  };
}

