/**
 * A small read-only shell over the wasm engine's file system (pwd, cd, ls, cat, ...) for the
 * dev tools' Files tab. No DOM here: the panel owns the input and output, this owns the
 * commands. Ported unchanged from LUNA Play Web's Engine Tools.
 */

/** The parts of the Emscripten FS API the shell uses. */
export interface ShellFS {
  readdir(path: string): string[];
  open(path: string, flags: string): ShellStream;
  read(stream: ShellStream, buffer: Uint8Array, offset: number, length: number, position?: number): number;
  close(stream: ShellStream): void;
  stat(path: string): ShellStat;
  lstat(path: string): ShellStat;
  isDir(mode: number): boolean;
  isFile(mode: number): boolean;
  isLink(mode: number): boolean;
  readlink(path: string): string;
}

/** An open Emscripten FS stream; only ever handed back to read() and close(). */
export type ShellStream = unknown;

export interface ShellStat {
  mode: number;
  size: number;
  mtime: Date | number;
}

export interface ShellLine {
  text: string;
  isError?: boolean;
}

/** The outcome of a Tab press. */
export interface ShellCompletion {
  /** The input line after completion (unchanged when nothing could be added). */
  line: string;
  /** Where the caret goes in `line`. */
  cursor: number;
  /**
   * The possibilities, when there are several and completion could not add
   * anything: what the caller lists under the prompt, as bash does.
   */
  candidates: string[];
}

/** Every command run() understands, for completing the first word. */
const COMMANDS = ['cat', 'cd', 'clear', 'du', 'help', 'ls', 'pwd', 'stat', 'tree'];

/** Where the engine's daemon keeps everything, and what `cd` with no argument goes to. */
export const SHELL_HOME = '/home/web_user';

/** cat prints at most this much; past it the output is cut and says so. */
const CAT_LIMIT_BYTES = 64 * 1024;
/** tree and du stop after this many entries, so `tree /` or `du /` cannot hang the page. */
const TREE_LIMIT_ENTRIES = 2000;

const HELP = [
  'pwd                     print the working directory',
  'cd [dir]                change directory (no dir: ~, which is ' + SHELL_HOME + ')',
  'ls [-l] [-a] [path…]    list a directory; -l sizes and dates, -a dotfiles',
  'cat <file…>             print a text file (first ' + (CAT_LIMIT_BYTES / 1024) + ' KB)',
  'stat <path…>            type, size and modification time',
  'tree [dir]              everything under a directory',
  '',
  'Paths take wildcards: * (any run of characters), ? (one character), [abc]',
  '[a-z] [!a] (one of / not one of). They match within one path segment and',
  "skip dotfiles unless the pattern starts with a dot: ls ~/*/*.db, cat 'a*' is",
  'the literal name a*. Tab on a pattern lists what it matches.',
  'du [path]               total size of a file or directory',
  'clear                   clear the output',
  'help                    this list',
  '',
  'Read-only: nothing here changes the filesystem. Quote paths with spaces',
  '("Universal Audio") or escape them (Universal\\ Audio). Tab completes commands',
  'and paths; ↑/↓ recall history.',
].join('\n');

function humanBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(mtime: Date | number): string {
  const date = mtime instanceof Date ? mtime : new Date(mtime);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * A word of a command line with its quotes and escapes undone. `active[i]` is
 * true when value[i] was typed bare, outside quotes and not after a backslash:
 * only those characters can be wildcards, so `ls '*.db'` and `ls \\*.db` name a
 * file called *.db, as in bash.
 */
interface Word {
  value: string;
  active: boolean[];
}

/** The characters that make a bare word a glob pattern. */
const GLOB_CHARS = '*?[';
// Expansion stops past this many paths, so a pattern over the whole tree
// cannot hang the page.
const GLOB_LIMIT_PATHS = 5000;

/**
 * Split a command line into words, honouring single and double quotes and
 * backslash escapes. The filesystem's paths have spaces in them
 * ("/home/web_user/Universal Audio"), so plain whitespace splitting won't do.
 */
function lex(line: string): Word[] {
  const words: Word[] = [];
  let word: Word = { value: '', active: [] };
  let inWord = false;
  let quote: '"' | "'" | undefined;
  const add = (ch: string, active: boolean): void => { word.value += ch; word.active.push(active); };
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === quote) quote = undefined;
      else if (ch === '\\' && quote === '"' && i + 1 < line.length) add(line[++i]!, false);
      else add(ch, false);
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      inWord = true;
    } else if (ch === '\\' && i + 1 < line.length) {
      add(line[++i]!, false);
      inWord = true;
    } else if (/\s/.test(ch)) {
      if (inWord) words.push(word);
      word = { value: '', active: [] };
      inWord = false;
    } else {
      add(ch, true);
      inWord = true;
    }
  }
  if (inWord) words.push(word);
  return words;
}

