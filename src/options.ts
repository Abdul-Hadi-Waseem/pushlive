import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';

/** Plain decimal only: Number() would also accept `0x50` or `1e3`. */
const PLAIN_NUMBER = /^\d+(\.\d+)?$/;

export type Bounds = { readonly min: number; readonly max: number };

/** Shared by flags and the interactive Custom… rows. Throws a message fit to show the user. */
export function parseNumber(name: string, raw: string, bounds: Bounds, { integer = true, even = false } = {}): number {
  const text = raw.trim();
  const value = Number(text);
  const kind = integer ? 'whole number' : 'number';
  if (!PLAIN_NUMBER.test(text) || value < bounds.min || value > bounds.max || (integer && !Number.isInteger(value))) {
    throw new Error(`${name} must be a ${kind} from ${bounds.min} to ${bounds.max}, got "${raw}"`);
  }
  if (even && value % 2) throw new Error(`${name} must be an even number, got "${raw}"`);
  return value;
}

export function parseChoice<T extends string>(name: string, raw: string, choices: readonly T[]): T {
  const value = raw.trim() as T;
  if (!choices.includes(value)) throw new Error(`${name} must be one of ${choices.join(', ')}, got "${raw}"`);
  return value;
}

export function expandHome(path: string): string {
  return path.replace(/^~(?=$|\/)/, homedir());
}

/** An existing regular file (not a folder); `~` allowed. */
export function parseFile(raw: string): string {
  const path = expandHome(raw.trim());
  if (!path || !existsSync(path) || !statSync(path).isFile()) throw new Error(`File not found: ${raw}`);
  return path;
}
