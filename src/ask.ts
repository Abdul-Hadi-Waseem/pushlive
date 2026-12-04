import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { emitKeypressEvents } from 'node:readline';
import { createInterface } from 'node:readline/promises';
import { ANSI, Glyph, MAX_LISTED_VIDEOS, MPEGTS_EXTENSION, MPEGTS_SYNC_BYTE, VIDEO_DIRS, VIDEO_EXTENSIONS } from './constants.js';
import { paint, safeText } from './format.js';

/** The terminal to ask on. Tests pass fake streams. */
export type Io = {
  input: NodeJS.ReadableStream & { setRawMode?: (mode: boolean) => unknown };
  output: NodeJS.WritableStream;
};

/** Ctrl+C in a menu or question. */
export class Cancelled extends Error {}

/** `summary` is what the folded `✔ Prompt: …` line shows; defaults to the label without its colours. */
export type Choice<T> = { label: string; value: T; summary?: string };
const SGR = /\x1b\[[0-9;]*m/g;
export type Picked<T> = { value: T; label: string; how: 'default' | 'preset' | 'custom' };
type Key = { name?: string; ctrl?: boolean };

const up = (rows: number) => `\x1b[${rows}A`;

/**
 * Arrow-key menu, a port of the old `choose` shell picker: ↑/↓ or k/j move, Enter selects, 1–9 jump to a row,
 * `c` goes to Custom… (when `parseCustom` is given), Ctrl+C throws Cancelled. The cursor starts on the default.
 * Afterwards the menu folds into one `✔ Prompt: value (default | preset | custom)` line.
 */
export async function choose<T>(
  io: Io,
  prompt: string,
  choices: Choice<T>[],
  defaultIndex: number,
  parseCustom?: (text: string) => T,
): Promise<Picked<T>> {
  const rows = choices.map((c, i) => (i === defaultIndex ? `${c.label}  ${paint('dim', '(default)')}` : c.label));
  if (parseCustom) rows.push(`${Glyph.custom} Custom…`);
  const out = io.output;
  let cur = defaultIndex;
  const draw = (again: boolean) => {
    if (again) out.write(up(rows.length));
    rows.forEach((row, i) => {
      out.write(`${ANSI.clearWholeLine}${i === cur ? paint('cyan', `  ${Glyph.pointer} ${row}`) : `    ${row}`}\n`);
    });
  };

  out.write(ANSI.hideCursor);
  out.write(`${paint('bold', `? ${prompt}`)} ${paint('dim', `(↑/↓ move · Enter select${parseCustom ? ' · c custom' : ''})`)}\n`);
  draw(false);

  const picked = await new Promise<number>((done, fail) => {
    emitKeypressEvents(io.input);
    io.input.setRawMode?.(true);
    io.input.resume();
    const finish = (then: () => void) => {
      io.input.off('keypress', onKey);
      io.input.setRawMode?.(false);
      io.input.pause();
      out.write(ANSI.showCursor);
      then();
    };
    const onKey = (text: string | undefined, key: Key | undefined) => {
      const name = key?.name;
      if (key?.ctrl && name === 'c') return finish(() => fail(new Cancelled()));
      if (name === 'return' || name === 'enter') return finish(() => done(cur));
      if (name === 'c' && parseCustom) return finish(() => done(rows.length - 1));
      if (name === 'up' || name === 'k') cur = (cur - 1 + rows.length) % rows.length;
      else if (name === 'down' || name === 'j') cur = (cur + 1) % rows.length;
      else if (text && /^[1-9]$/.test(text) && Number(text) <= rows.length) cur = Number(text) - 1;
      else return;
      draw(true);
    };
    io.input.on('keypress', onKey);
  });

  // Fold the title and every row away, then print the one-line result.
  out.write(up(rows.length + 1) + `${ANSI.clearWholeLine}\n`.repeat(rows.length + 1) + up(rows.length + 1));
  const fallback = choices[defaultIndex];
  if (!fallback) throw new Error(`choose: no default row for "${prompt}"`);
  let result: Picked<T>;
  if (parseCustom && picked === rows.length - 1) {
    out.write(`${paint('bold', `? ${prompt}`)}\n`);
    const custom = await askText(io, `    Custom value (Enter = ${fallback.label}): `, (text) =>
      text.trim() === '' ? undefined : { value: parseCustom(text), label: text.trim() },
    );
    result = custom
      ? { ...custom, how: 'custom' }
      : { value: fallback.value, label: fallback.summary ?? fallback.label.replace(SGR, ''), how: 'default' };
  } else {
    const choice = choices[picked] ?? fallback;
    result = { value: choice.value, label: choice.summary ?? choice.label.replace(SGR, ''), how: picked === defaultIndex ? 'default' : 'preset' };
  }
  out.write(`  ${paint('green', Glyph.picked)} ${prompt}: ${paint('bold', safeText(result.label))} ${paint('dim', `(${result.how})`)}\n`);
  return result;
}

/** One line of free text. `parse` throws to reject the answer; the question is asked again with the reason. */
export async function askText<T>(io: Io, question: string, parse: (text: string) => T, initial = ''): Promise<T> {
  for (;;) {
    const rl = createInterface({ input: io.input, output: io.output, terminal: true });
    const cancelled = new Promise<never>((_, fail) => rl.once('SIGINT', () => fail(new Cancelled())));
    try {
      const answer = rl.question(question);
      if (initial) rl.write(initial);
      return parse(await Promise.race([answer, cancelled]));
    } catch (err) {
      if (err instanceof Cancelled) throw err;
      io.output.write(`    ${paint('red', Glyph.fail)} ${safeText((err as Error).message)}\n`);
    } finally {
      rl.close();
    }
  }
}

/** A `.ts` file is MPEG-TS video only when it starts with the sync byte; otherwise it is TypeScript. */
function notSourceCode(path: string): boolean {
  if (extname(path).toLowerCase() !== MPEGTS_EXTENSION) return true;
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const first = Buffer.alloc(1);
    return readSync(fd, first, 0, 1, 0) === 1 && first[0] === MPEGTS_SYNC_BYTE;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Up to MAX_LISTED_VIDEOS newest video files from VIDEO_DIRS, two folder levels deep. */
export function listVideos(cwd = process.cwd(), home = homedir()): string[] {
  const found = new Map<string, number>();
  const walk = (dir: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory() && depth < 2) walk(path, depth + 1);
      else if (entry.isFile() && (VIDEO_EXTENSIONS as readonly string[]).includes(extname(entry.name).toLowerCase()) && notSourceCode(path)) {
        try {
          found.set(path, statSync(path).mtimeMs);
        } catch {
          // vanished or unreadable: skip it
        }
      }
    }
  };
  for (const dir of VIDEO_DIRS) walk(dir === '.' ? resolve(cwd) : join(home, dir), 1);
  return [...found].sort((a, b) => b[1] - a[1]).slice(0, MAX_LISTED_VIDEOS).map(([path]) => path);
}

/** `/Users/me/Movies/a.mp4` → `~/Movies/a.mp4` for menus. */
export function tilde(path: string, home = homedir()): string {
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}
