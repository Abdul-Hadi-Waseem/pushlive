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
  bframes: 1,
  refs: 3,
  profile: 'high',
  audioKbps: 128,
  audioRate: 48000,
  toneHz: 1000,
  /** Sharper than veryfast + zerolatency at the same bitrate; `--preset veryfast` if a Mac can't keep up. */
  preset: 'medium',
  srtLatencyMs: 400,
} as const;

/** x264 presets, fastest first. */
export const PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'] as const;
export const PROFILES = ['baseline', 'main', 'high'] as const;
/** H.264 baseline has no B-frames. */
export const NO_BFRAMES_PROFILE = 'baseline';

/** The choices each interactive menu offers before its Custom… row. */
export const Menu = {
  protocols: ['srt', 'rtmp', 'rtmps', 'rtsp', 'rtp', 'udp', 'tcp', 'rist'],
  srtLatencyMs: [120, 200, 400, 800, 1200],
  minutes: [5, 15, 30, 60],
  fps: [25, 30, 50, 60],
  height: [720, 1080, 1440, 2160],
  bitrateKbps: [4500, 6000, 8000, 10500, 12000, 15000],
  gopSeconds: [1, 2, 4],
  bframes: [0, 1, 2, 3],
  refs: [1, 2, 3, 4],
  audioKbps: [96, 128, 192, 256],
  audioRate: [44100, 48000],
} as const;

/** The flag for each encode setting; cli parses them and the menus print them back as a reusable command. */
export const ENCODE_FLAGS = {
  bitrateKbps: 'bitrate',
  fps: 'fps',
  height: 'height',
  preset: 'preset',
  gopSeconds: 'gop',
  bframes: 'bframes',
  refs: 'refs',
  profile: 'profile',
  audioKbps: 'audio-bitrate',
  audioRate: 'audio-rate',
} as const;

/** Where the Source menu looks for videos (relative to home; `.` is the current folder), newest first. */
export const VIDEO_DIRS = ['.', 'Movies', 'Downloads'] as const;
export const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.mov', '.ts', '.webm', '.flv', '.m4v'] as const;
export const MAX_LISTED_VIDEOS = 9;
/** Extension and first byte of an MPEG-TS video; a `.ts` file that doesn't start with 0x47 is TypeScript, not video. */
export const MPEGTS_EXTENSION = '.ts';
export const MPEGTS_SYNC_BYTE = 0x47;

/** MPEG-TS PIDs pinned for video and audio, so receivers configured for 256/257 always match. */
export const TS_PIDS = { video: 256, audio: 257 } as const;

