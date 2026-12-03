import { ANSI, Glyph, UNSAFE_TEXT_PATTERN } from './constants.js';

type Style = Exclude<keyof typeof ANSI, 'reset' | 'clearLine'>;

/** All output goes to stderr, so colour follows stderr. */
const useColor = Boolean(process.stderr.isTTY) && !process.env.NO_COLOR;

export function paint(style: Style, text: string): string {
  return useColor ? `${ANSI[style]}${text}${ANSI.reset}` : text;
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

export function say(glyph: string, style: Style, text: string): void {
  console.error(`${paint(style, glyph)} ${text}`);
}
