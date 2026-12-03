#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Defaults, ExitCode, Glyph, HELP, Limits, PRESETS, SCHEMES_TEXT } from './constants.js';
import { protocolOf, redactUrl } from './ffmpeg.js';
import { paint, safeText, say } from './format.js';
import { checkFfmpeg, checkVideoFile, push } from './push.js';

/** Plain positive decimal only: Number() would also accept `0x50` or `1e3`. */
const POSITIVE_NUMBER = /^\d+(\.\d+)?$/;

function version(): string {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
  return pkg.version;
}

/** Usage errors may echo what the user typed, URL included, so they are redacted like everything else. */
function usageError(message: string): ExitCode {
  say(Glyph.fail, 'red', safeText(redactUrl(message)));
  console.error(`\n${paint('dim', HELP)}`);
  return ExitCode.Usage;
}

function positive(name: string, raw: string | undefined, max: number, integer = true): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!POSITIVE_NUMBER.test(raw) || value <= 0 || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`--${name} must be a ${integer ? 'whole number' : 'number'} from 1 to ${max}, got "${raw}"`);
  }
  return value;
}

async function main(argv: string[]): Promise<ExitCode> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        file: { type: 'string' },
        bitrate: { type: 'string' },
        fps: { type: 'string' },
        height: { type: 'string' },
        minutes: { type: 'string' },
        preset: { type: 'string' },
        once: { type: 'boolean' },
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

  const [url, ...extra] = positionals;
  if (!url) return usageError('Missing the URL to push to.');
  if (extra.length) return usageError(`Unexpected argument: ${extra[0]}  (put the URL in quotes if it has ? or &)`);
  const protocol = protocolOf(url);
  if (!protocol) return usageError(`Can't push to "${url}". The URL must start with one of: ${SCHEMES_TEXT}`);
  if (values.file !== undefined && !(existsSync(values.file) && statSync(values.file).isFile())) {
    return usageError(`File not found: ${values.file}`);
  }
  if (values.once && values.file === undefined) return usageError('--once needs --file (the test pattern never ends).');
  const preset = values.preset ?? Defaults.preset;
  if (!(PRESETS as readonly string[]).includes(preset)) {
    return usageError(`--preset must be one of ${PRESETS.join(', ')}, got "${preset}"`);
  }

  let options;
  try {
    options = {
      url,
      file: values.file,
      once: values.once,
      preset,
      bitrateKbps: positive('bitrate', values.bitrate, Limits.bitrateKbps) ?? Defaults.bitrateKbps,
      fps: positive('fps', values.fps, Limits.fps) ?? Defaults.fps,
      height: positive('height', values.height, Limits.height) ?? Defaults.height,
      minutes: positive('minutes', values.minutes, Limits.minutes, false),
    };
  } catch (err) {
    return usageError((err as Error).message);
  }
  if (options.height % 2) return usageError('--height must be an even number');

  const problem = checkFfmpeg(protocol) ?? (options.file ? checkVideoFile(options.file) : null);
  if (problem) {
    say(Glyph.fail, 'red', problem);
    return ExitCode.Failed;
  }

  return push(options, protocol, version());
}

process.exitCode = await main(process.argv.slice(2));
