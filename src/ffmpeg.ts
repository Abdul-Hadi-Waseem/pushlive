import { Defaults, NO_BFRAMES_PROFILE, PROTOCOLS, REDACTED, SECRET_PARAMS, TS_PIDS, type Protocol } from './constants.js';

/** Everything that shapes the encode; the flags and the interactive menus both produce this. */
export type EncodeOptions = {
  bitrateKbps: number;
  fps: number;
  height: number;
  preset: string;
  gopSeconds: number;
  bframes: number;
  refs: number;
  profile: string;
  audioKbps: number;
  audioRate: number;
};

export type PushOptions = EncodeOptions & {
  url: string;
  file?: string;
  /** With `file`: play it once instead of looping. */
  once?: boolean;
  /** Stop after this many seconds; omit to run until stopped. */
  seconds?: number;
};

/** What push() takes: a whole session, limited by minutes rather than a per-attempt -t. */
export type RunOptions = Omit<PushOptions, 'seconds'> & { minutes?: number };

export const DEFAULT_ENCODE: EncodeOptions = {
  bitrateKbps: Defaults.bitrateKbps,
  fps: Defaults.fps,
  height: Defaults.height,
  preset: Defaults.preset,
  gopSeconds: Defaults.gopSeconds,
  bframes: Defaults.bframes,
  refs: Defaults.refs,
  profile: Defaults.profile,
  audioKbps: Defaults.audioKbps,
  audioRate: Defaults.audioRate,
};

export type Progress = Record<string, string>;

const URL_PATTERN = /^([a-z][a-z0-9+.-]*):\/\/(.+)$/is;
/** The password runs from the first `:` of the login to the last `@` before the path. */
const USERINFO_PASSWORD = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/@:?#]*:)[^\s/?#]*@/gi;
/** `rtmp://host/app/KEY`: the last path segment after at least one app segment is the stream key. */
const RTMP_STREAM_KEY = /(\brtmp[a-z]*:\/\/[^\s/?#]+\/(?:[^\s/?#]+\/)+)[^\s/?#"'|&]+/gi;

/** The lower-case scheme of a URL with something after `://`, e.g. `srt`; undefined otherwise. */
export function schemeOf(url: string): string | undefined {
  return URL_PATTERN.exec(url)?.[1]?.toLowerCase();
}

/** Called by cli, push and the menus. The protocol for a URL, or undefined when pushlive can't send to that scheme. */
export function protocolOf(url: string): Protocol | undefined {
  const scheme = schemeOf(url);
  return scheme ? PROTOCOLS[scheme] : undefined;
}

/**
 * Called by buildFfmpegArgs. Appends each default the URL doesn't already set.
 * Works on the raw string so values like a streamid with `#` or `:` pass through byte for byte.
 */
export function withDefaults(url: string, defaults: Record<string, string>): string {
  const [base, query = ''] = splitOnce(url, '?');
  const present = new Set(query.split('&').filter(Boolean).map((pair) => splitOnce(pair, '=')[0].toLowerCase()));
  const missing = Object.entries(defaults)
    .filter(([key]) => !present.has(key))
    .map(([key, value]) => `${key}=${value}`);
  const params = [query, ...missing].filter(Boolean).join('&');
  return params ? `${base}?${params}` : base;
}

/**
 * Called before printing anything that may contain a URL. Hides the password in `user:pass@`, an RTMP stream key,
 * and values of query parameters whose name has secret, token, key, pass, auth or sign in it up to the next `&` or line end, whether the key follows `?`, `&`,
 * a space, a quote or starts the text (a URL split across two arguments).
 */
export function redactUrl(text: string): string {
  const params = new RegExp(`(^|[?&\\s"'])([\\w.-]*(?:${SECRET_PARAMS.join('|')})[\\w.-]*=)[^&\\n]*`, 'gi');
  return text
    .replace(USERINFO_PASSWORD, `$1${REDACTED}@`)
    .replace(RTMP_STREAM_KEY, `$1${REDACTED}`)
    .replace(params, `$1$2${REDACTED}`);
}

/** Called by push. 16:9 width for the test pattern, rounded to an even number for yuv420p. */
export function widthFor(height: number): number {
  return Math.round((height * 16) / 9 / 2) * 2;
}

/** Called by push. The full ffmpeg argument list for one connection attempt. */
export function buildFfmpegArgs(o: PushOptions): string[] {
  const protocol = protocolOf(o.url);
  if (!protocol) throw new Error(`Unsupported URL: ${redactUrl(o.url)}`);
  const gop = String(o.fps * o.gopSeconds);
  const bframes = o.profile === NO_BFRAMES_PROFILE ? 0 : o.bframes;
  // Decode files on the Mac's video chip (VideoToolbox); ffmpeg falls back to software when it can't.
  const input = o.file
    ? ['-hwaccel', 'videotoolbox', '-re', ...(o.once ? [] : ['-stream_loop', '-1']), '-i', o.file, '-map', '0:v:0', '-map', '0:a:0?']
    : [
        '-re', '-f', 'lavfi', '-i', `testsrc2=size=${widthFor(o.height)}x${o.height}:rate=${o.fps}`,
        '-re', '-f', 'lavfi', '-i', `sine=frequency=${Defaults.toneHz}:sample_rate=${o.audioRate}`,
        '-map', '0:v:0', '-map', '1:a:0',
      ];
  const pids = protocol.muxer === 'mpegts' || protocol.muxer === 'rtp_mpegts'
    ? ['-streamid', `0:${TS_PIDS.video}`, '-streamid', `1:${TS_PIDS.audio}`]
    : [];
  return [
    '-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-stats_period', '1',
    ...input,
    '-vf', `scale=-2:${o.height},fps=${o.fps},format=yuv420p`,
    '-c:v', 'libx264', '-preset', o.preset, '-profile:v', o.profile,
    '-b:v', `${o.bitrateKbps}k`, '-maxrate', `${o.bitrateKbps}k`, '-bufsize', `${o.bitrateKbps * 2}k`,
    '-g', gop, '-keyint_min', gop, '-sc_threshold', '0', '-bf', String(bframes), '-refs', String(o.refs),
    '-c:a', 'aac', '-b:a', `${o.audioKbps}k`, '-ar', String(o.audioRate), '-ac', '2',
    ...(o.seconds ? ['-t', String(o.seconds)] : []),
    ...pids,
    ...protocol.extraArgs,
    '-f', protocol.muxer, withDefaults(o.url, protocol.urlDefaults),
  ];
}

/** Called by push. Feeds `-progress` output; calls onBlock once per complete key=value block. */
export function createProgressParser(onBlock: (p: Progress) => void): (chunk: string) => void {
  let buffer = '';
  let block: Progress = {};
  return (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const [key, value = ''] = splitOnce(line.trim(), '=');
      if (!key) continue;
      block[key] = value.trim();
      if (key === 'progress') {
        onBlock(block);
        block = {};
      }
    }
  };
}

/** Called by push. True when `ffmpeg -protocols` lists this protocol under Output. */
export function canSend(protocolsOutput: string, protocol: string): boolean {
  const lines = protocolsOutput.split('\n').map((l) => l.trim());
  const outputAt = lines.indexOf('Output:');
  return outputAt >= 0 && lines.slice(outputAt + 1).includes(protocol);
}

function splitOnce(text: string, sep: string): [string, string | undefined] {
  const at = text.indexOf(sep);
  return at < 0 ? [text, undefined] : [text.slice(0, at), text.slice(at + sep.length)];
}
