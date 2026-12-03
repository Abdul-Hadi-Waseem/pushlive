#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Cancelled } from './ask.js';
import {
  CANCELLED_EXIT, Defaults, ENCODE_FLAGS, ExitCode, Glyph, HELP, IGNORED_ARGS, Limits, PRESETS, PROFILES, SCHEMES_TEXT, type Protocol,
} from './constants.js';
import { protocolOf, redactUrl, type EncodeOptions, type RunOptions } from './ffmpeg.js';
import { paint, safeText, say } from './format.js';
import { ensureFfmpeg } from './install.js';
import { parseChoice, parseFile, parseNumber } from './options.js';
import { checkVideoFile, push } from './push.js';
import { runWizard } from './wizard.js';

function version(): string {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
  return pkg.version;
}

/**
 * Usage errors may echo what the user typed, URL included, so they are redacted like everything else. Only the error
 * and a pointer to --help: the full help after an error buried the actual message.
 */
function usageError(message: string): ExitCode {
  say(Glyph.fail, 'red', safeText(redactUrl(message)));
  console.error(paint('dim', '  Run "pushlive --help" for every option, or just "pushlive" to be asked step by step.'));
  return ExitCode.Usage;
}

/** The encode settings from flags; each one missing falls back to its default. Throws a usage message. */
function encodeFromFlags(values: Record<string, string | boolean | undefined>): EncodeOptions {
  const text = (key: keyof EncodeOptions) => {
    const raw = values[ENCODE_FLAGS[key]];
    return typeof raw === 'string' ? raw : undefined;
  };
  const num = (key: Exclude<keyof EncodeOptions, 'preset' | 'profile'>, even = false) => {
    const raw = text(key);
    return raw === undefined ? Defaults[key] : parseNumber(`--${ENCODE_FLAGS[key]}`, raw, Limits[key], { even });
  };
  const word = <T extends string>(key: 'preset' | 'profile', list: readonly T[], fallback: T) => {
    const raw = text(key);
    return raw === undefined ? fallback : parseChoice(`--${ENCODE_FLAGS[key]}`, raw, list);
  };
  return {
    bitrateKbps: num('bitrateKbps'),
    fps: num('fps'),
    height: num('height', true),
    preset: word('preset', PRESETS, Defaults.preset),
    gopSeconds: num('gopSeconds'),
    bframes: num('bframes'),
    refs: num('refs'),
    profile: word('profile', PROFILES, Defaults.profile),
    audioKbps: num('audioKbps'),
    audioRate: num('audioRate'),
  };
}

async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        file: { type: 'string' },
        once: { type: 'boolean' },
        minutes: { type: 'string' },
        ...Object.fromEntries(Object.values(ENCODE_FLAGS).map((flag) => [flag, { type: 'string' as const }])),
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (err) {
    return usageError((err as Error).message);
  }
  const { values, positionals } = parsed;

  if (values.help) {
    console.log(HELP);
    return ExitCode.Ok;
  }
  if (values.version) {
    console.log(version());
    return ExitCode.Ok;
  }

  let options: RunOptions;
  let protocol: Protocol;
  const [url, ...extra] = positionals;
  const io = { input: process.stdin, output: process.stderr };
  const interactive = Boolean(process.stdin.isTTY && process.stderr.isTTY);

  if (!url && argv.length === 0 && interactive) {
    // Just `pushlive` in a terminal: make sure there is an ffmpeg at all, then ask for everything.
    if ((await ensureFfmpeg(io, interactive)) === null) return ExitCode.Failed;
    ({ options, protocol } = await runWizard(io));
  } else {
    if (!url) return usageError('Missing the URL to push to. Run pushlive on its own to be asked for everything.');
    if (extra.length) return usageError(`Unexpected argument: ${extra[0]}  (put the URL in quotes if it has ? or &)`);
    const found = protocolOf(url);
    if (!found) return usageError(`Can't push to "${url}". The URL must start with one of: ${SCHEMES_TEXT}`);
    protocol = found;
    if (values.once && values.file === undefined) return usageError('--once needs --file (the test pattern never ends).');
    try {
      options = {
        url,
        file: values.file === undefined ? undefined : parseFile(values.file),
        once: values.once,
        minutes: values.minutes === undefined ? undefined : parseNumber('--minutes', values.minutes, Limits.minutes, { integer: false }),
        ...encodeFromFlags(values),
      };
    } catch (err) {
      return usageError((err as Error).message);
    }
  }

  // Homebrew's standard ffmpeg can't send SRT: this offers to install one that can, then carries on.
  if ((await ensureFfmpeg(io, interactive, protocol)) === null) return ExitCode.Failed;
  const problem = options.file ? checkVideoFile(options.file) : null;
  if (problem) {
    say(Glyph.fail, 'red', problem);
    return ExitCode.Failed;
  }

  return push(options, protocol, version());
}

const args = process.argv.slice(2).filter((arg) => !(IGNORED_ARGS as readonly string[]).includes(arg));
process.exitCode = await main(args).catch((err: unknown) => {
  if (!(err instanceof Cancelled)) throw err;
  process.stderr.write(`\n${paint('dim', 'Cancelled.')}\n`);
  return CANCELLED_EXIT;
});