/** The words of a command line, as strings. */
export function tokenize(line: string): string[] {
  return lex(line).map(word => word.value);
}

function isGlob(word: Word): boolean {
  return [...word.value].some((ch, i) => word.active[i] && GLOB_CHARS.includes(ch));
}

/**
 * One path segment of a glob as a regex, or undefined when it has no bare
 * wildcard and so names a single entry. `*` and `?` never match a slash (the
 * pattern was split on them), and `[...]` takes ranges and a leading ! or ^.
 */
function segmentRegex(value: string, active: boolean[]): RegExp | undefined {
  let source = '';
  let wild = false;
  const escape = (ch: string): string => ch.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    if (active[i] && ch === '*') { source += '.*'; wild = true; continue; }
    if (active[i] && ch === '?') { source += '.'; wild = true; continue; }
    if (active[i] && ch === '[') {
      // The class ends at the first ] after its first character, so []] and
      // [!]] work as in bash. With no ] the [ is a literal.
      let end = i + 1;
      if (value[end] === '!' || value[end] === '^') end++;
      if (value[end] === ']') end++;
      while (end < value.length && value[end] !== ']') end++;
      if (end < value.length) {
        let body = value.slice(i + 1, end);
        const negate = body.startsWith('!') || body.startsWith('^');
        if (negate) body = body.slice(1);
        // Keep a-z ranges; escape everything else.
        const cls = [...body].map((c, j) => (c === '-' && j > 0 && j < body.length - 1 ? '-' : escape(c))).join('');
        source += `[${negate ? '^' : ''}${cls}]`;
        wild = true;
        i = end;
        continue;
      }
    }
    source += escape(ch);
  }
  return wild ? new RegExp(`^${source}$`) : undefined;
}

/**
 * The paths a glob word matches, sorted, in the form it was typed (relative
 * stays relative, ~ stays ~). As in bash, a wildcard never matches a leading
 * dot unless the pattern segment starts with one, and a pattern that matches
 * nothing is left as it was, so the command reports the missing path.
 */
