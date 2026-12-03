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
  /** Sharper than veryfast + zerolatency at the same bitrate; `--preset veryfast` if a Mac can't keep up. */
  preset: 'medium',
} as const;

/** x264 presets, fastest first. */
export const PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'] as const;

/** MPEG-TS PIDs pinned for video and audio, so receivers configured for 256/257 always match. */
export const TS_PIDS = { video: 256, audio: 257 } as const;

/** Upper bounds for the number options, so ffmpeg never sees a value it rejects (e.g. `-t 6e+21`). */
export const Limits = {
  bitrateKbps: 100_000,
  fps: 120,
  height: 4320,
  minutes: 10_080,
} as const;

export type Protocol = {
  /** Shown in the header. */
  label: string;
  /** ffmpeg output format. */
  muxer: 'mpegts' | 'flv' | 'rtsp' | 'rtp_mpegts';
  /** ffmpeg protocol that must be listed under Output in `ffmpeg -protocols`. */
  needs: string;
  /** False for UDP and RTP: there is no handshake, so nothing tells us a receiver is there. */
  connected: boolean;
  /** Added to the URL only when the caller didn't set them. */
  urlDefaults: Record<string, string>;
  extraArgs: readonly string[];
};

/** In ffmpeg's SRT options, latency is in microseconds and connect_timeout in milliseconds. */
const SRT: Protocol = {
  label: 'SRT', muxer: 'mpegts', needs: 'srt', connected: true,
  urlDefaults: { latency: '400000', connect_timeout: '8000', pkt_size: '1316' }, extraArgs: [],
};
const rtmp = (needs: string): Protocol => ({ label: 'RTMP', muxer: 'flv', needs, connected: true, urlDefaults: {}, extraArgs: [] });
const rtsp = (needs: string): Protocol => ({
  label: 'RTSP', muxer: 'rtsp', needs, connected: true, urlDefaults: {}, extraArgs: ['-rtsp_transport', 'tcp'],
});

/** Every URL scheme pushlive can send to, keyed by scheme. */
export const PROTOCOLS: Readonly<Record<string, Protocol>> = {
  srt: SRT,
  rtmp: rtmp('rtmp'),
  rtmps: rtmp('rtmps'),
  rtmpt: rtmp('rtmpt'),
  rtmpts: rtmp('rtmpts'),
  rtsp: rtsp('tcp'),
  rtsps: rtsp('tls'),
  tcp: { label: 'TCP', muxer: 'mpegts', needs: 'tcp', connected: true, urlDefaults: {}, extraArgs: [] },
  udp: { label: 'UDP', muxer: 'mpegts', needs: 'udp', connected: false, urlDefaults: { pkt_size: '1316' }, extraArgs: [] },
  rtp: { label: 'RTP', muxer: 'rtp_mpegts', needs: 'rtp', connected: false, urlDefaults: { pkt_size: '1316' }, extraArgs: [] },
  rist: { label: 'RIST', muxer: 'mpegts', needs: 'rist', connected: true, urlDefaults: {}, extraArgs: [] },
};

export const MUXER_LABEL = { mpegts: 'MPEG-TS', flv: 'FLV', rtsp: 'RTSP', rtp_mpegts: 'MPEG-TS over RTP' } as const;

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

/** Query parameters whose values are never printed. */
export const SECRET_PARAMS = ['passphrase', 'password', 'pass', 'key', 'streamkey', 'token', 'secret', 'auth'] as const;
/** In a row of slow progress reports, after this many pushlive suggests a faster preset (once). */
export const SLOW_TIP_AFTER = 5;
export const REDACTED = '***';
export const FFMPEG = 'ffmpeg';
export const INSTALL_HINT = 'Install it with Homebrew:  brew install ffmpeg   (https://brew.sh)';

export const SCHEMES_TEXT = Object.keys(PROTOCOLS).map((s) => `${s}://`).join(' ');

export const HELP = `Pushlive: push a live test stream to an SRT, RTMP, RTSP, RTP, UDP or TCP URL.

Start here
  pushlive "srt://host:port"                    send a test pattern until you press Ctrl+C
  pushlive "rtmp://host/app/streamkey"          the same over RTMP
  pushlive "srt://host:port" --minutes 30       stop by itself after 30 minutes
  pushlive "srt://host:port" --file video.mp4   loop your own video instead

Options
  --file <path>       loop this video instead of the test pattern
  --once              with --file: play it once instead of looping
  --minutes <n>       stop after n minutes (default: run until Ctrl+C)
  --bitrate <kbps>    video bitrate (default ${Defaults.bitrateKbps})
  --fps <n>           frames per second (default ${Defaults.fps})
  --height <px>       picture height; width follows the video (default ${Defaults.height})
  --preset <name>     x264 speed: ${PRESETS.join(', ')} (default ${Defaults.preset})
  -h, --help          show this help
  -v, --version       show the version

Tips
  Put the URL in quotes. Protocol settings (streamid, passphrase, latency, stream key) go in the URL.
  Supported: ${SCHEMES_TEXT}
  If the link drops, Pushlive reconnects by itself. Passwords and stream keys are shown as ***.
  Needs ffmpeg. ${INSTALL_HINT}`;
