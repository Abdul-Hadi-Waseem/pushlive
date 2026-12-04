#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Cancelled } from './ask.js';
import {
  CANCELLED_EXIT, Defaults, ENCODE_FLAGS, ExitCode, FFMPEG_ENV, Glyph, HELP, IGNORED_ARGS, Limits, PRESETS, PROFILES, SCHEMES_TEXT, type Protocol,
} from './constants.js';
import { protocolOf, redactUrl, type EncodeOptions, type RunOptions } from './ffmpeg.js';
import { emit, human, isJsonMode, paint, safeText, say, setJsonMode } from './format.js';
import { doctor, ensureFfmpeg } from './install.js';
import { expandHome, parseChoice, parseFile, parseNumber } from './options.js';
import { checkVideoFile, push } from './push.js';
import { askSource, runWizard } from './wizard.js';

/** Flags that still leave "pushlive on its own in a terminal" asking the questions. */
const WIZARD_FLAGS = new Set(['ffmpeg']);

function version(): string {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
  return pkg.version;
}

/** Every run that stops early ends with one `end` event in --json mode, so a script knows why. */
function fail(code: number, reason: string): number {
  emit('end', { result: 'failed', exit_code: code, reason });
  return code;
}

/** --help, --version and --doctor: plain text for people; in --json mode the event, then `end` like every run. */
function info(event: string, data: Record<string, unknown>, text: string): number {
  if (isJsonMode()) {
    emit(event, data);
    emit('end', { result: 'done', exit_code: ExitCode.Ok });
  } else {
    console.log(text);
  }
  return ExitCode.Ok;
}

/**
 * Usage errors may echo what the user typed, URL included, so they are redacted like everything else. Only the error
 * and a pointer to --help: the full help after an error buried the actual message.
 */
function usageError(message: string): number {
  const text = safeText(redactUrl(message));
  say(Glyph.fail, 'red', text);
  human(paint('dim', '  Run "pushlive --help" for every option, or just "pushlive" to be asked step by step.'));
  return fail(ExitCode.Usage, text);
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
  // Before parsing, so that even a usage error comes out as JSON.
  setJsonMode(argv.includes('--json'));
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
        ffmpeg: { type: 'string' },
        yes: { type: 'boolean', short: 'y' },
        json: { type: 'boolean' },
        doctor: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (err) {
    return usageError((err as Error).message);
  }
  const { values, positionals } = parsed;

  // Stopped before streaming (a menu, a download, the file check): say so and exit like Ctrl+C. Once push() runs it handles signals itself.
  let pushing = false;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      if (pushing) return;
      human(`\n${paint('dim', 'Stopped.')}`);
      emit('end', { result: 'stopped', exit_code: CANCELLED_EXIT });
      process.exit(CANCELLED_EXIT);
    });
  }

  if (values.help) return info('help', { text: HELP }, HELP);
  if (values.version) return info('version', { version: version() }, version());
  const overrideRaw = values.ffmpeg ?? process.env[FFMPEG_ENV];
  const override = overrideRaw ? expandHome(overrideRaw) : undefined;
  if (values.doctor) {
    doctor(override);
    if (isJsonMode()) emit('end', { result: 'done', exit_code: ExitCode.Ok });
    return ExitCode.Ok;
  }

  let options: RunOptions;
  let protocol: Protocol;
  const [url, ...extra] = positionals;
  const io = { input: process.stdin, output: process.stderr };
  const interactive = Boolean(process.stdin.isTTY && process.stderr.isTTY) && !values.json;
  const ffmpegFor = (p?: Protocol) => ensureFfmpeg(io, { interactive, autoYes: values.yes, protocol: p, override });

  if (!url && interactive && Object.keys(values).every((k) => WIZARD_FLAGS.has(k))) {
    // Just `pushlive` in a terminal: make sure there is an ffmpeg at all, then ask for everything.
    if ((await ffmpegFor()) === null) return fail(ExitCode.Failed, 'no usable ffmpeg');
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
    // A person in a terminal who gave a URL but no file picks the source (Enter = test pattern). --yes and --json never ask.
    if (interactive && !values.yes && values.file === undefined) options = { ...options, ...(await askSource(io)) };
  }

  // Finds an ffmpeg that can send this protocol, or gets one (Homebrew's standard ffmpeg can't send SRT).
  if ((await ffmpegFor(protocol)) === null) return fail(ExitCode.Failed, `no ffmpeg that can send ${protocol.label}`);
  const problem = options.file ? checkVideoFile(options.file) : null;
  if (problem) {
    say(Glyph.fail, 'red', problem);
    return fail(ExitCode.Failed, problem);
  }

  pushing = true;
  return push(options, protocol, version());
}

const args = process.argv.slice(2).filter((arg) => !(IGNORED_ARGS as readonly string[]).includes(arg));
process.exitCode = await main(args).catch((err: unknown) => {
  if (!(err instanceof Cancelled)) throw err;
  human(`\n${paint('dim', 'Cancelled.')}`);
  return fail(CANCELLED_EXIT, 'cancelled');
});