/** Bounds for the number options, so ffmpeg never sees a value it rejects (e.g. `-t 6e+21`). */
export const Limits = {
  bitrateKbps: { min: 1, max: 100_000 },
  fps: { min: 1, max: 120 },
  height: { min: 2, max: 4320 },
  minutes: { min: 0.01, max: 10_080 },
  gopSeconds: { min: 1, max: 20 },
  bframes: { min: 0, max: 16 },
  refs: { min: 1, max: 16 },
  audioKbps: { min: 32, max: 512 },
  audioRate: { min: 8000, max: 96_000 },
  srtLatencyMs: { min: 20, max: 10_000 },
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
const rtmp = (scheme: string): Protocol => ({
  label: scheme.toUpperCase(), muxer: 'flv', needs: scheme, connected: true, urlDefaults: {}, extraArgs: [],
});
const rtsp = (label: string, needs: string): Protocol => ({
  label, muxer: 'rtsp', needs, connected: true, urlDefaults: {}, extraArgs: ['-rtsp_transport', 'tcp'],
});

/** Every URL scheme pushlive can send to, keyed by scheme. */
export const PROTOCOLS: Readonly<Record<string, Protocol>> = {
  srt: SRT,
  rtmp: rtmp('rtmp'),
  rtmps: rtmp('rtmps'),
  rtmpt: rtmp('rtmpt'),
  rtmpts: rtmp('rtmpts'),
  rtsp: rtsp('RTSP', 'tcp'),
  rtsps: rtsp('RTSPS', 'tls'),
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
  clearWholeLine: '\x1b[2K',
  hideCursor: '\x1b[?25l',
  showCursor: '\x1b[?25h',
} as const;

/** Exit code for Ctrl+C in the menus, as shells report it (128 + SIGINT). */
export const CANCELLED_EXIT = 130;

export const Glyph = {
  logo: '◉',
  live: '●',
  waiting: '◌',
  ok: '✓',
  picked: '✔',
  pointer: '❯',
  custom: '✎',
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

/** Query parameters whose name contains any of these (case-insensitive) never have their value printed. */
export const SECRET_PARAMS = ['secret', 'token', 'key', 'pass', 'auth', 'sign'] as const;
/** In a row of slow progress reports, after this many pushlive says why it is falling behind (once). */
export const SLOW_TIP_AFTER = 5;
/** How pushlive tells a busy Mac from a full upload when the stream falls behind. */
export const SlowCheck = {
  /** 1-minute load at or above this many per core: the Mac is the bottleneck. */
  busyLoadPerCore: 0.9,
  /** Encoder below this CPU (percent of one core) while behind: it is waiting on the network, not encoding. */
  idleEncoderCpu: 100,
  /**
   * 1-minute load below this many per core while behind: the Mac has plenty of room, so the upload is the limit. A
   * `medium` 1080p50 encode held back by the network still uses 2–3 cores, so encoder CPU alone misses that case.
   */
  quietLoadPerCore: 0.5,
  /** A fresh connection is not judged: x264's lookahead starts it slow, and the load average lags. */
  graceMs: 30_000,
  /** Output below this share of the target bitrate is reported as "only X of Y Mbps". */
  shortOutputRatio: 0.95,
} as const;
export const REDACTED = '***';
export const FFMPEG = 'ffmpeg';
/**
 * Homebrew's standard `ffmpeg` formula is built without libsrt (and librist), so it can't send SRT. The
 * homebrew-ffmpeg tap builds the same ffmpeg with them; it compiles from source, so it takes a few minutes.
 */
export const FFMPEG_TAP = 'homebrew-ffmpeg/ffmpeg';
export const FFMPEG_TAP_FORMULA = 'homebrew-ffmpeg/ffmpeg/ffmpeg';
export const FFMPEG_BUILD_OPTIONS: Readonly<Record<string, readonly string[]>> = {
  srt: ['--with-srt'],
  rist: ['--with-srt', '--with-librist'],
};
/** Where Homebrew lives when it isn't on PATH yet (Apple silicon, then Intel). */
export const BREW_PATHS = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew'] as const;

/** Folders checked for ffmpeg after every PATH entry: Homebrew (Apple silicon, Intel) and MacPorts. */
export const FFMPEG_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin'] as const;
/** Points pushlive at one exact ffmpeg binary; same as --ffmpeg. */
export const FFMPEG_ENV = 'PUSHLIVE_FFMPEG';
/** pushlive's own files live in ~/.pushlive. */
export const PUSHLIVE_DIR = '.pushlive';

/**
 * The ready-made ffmpeg pushlive can download: Martin Riedl's static macOS builds (ffmpeg.martin-riedl.de), whose
 * versions.txt shows --enable-libsrt (SRT 1.5.7) and protocols.txt lists srt under Output. GPL v3; downloaded at run
 * time, not shipped with pushlive. URL and SHA256 are pinned: a different file is refused. Keyed by process.arch.
 */
export const OWN_FFMPEG = {
  version: '9.1',
  builds: {
    arm64: {
      url: 'https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/ffmpeg.zip',
      sha256: '1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1',
    },
    x64: {
      url: 'https://ffmpeg.martin-riedl.de/download/macos/amd64/1795212433_9.1/ffmpeg.zip',
      sha256: '35b3d82cccc2c1d644d49d15f5e57eb913a08ef68f798042c90eecec62c51f1e',
    },
  } as Readonly<Record<string, { url: string; sha256: string }>>,
  /** What it can't send (no librist), so pushlive doesn't offer it for these. */
  cannotSend: ['rist'] as readonly string[],
} as const;
export const HOMEBREW_INSTALL = '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"';
/**
 * Flags meant for tools around npx, not for pushlive. On a Mac without Safe-chain, npx passes Safe-chain's flag on to
 * pushlive; dropping it lets one command work on every Mac.
 */
export const IGNORED_ARGS = ['--safe-chain-skip-minimum-package-age'] as const;

export const SCHEMES_TEXT = Object.keys(PROTOCOLS).map((s) => `${s}://`).join(' ');

export const HELP = `Pushlive: push a live test stream to an SRT, RTMP, RTSP, RTP, UDP or TCP URL.

Start here
  pushlive                                      asks you everything, one menu at a time
  pushlive "srt://host:port"                    send a test pattern until you press Ctrl+C
  pushlive "rtmp://host/app/streamkey"          the same over RTMP
  pushlive "srt://host:port" --minutes 30       stop by itself after 30 minutes
  pushlive "srt://host:port" --file video.mp4   loop your own video instead

Options
  --file <path>          loop this video instead of the test pattern
  --once                 with --file: play it once instead of looping
  --minutes <n>          stop after n minutes (default: run until Ctrl+C)
  --bitrate <kbps>       video bitrate (default ${Defaults.bitrateKbps})
  --fps <n>              frames per second (default ${Defaults.fps})
  --height <px>          picture height; width follows the video (default ${Defaults.height})
  --preset <name>        x264 speed: ${PRESETS.join(', ')} (default ${Defaults.preset})
  --gop <seconds>        a keyframe every n seconds (default ${Defaults.gopSeconds})
  --bframes <n>          B-frames (default ${Defaults.bframes}; always 0 with the baseline profile)
  --refs <n>             reference frames (default ${Defaults.refs})
  --profile <name>       H.264 profile: ${PROFILES.join(', ')} (default ${Defaults.profile})
  --audio-bitrate <kbps> AAC bitrate (default ${Defaults.audioKbps})
  --audio-rate <hz>      audio sample rate (default ${Defaults.audioRate})

For scripts and AI assistants
  -y, --yes              no questions: if no ffmpeg here can send the protocol, download a ready-made one
  --json                 one JSON event per line on stdout (start, connected, status, slow, disconnected, end…)
  --ffmpeg <path>        use exactly this ffmpeg (or set ${FFMPEG_ENV})
  --doctor               list every ffmpeg on this Mac and what each can send

  -h, --help             show this help
  -v, --version          show the version

Tips
  Put the URL in quotes. Protocol settings (streamid, passphrase, latency, stream key) go in the URL.
  Supported: ${SCHEMES_TEXT}
  If the link drops, Pushlive reconnects by itself. Passwords and stream keys are shown as ***.
  Needs ffmpeg; if it is missing or can't send SRT, pushlive offers to download a ready-made one or build one with Homebrew.`;
