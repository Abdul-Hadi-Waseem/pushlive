import { Defaults, REDACTED, SECRET_PARAMS, SRT_SCHEME, SrtDefaults } from './constants.js';

export type PushOptions = {
  url: string;
  file?: string;
  bitrateKbps: number;
  fps: number;
  height: number;
  /** Stop after this many seconds; omit to run until stopped. */
  seconds?: number;
};

export type Progress = Record<string, string>;

/** Called by cli. True for `srt://host...`. */
export function isSrtUrl(url: string): boolean {
  return url.toLowerCase().startsWith(`${SRT_SCHEME}//`) && url.length > `${SRT_SCHEME}//`.length;
}

/**
 * Called by buildFfmpegArgs. Appends each SrtDefaults key the URL doesn't already set.
 * Works on the raw string so values like a streamid with `#` or `:` pass through byte for byte.
 */
export function withSrtDefaults(url: string): string {
  const [base, query = ''] = splitOnce(url, '?');
  const present = new Set(query.split('&').filter(Boolean).map((pair) => splitOnce(pair, '=')[0].toLowerCase()));
  const missing = Object.entries(SrtDefaults)
    .filter(([key]) => !present.has(key))
    .map(([key, value]) => `${key}=${value}`);
  const params = [query, ...missing].filter(Boolean).join('&');
  return params ? `${base}?${params}` : base;
}

/**
 * Called before printing anything that may contain the URL. Hides passphrase values up to the next `&` or line end,
 * whether the key follows `?`, `&`, a space, a quote or starts the text (a URL split across two arguments).
 */
export function redactUrl(text: string): string {
  return SECRET_PARAMS.reduce(
    (out, key) => out.replace(new RegExp(`(^|[?&\\s"'])(${key}=)[^&\\n]*`, 'gi'), `$1$2${REDACTED}`),
    text,
  );
}

/** Called by push. 16:9 width for the test pattern, rounded to an even number for yuv420p. */
export function widthFor(height: number): number {
  return Math.round((height * 16) / 9 / 2) * 2;
}

/** Called by push. The full ffmpeg argument list for one connection attempt. */
export function buildFfmpegArgs(o: PushOptions): string[] {
  const gop = String(o.fps * Defaults.gopSeconds);
  const input = o.file
    ? ['-re', '-stream_loop', '-1', '-i', o.file, '-map', '0:v:0', '-map', '0:a:0?']
    : [
        '-re', '-f', 'lavfi', '-i', `testsrc2=size=${widthFor(o.height)}x${o.height}:rate=${o.fps}`,
        '-re', '-f', 'lavfi', '-i', `sine=frequency=${Defaults.toneHz}:sample_rate=${Defaults.audioRate}`,
        '-map', '0:v:0', '-map', '1:a:0',
      ];
  return [
    '-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-stats_period', '1',
    ...input,
    '-vf', `scale=-2:${o.height},fps=${o.fps},format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-profile:v', 'high',
    '-b:v', `${o.bitrateKbps}k`, '-maxrate', `${o.bitrateKbps}k`, '-bufsize', `${o.bitrateKbps * 2}k`,
    '-g', gop, '-keyint_min', gop, '-sc_threshold', '0', '-bf', '1', '-refs', '3',
    '-c:a', 'aac', '-b:a', `${Defaults.audioKbps}k`, '-ar', String(Defaults.audioRate), '-ac', '2',
    ...(o.seconds ? ['-t', String(o.seconds)] : []),
    '-f', 'mpegts', withSrtDefaults(o.url),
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

/** Called by push. True when `ffmpeg -protocols` lists srt under Output. */
export function srtSupported(protocolsOutput: string): boolean {
  const lines = protocolsOutput.split('\n').map((l) => l.trim());
  const outputAt = lines.indexOf('Output:');
  return outputAt >= 0 && lines.slice(outputAt + 1).includes('srt');
}

function splitOnce(text: string, sep: string): [string, string | undefined] {
  const at = text.indexOf(sep);
  return at < 0 ? [text, undefined] : [text.slice(0, at), text.slice(at + sep.length)];
}
