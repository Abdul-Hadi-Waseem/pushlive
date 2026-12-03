import { ANSI, Glyph, UNSAFE_TEXT_PATTERN } from './constants.js';

type Style = Exclude<keyof typeof ANSI, 'reset' | 'clearLine'>;

/** All human output goes to stderr, so colour follows stderr. */
const useColor = Boolean(process.stderr.isTTY) && !process.env.NO_COLOR;
const SGR = /\x1b\[[0-9;]*m/g;

/**
 * --json: for scripts and AI assistants. Every message becomes one JSON object per line on stdout
 * (`{"event":"connected",…}`), and nothing else is printed.
 */
let jsonMode = false;

export function setJsonMode(on: boolean): void {
  jsonMode = on;
}

export function isJsonMode(): boolean {
  return jsonMode;
}

/** One machine-readable event (only in --json mode). */
export function emit(event: string, data: Record<string, unknown> = {}): void {
  if (jsonMode) process.stdout.write(`${JSON.stringify({ event, time: new Date().toISOString(), ...data })}\n`);
}

/** A line for people (stderr); dropped in --json mode, where `emit` carries the facts instead. */
export function human(text: string): void {
  if (!jsonMode) console.error(text);
}

export function paint(style: Style, text: string): string {
  return useColor && !jsonMode ? `${ANSI[style]}${text}${ANSI.reset}` : text;
}

/** Strips control characters and escape sequences from text we didn't write (URLs, ffmpeg messages). */
export function safeText(text: string): string {
  return text.replace(UNSAFE_TEXT_PATTERN, '');
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** Bars from zero to the highest value, so a steady stream reads as a flat, full line. */
export function sparkline(values: number[]): string {
  const max = Math.max(0, ...values);
  const top = Glyph.spark.length - 1;
  return values.map((v) => Glyph.spark[max > 0 ? Math.round((Math.max(0, v) / max) * top) : 0]).join('');
}

/** Aligned `label  value` rows, labels dimmed. */
export function card(rows: [string, string][]): string {
  const width = Math.max(...rows.map(([label]) => label.length));
  return rows.map(([label, value]) => `  ${paint('dim', label.padEnd(width))}  ${value}`).join('\n');
}

/** A status line for people; in --json mode a `{"event":"log","level":…,"text":…}` event instead. */
export function say(glyph: string, style: Style, text: string): void {
  if (jsonMode) emit('log', { level: style === 'red' ? 'error' : style === 'yellow' ? 'warning' : 'info', text: text.replace(SGR, '') });
  else console.error(`${paint(style, glyph)} ${text}`);
}
