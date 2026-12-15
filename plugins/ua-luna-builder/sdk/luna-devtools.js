"use strict";
(() => {
  // src/client/devtools.ts
  var DEVTOOLS_HOST_VERSION = 1;

  // src/devtools/pane-splitter.ts
  var SHARE_MIN = 0.1;
  var SHARE_MAX = 0.9;
  var SHARE_STEP = 0.05;
  function buildPaneSplitter(top, bottom, options) {
    const { label, activeColor, idleColor } = options;
    const initialShare = options.initialShare ?? 0.5;
    let share = initialShare;
    const setShare = (next) => {
      share = Math.max(SHARE_MIN, Math.min(SHARE_MAX, next));
      top.style.flex = `${share} 1 0`;
      bottom.style.flex = `${1 - share} 1 0`;
    };
    const splitter = document.createElement("div");
    splitter.tabIndex = 0;
    splitter.setAttribute("role", "separator");
    splitter.setAttribute("aria-orientation", "horizontal");
    splitter.setAttribute("aria-label", `Resize the ${label} panes`);
    splitter.title = `Drag, or use \u2191/\u2193, to resize the ${label} panes; double-click to reset`;
    splitter.setAttribute("style", [
      "flex:0 0 auto",
      "height:10px",
      "margin:-6px 0",
      "cursor:row-resize",
      "touch-action:none",
      "display:flex",
      "align-items:center",
      "justify-content:center",
      "outline:none"
    ].join(";"));
    const grip = document.createElement("div");
    grip.setAttribute("style", `width:40px;height:3px;border-radius:2px;background:${idleColor};`);
    splitter.append(grip);
    splitter.addEventListener("focus", () => {
      grip.style.background = activeColor;
    });
    splitter.addEventListener("blur", () => {
      grip.style.background = idleColor;
    });
    splitter.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startY = e.clientY;
      const startTop = top.offsetHeight;
      const shared = top.offsetHeight + bottom.offsetHeight;
      const move = (m) => {
        setShare((startTop + m.clientY - startY) / shared);
      };
      const end = () => {
        splitter.removeEventListener("pointermove", move);
        splitter.removeEventListener("lostpointercapture", end);
        if (document.activeElement !== splitter) grip.style.background = idleColor;
      };
      grip.style.background = activeColor;
      splitter.setPointerCapture(e.pointerId);
      splitter.addEventListener("pointermove", move);
      splitter.addEventListener("lostpointercapture", end);
    });
    splitter.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      setShare(share + (e.key === "ArrowUp" ? -SHARE_STEP : SHARE_STEP));
    });
    splitter.addEventListener("dblclick", () => {
      setShare(initialShare);
    });
    setShare(initialShare);
    return splitter;
  }

  // src/devtools/console-tab.ts
  var METHODS = [
    { label: "GET", value: 0 },
    { label: "POST", value: 2 },
    { label: "SET", value: 1 },
    { label: "SUBSCRIBE", value: 3 },
    { label: "UNSUBSCRIBE", value: 4 }
  ];
  var OUTPUT_LIMIT_LINES = 2e3;
  function formatTime(time) {
    const date = new Date(time);
    const pad = (n, width = 2) => String(n).padStart(width, "0");
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
  }
  function describeFailure(failure) {
    if (failure instanceof Error) return `ERROR: ${failure.message}`;
    const { error, data } = failure ?? {};
    if (error === void 0) return `ERROR: ${String(failure)}`;
    return `ERROR: ${String(error)}${data !== void 0 && data !== null ? `

${JSON.stringify(data, null, 2)}` : ""}`;
  }
  function buildConsoleTab(host, style) {
    const { text, mutedText, errorText, stroke } = style;
    const fieldStyle = [
      `color:${text}`,
      "background:transparent",
      `border:1px solid ${stroke}`,
      "border-radius:4px",
      "font-family:monospace",
      "font-size:12px",
      "padding:5px 8px",
      "outline:none"
    ];
    const smallButtonStyle = [
      "flex:0 0 auto",
      "padding:2px 8px",
      "border-radius:4px",
      "cursor:pointer",
      "font-size:12px",
      "font-family:inherit",
      `color:${text}`,
      "background:transparent",
      `border:1px solid ${stroke}`
    ].join(";");
    const paneStyle = [
      "flex:1 1 0",
      "min-height:48px",
      "margin:0",
      "overflow:auto",
      "padding:8px",
      `border:1px solid ${stroke}`,
      "border-radius:4px",
      "font-size:12px",
      "white-space:pre-wrap",
      "word-break:break-all"
    ].join(";");
    const sectionHeader = (label, ...extras) => {
      const row = document.createElement("div");
      row.setAttribute("style", "display:flex;align-items:center;gap:8px;");
      const title = document.createElement("div");
      title.textContent = label;
      title.setAttribute("style", "font-size:13px;font-weight:600;flex:1 1 auto;");
      row.append(title, ...extras);
      return row;
    };
    const method = document.createElement("select");
    method.setAttribute("aria-label", "Method");
    method.setAttribute("style", [...fieldStyle, "flex:0 0 auto", "cursor:pointer"].join(";"));
    for (const { label, value } of METHODS) {
      const option = document.createElement("option");
      option.textContent = label;
      option.value = String(value);
      method.append(option);
    }
    const path = document.createElement("input");
    path.type = "text";
    path.value = "/";
    path.spellcheck = false;
    path.autocomplete = "off";
    path.setAttribute("aria-label", "UANet path");
    path.setAttribute("style", [...fieldStyle, "flex:1 1 auto", "min-width:0"].join(";"));
    const send = document.createElement("button");
    send.textContent = "Send";
    send.setAttribute("style", [
      "flex:0 0 auto",
      "padding:5px 14px",
      "border-radius:4px",
      "cursor:pointer",
      "font-size:12px",
      "font-family:inherit",
      "font-weight:600",
      `color:${text}`,
      "background:transparent",
      `border:1px solid ${text}`
    ].join(";"));
    const formRow = document.createElement("div");
    formRow.setAttribute("style", "display:flex;gap:8px;align-items:stretch;");
    formRow.append(method, path, send);
    const body = document.createElement("textarea");
    body.rows = 2;
    body.spellcheck = false;
    body.placeholder = '{ "name": "value" }   \u2014 request body (JSON) for POST / SET; \u2318\u21A9 sends';
    body.setAttribute("aria-label", "Request body (JSON)");
    body.setAttribute("style", [...fieldStyle, "resize:vertical", "min-height:32px"].join(";"));
    const timing = document.createElement("span");
    timing.setAttribute("style", `font-size:12px;color:${mutedText};font-family:monospace;`);
    const copy = document.createElement("button");
    copy.textContent = "Copy";
    copy.setAttribute("style", smallButtonStyle);
    const reply = document.createElement("pre");
    reply.setAttribute("style", paneStyle);
    const showReply = (message, color) => {
      reply.textContent = message;
      reply.style.color = color;
    };
    showReply("No requests yet.", mutedText);
    copy.addEventListener("click", () => {
      void navigator.clipboard?.writeText(reply.textContent ?? "");
    });
    const clear = document.createElement("button");
    clear.textContent = "Clear";
    clear.setAttribute("style", smallButtonStyle);
    const output = document.createElement("pre");
    output.setAttribute("style", paneStyle);
    const outputEmpty = document.createElement("span");
    outputEmpty.textContent = "Nothing yet: the engine\u2019s output, its states and subscription updates appear here. Without ?debug=1 on the page they are kept only from the first time these tools opened.";
    outputEmpty.style.color = mutedText;
    const KIND_LABEL = { print: "", error: "err     ", state: "state   ", update: "update  " };
    const KIND_COLOR = { print: text, error: errorText, state: mutedText, update: text };
    let queued = [];
    let frame;
    const flush = () => {
      frame = void 0;
      if (queued.length === 0) return;
      const lines = queued.length > OUTPUT_LIMIT_LINES ? queued.slice(-OUTPUT_LIMIT_LINES) : queued;
      queued = [];
      const atBottom = output.scrollHeight - output.scrollTop - output.clientHeight < 4;
      outputEmpty.remove();
      const batch = document.createDocumentFragment();
      for (const line of lines) {
        const span = document.createElement("span");
        span.textContent = `${formatTime(line.time)}  ${KIND_LABEL[line.kind]}${line.text}
`;
        span.style.color = KIND_COLOR[line.kind];
        batch.append(span);
      }
      output.append(batch);
      while (output.childElementCount > OUTPUT_LIMIT_LINES) output.firstElementChild?.remove();
      if (atBottom) output.scrollTop = output.scrollHeight;
    };
    let lastQueued;
    const enqueue = (line) => {
      queued.push(line);
      lastQueued = line;
      frame ??= requestAnimationFrame(flush);
    };
    clear.addEventListener("click", () => {
      queued = [];
      output.replaceChildren(outputEmpty);
    });
    const splitter = buildPaneSplitter(reply, output, {
      label: "reply and engine output",
      activeColor: text,
      idleColor: stroke
    });
    const feed = host.output;
    output.append(outputEmpty);
    let unlisten;
    const start = () => {
      if (unlisten) return;
      const buffered = feed.lines();
      const resumeAt = lastQueued ? buffered.indexOf(lastQueued) : -1;
      if (lastQueued && resumeAt < 0) {
        queued.push({ kind: "state", text: "\u2026 older output dropped while the panel was closed", time: Date.now() });
        frame ??= requestAnimationFrame(flush);
      }
      for (const line of buffered.slice(resumeAt + 1)) enqueue(line);
      unlisten = feed.listen(enqueue);
    };
    const stop = () => {
      unlisten?.();
      unlisten = void 0;
      if (frame !== void 0) cancelAnimationFrame(frame);
      flush();
    };
    let latest = 0;
    const history = [];
    let historyIndex = 0;
    const sendRequest = () => {
      const methodValue = Number(method.value);
      const pathValue = path.value.trim() || "/";
      const bodyValue = body.value.trim();
      if (history[history.length - 1] !== pathValue) history.push(pathValue);
      historyIndex = history.length;
      const request = ++latest;
      const label = METHODS.find((m) => m.value === methodValue)?.label ?? String(methodValue);
      const t0 = performance.now();
      timing.textContent = `${label} \u2026`;
      showReply("\u2026", mutedText);
      host.raw(methodValue, pathValue, bodyValue).then((data) => {
        if (request !== latest) return;
        showReply(typeof data === "string" ? data : JSON.stringify(data, null, 2), text);
      }).catch((failure) => {
        if (request !== latest) return;
        showReply(describeFailure(failure), errorText);
      }).finally(() => {
        if (request === latest) timing.textContent = `${label} \xB7 ${Math.round(performance.now() - t0)} ms`;
      });
    };
    send.addEventListener("click", sendRequest);
    path.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        sendRequest();
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        historyIndex = Math.max(0, Math.min(history.length, historyIndex + (e.key === "ArrowUp" ? -1 : 1)));
        path.value = history[historyIndex] ?? "";
        path.setSelectionRange(path.value.length, path.value.length);
      }
    });
    body.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        sendRequest();
      }
    });
    const tab = document.createElement("div");
    tab.append(
      formRow,
      body,
      sectionHeader("Reply", timing, copy),
      reply,
      splitter,
      sectionHeader("Engine output", clear),
      output
    );
    return { body: tab, focus: () => {
      path.focus();
    }, start, stop };
  }

  // src/devtools/files-actions.ts
  var WORKSPACE_DB_DIR = "/home/web_user/Universal Audio/universal_audio";
  var WORKSPACE_DB_STAGE = "/tmp/workspace_db";
  function humanBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  async function downloadWorkspaceDB(mod) {
    const FS = mod?.FS;
    if (!FS || !mod?.UADownload) throw new Error("the engine file system is not available yet");
    const names = ["workspace.db", "workspace.db-wal"].filter((name) => FS.analyzePath(`${WORKSPACE_DB_DIR}/${name}`).exists);
    if (!names.includes("workspace.db")) throw new Error(`no workspace.db at ${WORKSPACE_DB_DIR}: has the engine booted?`);
    try {
      FS.mkdir(WORKSPACE_DB_STAGE);
    } catch {
    }
    try {
      const sizes = [];
      for (const name of names) {
        const data = FS.readFile(`${WORKSPACE_DB_DIR}/${name}`);
        FS.writeFile(`${WORKSPACE_DB_STAGE}/${name}`, data);
        sizes.push(`${name}  (${humanBytes(data.length)})`);
      }
      const zipped = await mod.UADownload.zipFolder(WORKSPACE_DB_STAGE);
      mod.UADownload.saveBlob(zipped.blob, "workspace_db.zip");
      return [
        "workspace_db.zip",
        "",
        `source     ${WORKSPACE_DB_DIR}`,
        ...sizes.map((size) => `packed     ${size}`),
        `archive    ${humanBytes(zipped.blob.size)}`,
        "",
        names.length === 1 ? "note: there was no workspace.db-wal: the .db is checkpointed and complete on its own" : "extract both files to one folder before opening: recent commits live in the WAL until a checkpoint, and SQLite replays it from beside the .db"
      ].join("\n");
    } finally {
      try {
        for (const name of FS.readdir(WORKSPACE_DB_STAGE)) {
          if (name !== "." && name !== "..") FS.unlink(`${WORKSPACE_DB_STAGE}/${name}`);
        }
        FS.rmdir(WORKSPACE_DB_STAGE);
      } catch {
      }
    }
  }
  async function listOPFSFiles(mod) {
    const persist = mod?.UAPersist;
    if (!persist?.list) throw new Error("this engine build has no UAPersist.list: it predates it, or was built without persistence");
    const result = await persist.list();
    const dir = `${persist.OPFS_DIR}/`;
    const pending = result.legacyPending && persist.LEGACY_OPFS_DIR ? `
${persist.LEGACY_OPFS_DIR}/ still exists: migration pending; the sessions stored there are copied here by the next writer tab's boot
` : "";
    if (result.entries.length === 0) return `OPFS ${dir} is empty${pending || ": nothing stored yet, or the store was erased."}`;
    const fileCount = result.entries.filter((entry) => !entry.path.endsWith("/")).length;
    const lines = result.entries.map((entry) => entry.path.endsWith("/") ? `${entry.path}  (empty dir)` : `${entry.path}  (${humanBytes(entry.bytes)})`);
    return `OPFS ${dir}: ${fileCount} file${fileCount === 1 ? "" : "s"}, ${humanBytes(result.bytes)} total
` + pending + "paths are relative to the store root, which mirrors /home/web_user\n\n" + lines.join("\n");
  }
  async function resetFileSystem(mod, confirm, reload) {
    const persist = mod?.UAPersist;
    if (!persist) throw new Error("this engine keeps nothing in the browser (no UAPersist)");
    if (persist.status().mode === "readonly") throw new Error("another tab holds the write lock: close it and retry");
    if (!confirm(
      "Erase everything the LUNA engine has stored in this browser for this site, and reload with an empty file system?\n\nAny session you have not downloaded will be lost."
    )) {
      return "reset cancelled";
    }
    await persist.erase();
    reload();
    return void 0;
  }

  // src/devtools/files-shell.ts
  var COMMANDS = ["cat", "cd", "clear", "du", "help", "ls", "pwd", "stat", "tree"];
  var SHELL_HOME = "/home/web_user";
  var CAT_LIMIT_BYTES = 64 * 1024;
  var TREE_LIMIT_ENTRIES = 2e3;
  var HELP = [
    "pwd                     print the working directory",
    "cd [dir]                change directory (no dir: ~, which is " + SHELL_HOME + ")",
    "ls [-l] [-a] [path\u2026]    list a directory; -l sizes and dates, -a dotfiles",
    "cat <file\u2026>             print a text file (first " + CAT_LIMIT_BYTES / 1024 + " KB)",
    "stat <path\u2026>            type, size and modification time",
    "tree [dir]              everything under a directory",
    "",
    "Paths take wildcards: * (any run of characters), ? (one character), [abc]",
    "[a-z] [!a] (one of / not one of). They match within one path segment and",
    "skip dotfiles unless the pattern starts with a dot: ls ~/*/*.db, cat 'a*' is",
    "the literal name a*. Tab on a pattern lists what it matches.",
    "du [path]               total size of a file or directory",
    "clear                   clear the output",
    "help                    this list",
    "",
    "Read-only: nothing here changes the filesystem. Quote paths with spaces",
    '("Universal Audio") or escape them (Universal\\ Audio). Tab completes commands',
    "and paths; \u2191/\u2193 recall history."
  ].join("\n");
  function humanBytes2(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  function formatTime2(mtime) {
    const date = mtime instanceof Date ? mtime : new Date(mtime);
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  var GLOB_CHARS = "*?[";
  var GLOB_LIMIT_PATHS = 5e3;
  function lex(line) {
    const words = [];
    let word = { value: "", active: [] };
    let inWord = false;
    let quote;
    const add = (ch, active) => {
      word.value += ch;
      word.active.push(active);
    };
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        if (ch === quote) quote = void 0;
        else if (ch === "\\" && quote === '"' && i + 1 < line.length) add(line[++i], false);
        else add(ch, false);
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        inWord = true;
      } else if (ch === "\\" && i + 1 < line.length) {
        add(line[++i], false);
        inWord = true;
      } else if (/\s/.test(ch)) {
        if (inWord) words.push(word);
        word = { value: "", active: [] };
        inWord = false;
      } else {
        add(ch, true);
        inWord = true;
      }
    }
    if (inWord) words.push(word);
    return words;
  }
  function isGlob(word) {
    return [...word.value].some((ch, i) => word.active[i] && GLOB_CHARS.includes(ch));
  }
  function segmentRegex(value, active) {
    let source = "";
    let wild = false;
    const escape = (ch) => ch.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
    for (let i = 0; i < value.length; i++) {
      const ch = value[i];
      if (active[i] && ch === "*") {
        source += ".*";
        wild = true;
        continue;
      }
      if (active[i] && ch === "?") {
        source += ".";
        wild = true;
        continue;
      }
      if (active[i] && ch === "[") {
        let end = i + 1;
        if (value[end] === "!" || value[end] === "^") end++;
        if (value[end] === "]") end++;
        while (end < value.length && value[end] !== "]") end++;
        if (end < value.length) {
          let body = value.slice(i + 1, end);
          const negate = body.startsWith("!") || body.startsWith("^");
          if (negate) body = body.slice(1);
          const cls = [...body].map((c, j) => c === "-" && j > 0 && j < body.length - 1 ? "-" : escape(c)).join("");
          source += `[${negate ? "^" : ""}${cls}]`;
          wild = true;
          i = end;
          continue;
        }
      }
      source += escape(ch);
    }
    return wild ? new RegExp(`^${source}$`) : void 0;
  }
  function expandGlob(fs, cwd, word) {
    const segments = [];
    let start = 0;
    for (let i = 0; i <= word.value.length; i++) {
      if (i === word.value.length || word.value[i] === "/") {
        if (i > start) segments.push({ value: word.value.slice(start, i), active: word.active.slice(start, i) });
        start = i + 1;
      }
    }
    const trailingSlash = word.value.endsWith("/");
    const join = (prefix, name) => prefix === "" ? name : prefix.endsWith("/") ? prefix + name : `${prefix}/${name}`;
    let paths = [word.value.startsWith("/") ? "/" : ""];
    segments.forEach((segment, index) => {
      const needsDir = index < segments.length - 1 || trailingSlash;
      const regex = segmentRegex(segment.value, segment.active);
      const next = [];
      for (const prefix of paths) {
        if (!regex) {
          next.push(join(prefix, segment.value));
          continue;
        }
        let names;
        try {
          names = fs.readdir(resolvePath(cwd, prefix === "" ? "." : prefix));
        } catch {
          continue;
        }
        for (const name of names) {
          if (name === "." || name === "..") continue;
          if (name.startsWith(".") && !segment.value.startsWith(".")) continue;
          if (!regex.test(name)) continue;
          const path = join(prefix, name);
          if (needsDir) {
            const st = statOrUndefined(fs, resolvePath(cwd, path));
            if (!st || !fs.isDir(st.mode)) continue;
          }
          next.push(path);
          if (next.length > GLOB_LIMIT_PATHS) throw new Error(`${word.value}: matches more than ${GLOB_LIMIT_PATHS} paths`);
        }
      }
      paths = next;
    });
    const matches = paths.filter((path) => lstatOrUndefined(fs, resolvePath(cwd, path)) !== void 0).map((path) => trailingSlash ? `${path}/` : path).sort((a, b) => a.localeCompare(b));
    return matches.length > 0 ? matches : [word.value];
  }
  function escapeWord(word) {
    return word.replace(/([\s"'\\])/g, "\\$1");
  }
  function wordAtCursor(prefix) {
    let start = 0;
    let value = "";
    let index = 0;
    let inWord = false;
    let quote;
    for (let i = 0; i < prefix.length; i++) {
      const ch = prefix[i];
      if (!inWord && !/\s/.test(ch)) {
        start = i;
        value = "";
        inWord = true;
      }
      if (quote) {
        if (ch === quote) quote = void 0;
        else if (ch === "\\" && quote === '"' && i + 1 < prefix.length) value += prefix[++i];
        else value += ch;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "\\" && i + 1 < prefix.length) {
        value += prefix[++i];
      } else if (/\s/.test(ch)) {
        if (inWord) index++;
        inWord = false;
      } else {
        value += ch;
      }
    }
    if (!inWord) return { start: prefix.length, value: "", index };
    return { start, value, index };
  }
  function commonPrefix(words) {
    let prefix = words[0] ?? "";
    for (const word of words) {
      while (!word.startsWith(prefix)) prefix = prefix.slice(0, -1);
    }
    return prefix;
  }
  function resolvePath(cwd, path) {
    const expanded = path === "~" || path.startsWith("~/") ? SHELL_HOME + path.slice(1) : path;
    const joined = expanded.startsWith("/") ? expanded : `${cwd}/${expanded}`;
    const parts = [];
    for (const part of joined.split("/")) {
      if (part === "" || part === ".") continue;
      if (part === "..") parts.pop();
      else parts.push(part);
    }
    return `/${parts.join("/")}`;
  }
  function displayPath(path) {
    if (path === SHELL_HOME) return "~";
    return path.startsWith(`${SHELL_HOME}/`) ? `~${path.slice(SHELL_HOME.length)}` : path;
  }
  var EngineShell = class {
    constructor(fs) {
      this.fs = fs;
    }
    fs;
    _cwd = SHELL_HOME;
    get cwd() {
      return this._cwd;
    }
    /**
     * Complete the word under the caret, as bash's Tab does. The first word
     * completes to a command; any later word to a path (directories only after
     * cd), with a trailing / on a directory so the next Tab goes inside it and a
     * space after a file or command. With several matches it extends to their
     * longest common prefix, and when that adds nothing it returns them in
     * `candidates` for the caller to list.
     */
    complete(line, cursor) {
      const unchanged = { line, cursor, candidates: [] };
      const prefix = line.slice(0, cursor);
      const word = wordAtCursor(prefix);
      const words = lex(prefix);
      const command = words[0]?.value;
      if (word.index > 0 && word.value.startsWith("-")) return unchanged;
      const typed = word.start < prefix.length ? words[words.length - 1] : void 0;
      if (word.index > 0 && typed && isGlob(typed)) {
        const fs = this.fs();
        if (!fs) return unchanged;
        let matches2;
        try {
          matches2 = expandGlob(fs, this._cwd, typed);
        } catch {
          return unchanged;
        }
        return matches2.length === 1 && matches2[0] === typed.value ? unchanged : { ...unchanged, candidates: matches2 };
      }
      let matches;
      if (word.index === 0) {
        matches = COMMANDS.filter((name) => name.startsWith(word.value)).map((name) => ({ value: name, suffix: " ", label: name }));
      } else {
        const fs = this.fs();
        if (!fs) return unchanged;
        const slash = word.value.lastIndexOf("/");
        const dirPart = slash >= 0 ? word.value.slice(0, slash + 1) : "";
        const base = slash >= 0 ? word.value.slice(slash + 1) : word.value;
        if (word.value === "~") {
          matches = [{ value: "~/", suffix: "", label: "~/" }];
        } else {
          const dir = resolvePath(this._cwd, dirPart === "" ? "." : dirPart);
          let names;
          try {
            names = fs.readdir(dir);
          } catch {
            return unchanged;
          }
          const dirsOnly = command === "cd";
          matches = names.filter((name) => name.startsWith(base) && (base.startsWith(".") || !name.startsWith("."))).sort((a, b) => a.localeCompare(b)).flatMap((name) => {
            const isDir = statOrUndefined(fs, joinPath(dir, name));
            const dirMatch = !!isDir && fs.isDir(isDir.mode);
            if (dirsOnly && !dirMatch) return [];
            return [{ value: dirPart + name, suffix: dirMatch ? "/" : " ", label: dirMatch ? `${name}/` : name }];
          });
        }
      }
      if (matches.length === 0) return unchanged;
      const replace = (value) => {
        const replaced = line.slice(0, word.start) + value;
        return { line: replaced + line.slice(cursor), cursor: replaced.length, candidates: [] };
      };
      if (matches.length === 1) {
        const match = matches[0];
        const suffix = match.suffix === " " && line[cursor] === " " ? "" : match.suffix;
        return replace(escapeWord(match.value) + suffix);
      }
      const shared = commonPrefix(matches.map((match) => match.value));
      if (shared.length > word.value.length) return replace(escapeWord(shared));
      return { ...unchanged, candidates: matches.map((match) => match.label) };
    }
    /**
     * Run one command line. Returns the lines to print, or 'clear' when the
     * caller should empty its output.
     */
    run(line) {
      const [commandWord, ...argWords] = lex(line);
      const command = commandWord?.value;
      if (command === void 0) return [];
      if (command === "clear") return "clear";
      if (command === "help") return [{ text: HELP }];
      const fs = this.fs();
      if (!fs) return [{ text: "the engine filesystem is not available yet", isError: true }];
      try {
        const args = argWords.flatMap((word) => isGlob(word) ? expandGlob(fs, this._cwd, word) : [word.value]);
        switch (command) {
          case "pwd":
            return [{ text: this._cwd }];
          case "cd":
            return this.cd(fs, args);
          case "ls":
            return this.ls(fs, args);
          case "cat":
            return this.cat(fs, args);
          case "stat":
            return this.stat(fs, args);
          case "tree":
            return this.tree(fs, args);
          case "du":
            return this.du(fs, args);
          default:
            return [{ text: `${command}: command not found \u2014 try help`, isError: true }];
        }
      } catch (error) {
        return [{ text: `${command}: ${errorMessage(error)}`, isError: true }];
      }
    }
    cd(fs, args) {
      if (args.length > 1) return [{ text: `cd: too many arguments: ${args.join(" ")}`, isError: true }];
      const target = resolvePath(this._cwd, args[0] ?? "~");
      const st = statOrUndefined(fs, target);
      if (!st) return [{ text: `cd: ${args[0]}: no such file or directory`, isError: true }];
      if (!fs.isDir(st.mode)) return [{ text: `cd: ${args[0]}: not a directory`, isError: true }];
      this._cwd = target;
      return [];
    }
    ls(fs, args) {
      const flags = args.filter((arg) => arg.startsWith("-") && arg.length > 1).join("");
      const long = flags.includes("l");
      const all = flags.includes("a");
      const paths = args.filter((arg) => !(arg.startsWith("-") && arg.length > 1));
      if (paths.length === 0) paths.push(".");
      const out = [];
      paths.forEach((arg, index) => {
        const path = resolvePath(this._cwd, arg);
        const st = statOrUndefined(fs, path);
        if (!st) {
          out.push({ text: `ls: ${arg}: no such file or directory`, isError: true });
          return;
        }
        if (!fs.isDir(st.mode)) {
          out.push({ text: long ? this.longEntry(fs, path, arg) : arg });
          return;
        }
        const names = fs.readdir(path).filter((name) => all || !name.startsWith(".")).sort((a, b) => a.localeCompare(b));
        if (paths.length > 1) out.push({ text: `${index > 0 ? "\n" : ""}${arg}:` });
        const lines = names.map((name) => long ? this.longEntry(fs, joinPath(path, name), name) : this.shortEntry(fs, joinPath(path, name), name));
        out.push({ text: lines.length > 0 ? lines.join("\n") : "(empty)" });
      });
      return out;
    }
    shortEntry(fs, path, name) {
      const st = lstatOrUndefined(fs, path);
      if (st && fs.isLink(st.mode)) return `${name}@`;
      return st && fs.isDir(st.mode) ? `${name}/` : name;
    }
    longEntry(fs, path, name) {
      const st = lstatOrUndefined(fs, path);
      if (!st) return `?  ${name}`;
      const link = fs.isLink(st.mode);
      const type = link ? "l" : fs.isDir(st.mode) ? "d" : "-";
      const size = fs.isDir(st.mode) ? "" : humanBytes2(st.size);
      const target = link ? ` -> ${readlinkOrQuestion(fs, path)}` : "";
      return `${type}  ${size.padStart(9)}  ${formatTime2(st.mtime)}  ${name}${fs.isDir(st.mode) ? "/" : ""}${target}`;
    }
    cat(fs, args) {
      if (args.length === 0) return [{ text: "cat: missing file operand", isError: true }];
      const out = [];
      for (const arg of args) {
        const path = resolvePath(this._cwd, arg);
        const st = statOrUndefined(fs, path);
        if (!st) {
          out.push({ text: `cat: ${arg}: no such file or directory`, isError: true });
          continue;
        }
        if (fs.isDir(st.mode)) {
          out.push({ text: `cat: ${arg}: is a directory`, isError: true });
          continue;
        }
        const shown = readHead(fs, path, Math.min(st.size, CAT_LIMIT_BYTES));
        if (shown.subarray(0, 8192).includes(0)) {
          out.push({ text: `cat: ${arg}: binary file, ${humanBytes2(st.size)}`, isError: true });
          continue;
        }
        out.push({ text: new TextDecoder().decode(shown) });
        if (st.size > CAT_LIMIT_BYTES) {
          out.push({ text: `\u2026 cut at ${humanBytes2(CAT_LIMIT_BYTES)} of ${humanBytes2(st.size)}`, isError: true });
        }
      }
      return out;
    }
    stat(fs, args) {
      if (args.length === 0) return [{ text: "stat: missing operand", isError: true }];
      return args.map((arg) => {
        const path = resolvePath(this._cwd, arg);
        const st = lstatOrUndefined(fs, path);
        if (!st) return { text: `stat: ${arg}: no such file or directory`, isError: true };
        const type = fs.isLink(st.mode) ? `symbolic link -> ${readlinkOrQuestion(fs, path)}` : fs.isDir(st.mode) ? "directory" : fs.isFile(st.mode) ? "regular file" : "other";
        return {
          text: [
            `  path  ${path}`,
            `  type  ${type}`,
            `  size  ${humanBytes2(st.size)} (${st.size} bytes)`,
            `  mode  ${(st.mode & 4095).toString(8).padStart(4, "0")}`,
            `  mtime ${formatTime2(st.mtime)}`
          ].join("\n")
        };
      });
    }
    tree(fs, args) {
      const arg = args[0] ?? ".";
      const root = resolvePath(this._cwd, arg);
      const st = statOrUndefined(fs, root);
      if (!st) return [{ text: `tree: ${arg}: no such file or directory`, isError: true }];
      if (!fs.isDir(st.mode)) return [{ text: arg }];
      const lines = [arg];
      let entries = 0;
      let truncated = false;
      const walk = (dir, prefix) => {
        const names = fs.readdir(dir).filter((name) => name !== "." && name !== "..").sort((a, b) => a.localeCompare(b));
        names.forEach((name, index) => {
          if (truncated) return;
          if (++entries > TREE_LIMIT_ENTRIES) {
            truncated = true;
            return;
          }
          const path = joinPath(dir, name);
          const last = index === names.length - 1;
          const child = lstatOrUndefined(fs, path);
          const isDir = !!child && fs.isDir(child.mode);
          const detail = child && !isDir && !fs.isLink(child.mode) ? `  (${humanBytes2(child.size)})` : "";
          lines.push(`${prefix}${last ? "\u2514\u2500\u2500 " : "\u251C\u2500\u2500 "}${name}${isDir ? "/" : ""}${detail}`);
          if (isDir) walk(path, `${prefix}${last ? "    " : "\u2502   "}`);
        });
      };
      walk(root, "");
      const out = [{ text: lines.join("\n") }];
      if (truncated) out.push({ text: `\u2026 stopped after ${TREE_LIMIT_ENTRIES} entries`, isError: true });
      return out;
    }
    du(fs, args) {
      const arg = args[0] ?? ".";
      const root = resolvePath(this._cwd, arg);
      if (!lstatOrUndefined(fs, root)) return [{ text: `du: ${arg}: no such file or directory`, isError: true }];
      let files = 0;
      let entries = 0;
      let truncated = false;
      const total = (path) => {
        if (truncated) return 0;
        if (++entries > TREE_LIMIT_ENTRIES) {
          truncated = true;
          return 0;
        }
        const st = lstatOrUndefined(fs, path);
        if (!st || fs.isLink(st.mode)) return 0;
        if (!fs.isDir(st.mode)) {
          files++;
          return st.size;
        }
        return fs.readdir(path).filter((name) => name !== "." && name !== "..").reduce((sum, name) => sum + total(joinPath(path, name)), 0);
      };
      const bytes = total(root);
      const summary = `${humanBytes2(bytes)}  in ${files} file${files === 1 ? "" : "s"}  ${arg}`;
      if (!truncated) return [{ text: summary }];
      return [
        { text: `at least ${summary}` },
        { text: `\u2026 stopped after ${TREE_LIMIT_ENTRIES} entries`, isError: true }
      ];
    }
  };
  function readHead(fs, path, length) {
    const buffer = new Uint8Array(length);
    const stream = fs.open(path, "r");
    try {
      let filled = 0;
      while (filled < length) {
        const read = fs.read(stream, buffer, filled, length - filled, filled);
        if (read <= 0) break;
        filled += read;
      }
      return buffer.subarray(0, filled);
    } finally {
      fs.close(stream);
    }
  }
  function joinPath(dir, name) {
    return dir === "/" ? `/${name}` : `${dir}/${name}`;
  }
  function statOrUndefined(fs, path) {
    try {
      return fs.stat(path);
    } catch {
      return void 0;
    }
  }
  function lstatOrUndefined(fs, path) {
    try {
      return fs.lstat(path);
    } catch {
      return void 0;
    }
  }
  function readlinkOrQuestion(fs, path) {
    try {
      return fs.readlink(path);
    } catch {
      return "?";
    }
  }
  function errorMessage(error) {
    if (error instanceof Error && error.message) return error.message;
    const code = error?.code;
    return code ?? String(error);
  }

  // src/devtools/style.ts
  var PANEL_STYLE = {
    text: "var(--let-text)",
    mutedText: "var(--let-muted)",
    errorText: "var(--let-error)",
    stroke: "var(--let-stroke)",
    background: "var(--let-bg)"
  };
  var PANEL_CSS = `
:host {
  all: initial;
  --let-bg: #1c1c1f;
  --let-text: #ececf0;
  --let-muted: #9a9aa5;
  --let-error: #ff6b6b;
  --let-stroke: #3a3a42;
  --let-good: #4cc38a;
  --let-warn: #e5b64a;
}
@media (prefers-color-scheme: light) {
  :host {
    --let-bg: #ffffff;
    --let-text: #1c1c1f;
    --let-muted: #6a6a75;
    --let-error: #c62828;
    --let-stroke: #d4d4da;
    --let-good: #1e8a55;
    --let-warn: #9a6b00;
  }
}
* { box-sizing: border-box; }
.panel {
  font: 13px/1.4 system-ui, -apple-system, 'Segoe UI', sans-serif;
  color: var(--let-text);
}
pre, input, textarea, select { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
button { font: inherit; color: var(--let-text); }
button:disabled { opacity: 0.5; cursor: default; }
`;

  // src/devtools/panel.ts
  var SHELL_OUTPUT_LIMIT_LINES = 2e3;
  var STATUS_INTERVAL_MS = 1e3;
  var panelInstance;
  function showPanel(host) {
    if (typeof document === "undefined") return;
    panelInstance ??= buildPanel(host);
    panelInstance.show();
  }
  var AUDIO_STATE = ["suspended", "running", "closed", "interrupted"];
  function statusText(host) {
    const state = host.state();
    const parts = [`engine ${state}`];
    let ok = state === "running";
    try {
      const audio = host.audio();
      const audioState = audio.contextState < 0 ? "no context" : AUDIO_STATE[audio.contextState] ?? String(audio.contextState);
      parts.push(`audio ${audioState}${audio.underruns ? `, ${audio.underruns} underruns` : ""}`);
      if (audio.contextState !== 1) ok = false;
    } catch {
      parts.push("audio ?");
    }
    const persist = host.persistStatus();
    parts.push(persist ? `storage ${persist.mode}` : "storage off");
    parts.push(`SDK ${host.sdkVersion}`);
    parts.push(host.engineUrl);
    return { text: parts.join(" \xB7 "), ok };
  }
  function buildPanel(host) {
    const { text, mutedText, errorText, stroke, background } = PANEL_STYLE;
    const mod = () => host.module;
    const root = document.createElement("div");
    root.id = "luna-devtools";
    const shadow = root.attachShadow({ mode: "open" });
    const css = document.createElement("style");
    css.textContent = PANEL_CSS;
    shadow.append(css);
    const panel = document.createElement("div");
    panel.className = "panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Dev tools");
    panel.setAttribute(
      "style",
      [
        "position:fixed",
        "z-index:2147483647",
        "box-shadow:0 2px 32px rgba(0,0,0,0.35)",
        `background:${background}`,
        `color:${text}`,
        `border:1px solid ${stroke}`,
        "border-radius:8px",
        "padding:14px 16px 16px",
        "width:min(720px, 90vw)",
        "height:min(720px, 90vh)",
        "min-width:min(420px, 100vw)",
        "min-height:min(360px, 100vh)",
        "max-width:100vw",
        "max-height:100vh",
        "resize:both",
        "display:flex",
        "flex-direction:column",
        "gap:10px",
        "overflow:hidden"
      ].join(";")
    );
    const headerRow = document.createElement("div");
    headerRow.setAttribute("style", "display:flex;align-items:flex-start;justify-content:space-between;gap:16px;cursor:move;user-select:none;touch-action:none;");
    const heading = document.createElement("div");
    heading.setAttribute("style", "flex:1 1 auto;min-width:0;");
    const title = document.createElement("div");
    title.textContent = "Dev tools";
    title.setAttribute("style", "font-size:14px;font-weight:600;");
    const status = document.createElement("div");
    status.setAttribute("style", `font-size:12px;color:${mutedText};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`);
    heading.append(title, status);
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "\u2715";
    close.title = "Close";
    close.setAttribute("aria-label", "Close");
    close.setAttribute("style", `flex:0 0 auto;width:24px;height:24px;padding:0;line-height:1;background:transparent;border:1px solid ${stroke};border-radius:4px;cursor:pointer;color:${mutedText};`);
    headerRow.append(heading, close);
    let statusTimer;
    const readStatus = () => {
      const { text: line, ok } = statusText(host);
      status.textContent = line;
      status.title = line;
      status.style.color = ok ? mutedText : errorText;
    };
    const startStatus = () => {
      readStatus();
      statusTimer ??= setInterval(readStatus, STATUS_INTERVAL_MS);
    };
    const stopStatus = () => {
      if (statusTimer !== void 0) clearInterval(statusTimer);
      statusTimer = void 0;
    };
    const smallButtonStyle = `padding:2px 8px;border-radius:4px;cursor:pointer;font-size:12px;background:transparent;border:1px solid ${stroke};`;
    const result = document.createElement("pre");
    result.setAttribute("style", `flex:1 1 0;min-height:48px;margin:0;overflow:auto;padding:8px;border:1px solid ${stroke};border-radius:4px;font-size:12px;white-space:pre-wrap;word-break:break-all;`);
    const showResult = (message, color = text) => {
      result.textContent = message;
      result.style.color = color;
    };
    showResult("Nothing yet: the buttons above report here.", mutedText);
    const actions = document.createElement("div");
    actions.setAttribute("style", "display:flex;flex-direction:column;gap:8px;");
    const buttons = [];
    const addAction = (label, description, busyMessage, run) => {
      const row = document.createElement("div");
      row.setAttribute("style", "display:flex;align-items:baseline;gap:12px;");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.setAttribute("style", `flex:0 0 180px;padding:5px 10px;border-radius:4px;cursor:pointer;background:transparent;border:1px solid ${stroke};`);
      const note = document.createElement("div");
      note.textContent = description;
      note.setAttribute("style", `font-size:12px;color:${mutedText};`);
      button.addEventListener("click", () => {
        for (const b of buttons) b.disabled = true;
        showResult(busyMessage, mutedText);
        run().then((message) => {
          if (message !== void 0) showResult(message);
        }).catch((error) => {
          showResult(`ERROR: ${error instanceof Error ? error.message : String(error)}`, errorText);
          console.warn(`Luna dev tools: ${label} failed`, error);
        }).finally(() => {
          for (const b of buttons) b.disabled = false;
        });
      });
      buttons.push(button);
      row.append(button, note);
      actions.append(row);
    };
    addAction(
      "Download workspace.db",
      "Save the live workspace database, zipped with its WAL file. Extract both to one folder before opening.",
      "collecting the workspace database\u2026",
      () => downloadWorkspaceDB(mod())
    );
    addAction("List OPFS files", "List everything the engine keeps in the browser's Origin Private File System. Works in a read-only tab too.", "reading OPFS\u2026", () => listOPFSFiles(mod()));
    addAction(
      "Reset file system",
      "Erase everything the engine keeps in this browser for this site, and reload with an empty file system. Asks first.",
      "erasing stored files\u2026",
      () => resetFileSystem(
        mod(),
        (message) => window.confirm(message),
        () => window.location.reload()
      )
    );
    const resultHeader = document.createElement("div");
    resultHeader.setAttribute("style", "display:flex;align-items:center;justify-content:space-between;");
    const resultLabel = document.createElement("div");
    resultLabel.textContent = "Result";
    resultLabel.setAttribute("style", "font-size:13px;font-weight:600;");
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Copy";
    copy.setAttribute("style", smallButtonStyle);
    copy.addEventListener("click", () => void navigator.clipboard?.writeText(result.textContent ?? ""));
    resultHeader.append(resultLabel, copy);
    const shell = new EngineShell(() => mod()?.FS);
    const shellClear = document.createElement("button");
    shellClear.type = "button";
    shellClear.textContent = "Clear";
    shellClear.setAttribute("style", smallButtonStyle);
    const shellOutput = document.createElement("pre");
    shellOutput.setAttribute("style", `flex:1 1 0;min-height:80px;margin:0;overflow:auto;padding:8px;border:1px solid ${stroke};border-radius:4px;font-size:12px;white-space:pre-wrap;word-break:break-all;`);
    const spanLines = /* @__PURE__ */ new WeakMap();
    let shellLineCount = 0;
    const writeShell = (entries) => {
      const batch = document.createDocumentFragment();
      for (const { text: message, color } of entries) {
        const span = document.createElement("span");
        span.textContent = `${message}
`;
        span.style.color = color;
        const lines = message.split("\n").length;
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
    const clearShell = () => {
      shellOutput.replaceChildren();
      shellLineCount = 0;
    };
    writeShell([{ text: "Read-only shell over the engine's file system. Type help for the commands.", color: mutedText }]);
    const inputRow = document.createElement("div");
    inputRow.setAttribute("style", `display:flex;align-items:center;gap:8px;padding:4px 8px;border:1px solid ${stroke};border-radius:4px;font-family:ui-monospace,Menlo,monospace;font-size:12px;`);
    const prompt = document.createElement("span");
    prompt.setAttribute("style", `flex:0 0 auto;color:${mutedText};white-space:nowrap;`);
    const promptText = () => `${displayPath(shell.cwd)} $`;
    prompt.textContent = promptText();
    const input = document.createElement("input");
    input.type = "text";
    input.spellcheck = false;
    input.autocomplete = "off";
    input.setAttribute("aria-label", "Shell command");
    input.setAttribute("style", `flex:1 1 auto;min-width:0;border:none;outline:none;background:transparent;color:${text};font:inherit;padding:2px 0;`);
    inputRow.append(prompt, input);
    const shellHeader = document.createElement("div");
    shellHeader.setAttribute("style", "display:flex;align-items:center;justify-content:space-between;");
    const shellLabel = document.createElement("div");
    shellLabel.textContent = "Shell";
    shellLabel.setAttribute("style", "font-size:13px;font-weight:600;");
    shellHeader.append(shellLabel, shellClear);
    const history = [];
    let historyIndex = 0;
    const runShellLine = (line) => {
      const echo = { text: `${promptText()} ${line}`, color: mutedText };
      if (line.trim() !== "" && history[history.length - 1] !== line) history.push(line);
      historyIndex = history.length;
      const lines = shell.run(line);
      if (lines === "clear") clearShell();
      else writeShell([echo, ...lines.map((out) => ({ text: out.text, color: out.isError ? errorText : text }))]);
      prompt.textContent = promptText();
    };
    shellClear.addEventListener("click", () => {
      clearShell();
      input.focus();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        e.preventDefault();
        const completion = shell.complete(input.value, input.selectionStart ?? input.value.length);
        input.value = completion.line;
        input.setSelectionRange(completion.cursor, completion.cursor);
        if (completion.candidates.length > 0) {
          writeShell([
            { text: `${promptText()} ${input.value}`, color: mutedText },
            { text: completion.candidates.join("    "), color: text }
          ]);
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        const line = input.value;
        input.value = "";
        runShellLine(line);
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        historyIndex = Math.max(0, Math.min(history.length, historyIndex + (e.key === "ArrowUp" ? -1 : 1)));
        input.value = history[historyIndex] ?? "";
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });
    shellOutput.addEventListener("mouseup", () => {
      if (window.getSelection()?.isCollapsed !== false) input.focus();
    });
    const consoleTab = buildConsoleTab(host, PANEL_STYLE);
    close.addEventListener("click", () => {
      panel.style.display = "none";
      stopStatus();
      consoleTab.stop();
    });
    for (const type of ["keydown", "keyup", "keypress"]) {
      panel.addEventListener(type, (e) => e.stopPropagation());
    }
    const DRAG_KEEP_VISIBLE = 48;
    const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
    headerRow.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || close.contains(e.target)) return;
      e.preventDefault();
      const rect = panel.getBoundingClientRect();
      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;
      const minLeft = DRAG_KEEP_VISIBLE - rect.width;
      const maxLeft = window.innerWidth - DRAG_KEEP_VISIBLE;
      const maxTop = window.innerHeight - headerRow.offsetTop - headerRow.offsetHeight;
      const move = (m) => {
        panel.style.left = `${clamp(m.clientX - offsetX, minLeft, maxLeft)}px`;
        panel.style.top = `${clamp(m.clientY - offsetY, 0, maxTop)}px`;
      };
      const end = () => {
        headerRow.removeEventListener("pointermove", move);
        headerRow.removeEventListener("lostpointercapture", end);
      };
      headerRow.setPointerCapture(e.pointerId);
      headerRow.addEventListener("pointermove", move);
      headerRow.addEventListener("lostpointercapture", end);
    });
    const tabBar = document.createElement("div");
    tabBar.setAttribute("role", "tablist");
    tabBar.setAttribute("style", `display:flex;gap:4px;margin-top:4px;border-bottom:1px solid ${stroke};`);
    const tabBodyStyle = "flex:1 1 0;min-height:0;flex-direction:column;gap:10px;";
    consoleTab.body.setAttribute("style", tabBodyStyle);
    const filesBody = document.createElement("div");
    filesBody.setAttribute("style", tabBodyStyle);
    const filesSplitter = buildPaneSplitter(result, shellOutput, { label: "result and shell", activeColor: text, idleColor: stroke, initialShare: 0.35 });
    filesBody.append(actions, resultHeader, result, filesSplitter, shellHeader, shellOutput, inputRow);
    const tabs = [];
    let currentTab = "console";
    const selectTab = (id) => {
      currentTab = id;
      for (const tab of tabs) {
        const selected = tab.id === id;
        tab.button.setAttribute("aria-selected", String(selected));
        tab.button.style.color = selected ? text : mutedText;
        tab.button.style.borderBottomColor = selected ? text : "transparent";
        tab.body.style.display = selected ? "flex" : "none";
      }
      if (id === "files") input.focus();
      if (id === "console") consoleTab.focus();
    };
    for (const [id, label, body] of [
      ["console", "Console", consoleTab.body],
      ["files", "Files", filesBody]
    ]) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.setAttribute("role", "tab");
      button.setAttribute("style", "padding:6px 12px;margin-bottom:-1px;cursor:pointer;font-size:13px;font-weight:600;background:transparent;border:none;border-bottom:2px solid transparent;");
      button.addEventListener("click", () => selectTab(id));
      tabBar.append(button);
      tabs.push({ id, button, body });
    }
    panel.append(headerRow, tabBar, consoleTab.body, filesBody);
    panel.style.display = "none";
    shadow.append(panel);
    document.body.append(root);
    let placed = false;
    return {
      show: () => {
        if (!root.isConnected) document.body.append(root);
        panel.style.display = "flex";
        startStatus();
        consoleTab.start();
        if (!placed) {
          placed = true;
          panel.style.left = `${Math.max(0, (window.innerWidth - panel.offsetWidth) / 2)}px`;
          panel.style.top = `${Math.max(0, (window.innerHeight - panel.offsetHeight) / 2)}px`;
        }
        selectTab(currentTab);
      }
    };
  }

  // src/devtools/index.ts
  globalThis.LunaDevTools = {
    version: DEVTOOLS_HOST_VERSION,
    show(host) {
      if (host.version !== DEVTOOLS_HOST_VERSION) {
        console.error(`Luna dev tools: this panel takes dev tools host ${DEVTOOLS_HOST_VERSION}, the SDK gave ${host.version}`);
        return;
      }
      showPanel(host);
    }
  };
})();