function expandGlob(fs: ShellFS, cwd: string, word: Word): string[] {
  // Split value and its active flags on '/', dropping empty segments (a
  // leading /, a doubled //); a trailing / restricts matches to directories.
  const segments: { value: string; active: boolean[] }[] = [];
  let start = 0;
  for (let i = 0; i <= word.value.length; i++) {
    if (i === word.value.length || word.value[i] === '/') {
      if (i > start) segments.push({ value: word.value.slice(start, i), active: word.active.slice(start, i) });
      start = i + 1;
    }
  }
  const trailingSlash = word.value.endsWith('/');
  const join = (prefix: string, name: string): string =>
    prefix === '' ? name : prefix.endsWith('/') ? prefix + name : `${prefix}/${name}`;

  let paths = [word.value.startsWith('/') ? '/' : ''];
  segments.forEach((segment, index) => {
    const needsDir = index < segments.length - 1 || trailingSlash;
    const regex = segmentRegex(segment.value, segment.active);
    const next: string[] = [];
    for (const prefix of paths) {
      if (!regex) { next.push(join(prefix, segment.value)); continue; }
      let names: string[];
      try { names = fs.readdir(resolvePath(cwd, prefix === '' ? '.' : prefix)); } catch { continue; }
      for (const name of names) {
        if (name === '.' || name === '..') continue;
        if (name.startsWith('.') && !segment.value.startsWith('.')) continue;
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
  // A literal segment after a wildcard ('*/workspace.db') was taken on trust;
  // keep only the paths that exist.
  const matches = paths
    .filter(path => lstatOrUndefined(fs, resolvePath(cwd, path)) !== undefined)
    .map(path => (trailingSlash ? `${path}/` : path))
    .sort((a, b) => a.localeCompare(b));
  return matches.length > 0 ? matches : [word.value];
}

/** Backslash-escape a word so tokenize() reads it back unchanged. */
function escapeWord(word: string): string {
  return word.replace(/([\s"'\\])/g, '\\$1');
}

/**
 * Where the word under the caret starts, what it says once quotes and escapes
 * are undone, and how many words come before it. Runs the same state machine
 * as tokenize() over the text up to the caret.
 */
function wordAtCursor(prefix: string): { start: number; value: string; index: number } {
  let start = 0;
  let value = '';
  let index = 0;
  let inWord = false;
  let quote: '"' | "'" | undefined;
  for (let i = 0; i < prefix.length; i++) {
    const ch = prefix[i]!;
    if (!inWord && !/\s/.test(ch)) { start = i; value = ''; inWord = true; }
    if (quote) {
      if (ch === quote) quote = undefined;
      else if (ch === '\\' && quote === '"' && i + 1 < prefix.length) value += prefix[++i]!;
      else value += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '\\' && i + 1 < prefix.length) {
      value += prefix[++i]!;
    } else if (/\s/.test(ch)) {
      if (inWord) index++;
      inWord = false;
    } else {
      value += ch;
    }
  }
  if (!inWord) return { start: prefix.length, value: '', index };
  return { start, value, index };
}

function commonPrefix(words: string[]): string {
  let prefix = words[0] ?? '';
  for (const word of words) {
    while (!word.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return prefix;
}

/** Resolve `path` against `cwd` to an absolute, normalized path. `~` is SHELL_HOME. */
export function resolvePath(cwd: string, path: string): string {
  const expanded = path === '~' || path.startsWith('~/') ? SHELL_HOME + path.slice(1) : path;
  const joined = expanded.startsWith('/') ? expanded : `${cwd}/${expanded}`;
  const parts: string[] = [];
  for (const part of joined.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return `/${parts.join('/')}`;
}

/** The working directory as a prompt shows it, with SHELL_HOME as ~. */
export function displayPath(path: string): string {
  if (path === SHELL_HOME) return '~';
  return path.startsWith(`${SHELL_HOME}/`) ? `~${path.slice(SHELL_HOME.length)}` : path;
}

/**
 * The shell. It keeps its own working directory rather than calling FS.chdir:
 * the engine shares this filesystem, and moving its cwd would change how its
 * own relative paths resolve.
 */
export class EngineShell {
  private _cwd = SHELL_HOME;

  constructor(private readonly fs: () => ShellFS | undefined) {}

  get cwd(): string { return this._cwd; }

  /**
   * Complete the word under the caret, as bash's Tab does. The first word
   * completes to a command; any later word to a path (directories only after
   * cd), with a trailing / on a directory so the next Tab goes inside it and a
   * space after a file or command. With several matches it extends to their
   * longest common prefix, and when that adds nothing it returns them in
   * `candidates` for the caller to list.
   */
  complete(line: string, cursor: number): ShellCompletion {
    const unchanged: ShellCompletion = { line, cursor, candidates: [] };
    const prefix = line.slice(0, cursor);
    const word = wordAtCursor(prefix);
    const words = lex(prefix);
    const command = words[0]?.value;
    if (word.index > 0 && word.value.startsWith('-')) return unchanged;

    // Tab on a pattern lists what it matches and leaves the line alone.
    const typed = word.start < prefix.length ? words[words.length - 1] : undefined;
    if (word.index > 0 && typed && isGlob(typed)) {
      const fs = this.fs();
      if (!fs) return unchanged;
      let matches: string[];
      try { matches = expandGlob(fs, this._cwd, typed); } catch { return unchanged; }
      return matches.length === 1 && matches[0] === typed.value ? unchanged : { ...unchanged, candidates: matches };
    }

    // Each match: the full replacement word, what follows it once it is the
    // only match, and how it is listed among several.
    let matches: { value: string; suffix: string; label: string }[];
    if (word.index === 0) {
      matches = COMMANDS.filter(name => name.startsWith(word.value))
        .map(name => ({ value: name, suffix: ' ', label: name }));
    } else {
      const fs = this.fs();
      if (!fs) return unchanged;
      const slash = word.value.lastIndexOf('/');
      const dirPart = slash >= 0 ? word.value.slice(0, slash + 1) : '';
      const base = slash >= 0 ? word.value.slice(slash + 1) : word.value;
      // `~` alone has no slash yet: complete it to the home directory itself.
      if (word.value === '~') {
        matches = [{ value: '~/', suffix: '', label: '~/' }];
      } else {
        const dir = resolvePath(this._cwd, dirPart === '' ? '.' : dirPart);
        let names: string[];
        try { names = fs.readdir(dir); } catch { return unchanged; }
        const dirsOnly = command === 'cd';
        matches = names
          // Dotfiles, . and .. included, only once a leading . is typed.
          .filter(name => name.startsWith(base) && (base.startsWith('.') || !name.startsWith('.')))
          .sort((a, b) => a.localeCompare(b))
          .flatMap((name) => {
            const isDir = statOrUndefined(fs, joinPath(dir, name));
            const dirMatch = !!isDir && fs.isDir(isDir.mode);
            if (dirsOnly && !dirMatch) return [];
            return [{ value: dirPart + name, suffix: dirMatch ? '/' : ' ', label: dirMatch ? `${name}/` : name }];
          });
      }
    }
    if (matches.length === 0) return unchanged;

    const replace = (value: string): ShellCompletion => {
      const replaced = line.slice(0, word.start) + value;
      return { line: replaced + line.slice(cursor), cursor: replaced.length, candidates: [] };
    };
    if (matches.length === 1) {
      const match = matches[0]!;
      // A suffix space is redundant when the caret already sits before one.
      const suffix = match.suffix === ' ' && line[cursor] === ' ' ? '' : match.suffix;
      return replace(escapeWord(match.value) + suffix);
    }
    const shared = commonPrefix(matches.map(match => match.value));
    if (shared.length > word.value.length) return replace(escapeWord(shared));
    return { ...unchanged, candidates: matches.map(match => match.label) };
  }

  /**
   * Run one command line. Returns the lines to print, or 'clear' when the
   * caller should empty its output.
   */
  run(line: string): ShellLine[] | 'clear' {
    const [commandWord, ...argWords] = lex(line);
    const command = commandWord?.value;
    if (command === undefined) return [];
    if (command === 'clear') return 'clear';
    if (command === 'help') return [{ text: HELP }];
    const fs = this.fs();
    if (!fs) return [{ text: 'the engine filesystem is not available yet', isError: true }];
    try {
      // Wildcards expand before the command sees its arguments, as in a shell.
      const args = argWords.flatMap(word => (isGlob(word) ? expandGlob(fs, this._cwd, word) : [word.value]));
      switch (command) {
        case 'pwd': return [{ text: this._cwd }];
        case 'cd': return this.cd(fs, args);
        case 'ls': return this.ls(fs, args);
        case 'cat': return this.cat(fs, args);
        case 'stat': return this.stat(fs, args);
        case 'tree': return this.tree(fs, args);
        case 'du': return this.du(fs, args);
        default: return [{ text: `${command}: command not found — try help`, isError: true }];
      }
    } catch (error) {
      return [{ text: `${command}: ${errorMessage(error)}`, isError: true }];
    }
  }

  private cd(fs: ShellFS, args: string[]): ShellLine[] {
    if (args.length > 1) return [{ text: `cd: too many arguments: ${args.join(' ')}`, isError: true }];
    const target = resolvePath(this._cwd, args[0] ?? '~');
    const st = statOrUndefined(fs, target);
    if (!st) return [{ text: `cd: ${args[0]}: no such file or directory`, isError: true }];
    if (!fs.isDir(st.mode)) return [{ text: `cd: ${args[0]}: not a directory`, isError: true }];
    this._cwd = target;
    return [];
  }

  private ls(fs: ShellFS, args: string[]): ShellLine[] {
    const flags = args.filter(arg => arg.startsWith('-') && arg.length > 1).join('');
    const long = flags.includes('l');
    const all = flags.includes('a');
    const paths = args.filter(arg => !(arg.startsWith('-') && arg.length > 1));
    if (paths.length === 0) paths.push('.');

    const out: ShellLine[] = [];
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
      const names = fs.readdir(path)
        .filter(name => all || !name.startsWith('.'))
        .sort((a, b) => a.localeCompare(b));
      if (paths.length > 1) out.push({ text: `${index > 0 ? '\n' : ''}${arg}:` });
      const lines = names.map(name =>
        long ? this.longEntry(fs, joinPath(path, name), name) : this.shortEntry(fs, joinPath(path, name), name));
      out.push({ text: lines.length > 0 ? lines.join('\n') : '(empty)' });
    });
    return out;
  }

  private shortEntry(fs: ShellFS, path: string, name: string): string {
    const st = lstatOrUndefined(fs, path);
    if (st && fs.isLink(st.mode)) return `${name}@`;
    return st && fs.isDir(st.mode) ? `${name}/` : name;
  }

  private longEntry(fs: ShellFS, path: string, name: string): string {
    const st = lstatOrUndefined(fs, path);
    if (!st) return `?  ${name}`;
    const link = fs.isLink(st.mode);
    const type = link ? 'l' : fs.isDir(st.mode) ? 'd' : '-';
    const size = fs.isDir(st.mode) ? '' : humanBytes(st.size);
    const target = link ? ` -> ${readlinkOrQuestion(fs, path)}` : '';
    return `${type}  ${size.padStart(9)}  ${formatTime(st.mtime)}  ${name}${fs.isDir(st.mode) ? '/' : ''}${target}`;
  }

  private cat(fs: ShellFS, args: string[]): ShellLine[] {
    if (args.length === 0) return [{ text: 'cat: missing file operand', isError: true }];
    const out: ShellLine[] = [];
    for (const arg of args) {
      const path = resolvePath(this._cwd, arg);
      const st = statOrUndefined(fs, path);
      if (!st) { out.push({ text: `cat: ${arg}: no such file or directory`, isError: true }); continue; }
      if (fs.isDir(st.mode)) { out.push({ text: `cat: ${arg}: is a directory`, isError: true }); continue; }
      const shown = readHead(fs, path, Math.min(st.size, CAT_LIMIT_BYTES));
      // A NUL in the first few KB is a reliable enough sign of a binary file
      // (a SQLite database, a wav), whose decoded bytes are only noise.
      if (shown.subarray(0, 8192).includes(0)) {
        out.push({ text: `cat: ${arg}: binary file, ${humanBytes(st.size)}`, isError: true });
        continue;
      }
      out.push({ text: new TextDecoder().decode(shown) });
      if (st.size > CAT_LIMIT_BYTES) {
        out.push({ text: `… cut at ${humanBytes(CAT_LIMIT_BYTES)} of ${humanBytes(st.size)}`, isError: true });
      }
    }
    return out;
  }

  private stat(fs: ShellFS, args: string[]): ShellLine[] {
    if (args.length === 0) return [{ text: 'stat: missing operand', isError: true }];
    return args.map((arg) => {
      const path = resolvePath(this._cwd, arg);
      const st = lstatOrUndefined(fs, path);
      if (!st) return { text: `stat: ${arg}: no such file or directory`, isError: true };
      const type = fs.isLink(st.mode) ? `symbolic link -> ${readlinkOrQuestion(fs, path)}`
        : fs.isDir(st.mode) ? 'directory' : fs.isFile(st.mode) ? 'regular file' : 'other';
      return {
        text: [
          `  path  ${path}`,
          `  type  ${type}`,
          `  size  ${humanBytes(st.size)} (${st.size} bytes)`,
          `  mode  ${(st.mode & 0o7777).toString(8).padStart(4, '0')}`,
          `  mtime ${formatTime(st.mtime)}`,
        ].join('\n'),
      };
    });
  }

  private tree(fs: ShellFS, args: string[]): ShellLine[] {
    const arg = args[0] ?? '.';
    const root = resolvePath(this._cwd, arg);
    const st = statOrUndefined(fs, root);
    if (!st) return [{ text: `tree: ${arg}: no such file or directory`, isError: true }];
    if (!fs.isDir(st.mode)) return [{ text: arg }];

    const lines = [arg];
    let entries = 0;
    let truncated = false;
    // lstat throughout and no descent into links: /proc/self/fd and friends
    // link back up the tree.
    const walk = (dir: string, prefix: string): void => {
      const names = fs.readdir(dir).filter(name => name !== '.' && name !== '..').sort((a, b) => a.localeCompare(b));
      names.forEach((name, index) => {
        if (truncated) return;
        if (++entries > TREE_LIMIT_ENTRIES) { truncated = true; return; }
        const path = joinPath(dir, name);
        const last = index === names.length - 1;
        const child = lstatOrUndefined(fs, path);
        const isDir = !!child && fs.isDir(child.mode);
        const detail = child && !isDir && !fs.isLink(child.mode) ? `  (${humanBytes(child.size)})` : '';
        lines.push(`${prefix}${last ? '└── ' : '├── '}${name}${isDir ? '/' : ''}${detail}`);
        if (isDir) walk(path, `${prefix}${last ? '    ' : '│   '}`);
      });
    };
    walk(root, '');
    const out: ShellLine[] = [{ text: lines.join('\n') }];
    if (truncated) out.push({ text: `… stopped after ${TREE_LIMIT_ENTRIES} entries`, isError: true });
    return out;
  }

  private du(fs: ShellFS, args: string[]): ShellLine[] {
    const arg = args[0] ?? '.';
    const root = resolvePath(this._cwd, arg);
    if (!lstatOrUndefined(fs, root)) return [{ text: `du: ${arg}: no such file or directory`, isError: true }];
    let files = 0;
    let entries = 0;
    let truncated = false;
    const total = (path: string): number => {
      if (truncated) return 0;
      if (++entries > TREE_LIMIT_ENTRIES) { truncated = true; return 0; }
      const st = lstatOrUndefined(fs, path);
      if (!st || fs.isLink(st.mode)) return 0;
      if (!fs.isDir(st.mode)) { files++; return st.size; }
      return fs.readdir(path)
        .filter(name => name !== '.' && name !== '..')
        .reduce((sum, name) => sum + total(joinPath(path, name)), 0);
    };
    const bytes = total(root);
    const summary = `${humanBytes(bytes)}  in ${files} file${files === 1 ? '' : 's'}  ${arg}`;
    if (!truncated) return [{ text: summary }];
    return [
      { text: `at least ${summary}` },
      { text: `… stopped after ${TREE_LIMIT_ENTRIES} entries`, isError: true },
    ];
  }
}

/**
 * The first `length` bytes of a file, read through a stream rather than
 * readFile: readFile copies the whole file onto the main thread, which for a
 * recorded take is hundreds of MB to show the first 64 KB.
 */
function readHead(fs: ShellFS, path: string, length: number): Uint8Array {
  const buffer = new Uint8Array(length);
  const stream = fs.open(path, 'r');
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

function joinPath(dir: string, name: string): string {
  return dir === '/' ? `/${name}` : `${dir}/${name}`;
}

function statOrUndefined(fs: ShellFS, path: string): ShellStat | undefined {
  try { return fs.stat(path); } catch { return undefined; }
}

function lstatOrUndefined(fs: ShellFS, path: string): ShellStat | undefined {
  try { return fs.lstat(path); } catch { return undefined; }
}

function readlinkOrQuestion(fs: ShellFS, path: string): string {
  try { return fs.readlink(path); } catch { return '?'; }
}

/** Emscripten's FS errors carry an errno code and often an empty message. */
function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  const code = (error as { code?: string } | undefined)?.code;
  return code ?? String(error);
}
