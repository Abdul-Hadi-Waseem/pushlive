export const ExitCode = {
  Ok: 0,
  Failed: 1,
  Usage: 2,
} as const;
export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];

export const Defaults = {
  bitrateKbps: 12000,
  fps: 50,
  height: 1080,
  gopSeconds: 4,
  audioKbps: 128,
  audioRate: 48000,
  toneHz: 1000,
} as const;

/** Upper bounds for the number options, so ffmpeg never sees a value it rejects (e.g. `-t 6e+21`). */
export const Limits = {
  bitrateKbps: 100_000,
  fps: 120,
  height: 4320,
  minutes: 10_080,
} as const;

/** Added to the SRT URL only when the caller didn't set them. In ffmpeg, latency is in microseconds, connect_timeout in milliseconds. */
export const SrtDefaults = {
  latency: '400000',
  connect_timeout: '8000',
  pkt_size: '1316',
} as const;

export const Reconnect = {
  delayMs: 5000,
  /** A run shorter than this counts as a quick failure. */
  healthyRunMs: 30_000,
  maxQuickFailures: 4,
} as const;

export const ANSI = {
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  reset: '\x1b[0m',
  clearLine: '\x1b[K',
} as const;

export const Glyph = {
  logo: '◉',
  live: '●',
  waiting: '◌',
  ok: '✓',
  fail: '✗',
  retry: '↻',
  stop: '■',
  dot: '·',
  spark: '▁▂▃▄▅▆▇█',
} as const;

/** Control and format characters (escape sequences, bidi overrides) that must never reach the terminal. */
export const UNSAFE_TEXT_PATTERN = /[\p{Cc}\p{Cf}]/gu;

/** Below this ffmpeg speed the machine is not keeping up with real time. */
export const SLOW_SPEED = 0.97;
export const SPARK_SAMPLES = 10;
/** Off a terminal, print one status line per this many progress reports (one report a second). */
export const LOG_EVERY_REPORTS = 10;

export const SRT_SCHEME = 'srt:';
export const SECRET_PARAMS = ['passphrase'] as const;
export const REDACTED = '***';
export const FFMPEG = 'ffmpeg';
export const INSTALL_HINT = 'Install it with Homebrew:  brew install ffmpeg   (https://brew.sh)';

export const HELP = `Pushlive: push a live test stream to any SRT URL.

Start here
  pushlive "srt://host:port"                  send a test pattern until you press Ctrl+C
  pushlive "srt://host:port" --minutes 30     stop by itself after 30 minutes
  pushlive "srt://host:port" --file video.mp4 loop your own video instead

Options
  --file <path>       loop this video instead of the test pattern
  --minutes <n>       stop after n minutes (default: run until Ctrl+C)
  --bitrate <kbps>    video bitrate (default ${Defaults.bitrateKbps})
  --fps <n>           frames per second (default ${Defaults.fps})
  --height <px>       picture height; width follows the video (default ${Defaults.height})
  -h, --help          show this help
  -v, --version       show the version

Tips
  Put the URL in quotes. SRT settings such as streamid, passphrase or latency go in the URL.
  If the link drops, Pushlive reconnects by itself.
  Needs ffmpeg with SRT support. ${INSTALL_HINT}`;
