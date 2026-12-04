import { askText, choose, listVideos, tilde, type Choice, type Io } from './ask.js';
import { Defaults, ENCODE_FLAGS, Limits, Menu, NO_BFRAMES_PROFILE, PRESETS, PROFILES, PROTOCOLS, type Protocol } from './constants.js';
import { DEFAULT_ENCODE, protocolOf, redactUrl, schemeOf, withDefaults, type EncodeOptions, type RunOptions } from './ffmpeg.js';
import { paint } from './format.js';
import { parseChoice, parseFile, parseNumber, type Bounds } from './options.js';

/** What to type for each protocol, shown next to it in the first menu. */
const PROTOCOL_HINT: Record<string, string> = {
  srt: 'srt://host:port',
  rtmp: 'rtmp://host/app + stream key',
  rtmps: 'rtmps://host/app + stream key',
  rtsp: 'rtsp://host:port/path',
  rtp: 'rtp://host:port',
  udp: 'udp://host:port',
  tcp: 'tcp://host:port',
  rist: 'rist://host:port',
};

/**
 * Called by cli when pushlive runs with no URL in a terminal. Asks only what applies: SRT latency and stream ID for SRT,
 * the stream key for RTMP, loop-or-once for a file, B-frames unless the profile is baseline. Whether ffmpeg can send
 * the chosen protocol is checked afterwards by cli, which offers to install one that can.
 */
export async function runWizard(io: Io): Promise<{ options: RunOptions; protocol: Protocol }> {
  io.output.write(`\n  ${paint('bold', 'Pushlive')} ${paint('dim', 'asks a few questions. Enter keeps the default each time.')}\n\n`);

  const url = await askUrl(io);
  const protocol = protocolOf(url);
  if (!protocol) throw new Error(`Unsupported URL: ${redactUrl(url)}`);

  const { file, once } = await askSource(io);

  const minutes = (
    await choose<number | undefined>(
      io,
      'Run for',
      [{ label: 'Until Ctrl+C', value: undefined }, ...Menu.minutes.map((n) => ({ label: `${n} minutes`, value: n }))],
      0,
      (text) => parseNumber('Minutes', text, Limits.minutes, { integer: false }),
    )
  ).value;

  const fps = await pickNumber(io, 'FPS', Menu.fps, Defaults.fps, Limits.fps);
  const height = await pickNumber(io, 'Height (px, width follows)', Menu.height, Defaults.height, Limits.height, '', true);
  const bitrateKbps = await pickNumber(io, 'Video bitrate', Menu.bitrateKbps, Defaults.bitrateKbps, Limits.bitrateKbps, ' kbps');
  const preset = await pickWord(io, 'x264 preset', PRESETS, Defaults.preset);
  const profile = await pickWord(io, 'H.264 profile', PROFILES, Defaults.profile);
  const gopSeconds = await pickNumber(io, 'Keyframe every', Menu.gopSeconds, Defaults.gopSeconds, Limits.gopSeconds, ' s');
  const bframes = profile === NO_BFRAMES_PROFILE ? 0 : await pickNumber(io, 'B-frames', Menu.bframes, Defaults.bframes, Limits.bframes);
  const refs = await pickNumber(io, 'Reference frames', Menu.refs, Defaults.refs, Limits.refs);
  const audioKbps = await pickNumber(io, 'Audio bitrate', Menu.audioKbps, Defaults.audioKbps, Limits.audioKbps, ' kbps');
  const audioRate = await pickNumber(io, 'Audio sample rate', Menu.audioRate, Defaults.audioRate, Limits.audioRate, ' Hz');

  const options: RunOptions = {
    url, file, once, minutes, fps, height, bitrateKbps, preset, profile, gopSeconds, bframes, refs, audioKbps, audioRate,
  };
  io.output.write(`\n  ${paint('dim', 'Same push next time (secrets hidden):')}\n  ${commandFor(options)}\n`);
  return { options, protocol };
}

/**
 * What to push: the test pattern (Enter), one of the newest videos on this Mac, or any path typed under Custom…; then
 * loop or play once. Also called by cli when a URL was given without --file.
 */
export async function askSource(io: Io): Promise<{ file?: string; once?: boolean }> {
  const source = await choose<string | undefined>(
    io,
    'Source (video to push)',
    [
      { label: `Test pattern with a ${Defaults.toneHz / 1000} kHz tone`, summary: 'test pattern', value: undefined },
      ...listVideos().map((path) => ({ label: tilde(path), value: path })),
    ],
    0,
    parseFile,
  );
  const file = source.value;
  if (!file) return {};
  const once = (await choose(io, 'Loop the file?', [{ label: 'Loop forever', value: false }, { label: 'Play it once', value: true }], 0)).value;
  return { file, once };
}

/**
 * The URL, plus the settings that belong to its protocol. Most people have a URL to paste, so that comes first and the
 * protocol is read from it; an empty answer opens the protocol menu instead.
 */
async function askUrl(io: Io): Promise<string> {
  const isRtmp = (s: string | undefined) => s === 'rtmp' || s === 'rtmps';
  const pasted = await askText(
    io,
    `  URL to push to ${paint('dim', '(paste it, or press Enter to pick a protocol)')}: `,
    (text) => (text.trim() === '' ? undefined : checkUrl(text)),
  );
  let url = pasted;
  if (url === undefined) {
    const scheme = (
      await choose<string>(
        io,
        'Protocol',
        Menu.protocols.map((s) => ({
          label: `${(PROTOCOLS[s]?.label ?? s).padEnd(6)} ${paint('dim', PROTOCOL_HINT[s] ?? '')}`,
          summary: PROTOCOLS[s]?.label,
          value: s,
        })),
        0,
      )
    ).value;
    url = await askText(io, `  ${isRtmp(scheme) ? 'Server URL' : 'URL'}: `, checkUrl, `${scheme}://`);
  }
  const scheme = schemeOf(url);

  if (scheme === 'srt') {
    if (!hasParam(url, 'latency')) {
      const ms = await pickNumber(io, 'SRT latency', Menu.srtLatencyMs, Defaults.srtLatencyMs, Limits.srtLatencyMs, ' ms');
      url = withDefaults(url, { latency: String(ms * 1000) });
    }
    if (!hasParam(url, 'streamid')) {
      const id = await askText(io, `  SRT stream ID ${paint('dim', '(Enter = none)')}: `, (t) => t.trim());
      if (id) url = withDefaults(url, { streamid: id });
    }
  }
  // A pasted rtmp://host/app/key already has its key; only ask when the URL stops at the app.
  if (isRtmp(scheme) && (pasted === undefined || !/^rtmps?:\/\/[^/]+\/[^/]+\/[^/]+/i.test(url))) {
    const key = await askText(io, `  Stream key ${paint('dim', '(Enter = none, or it is already in the URL)')}: `, (t) => t.trim());
    if (key) url = `${url.replace(/\/+$/, '')}/${key}`;
  }
  return url;
}

function checkUrl(text: string): string {
  const url = text.trim();
  if (!protocolOf(url)) {
    throw new Error(`Enter a full URL starting with one of: ${Object.keys(PROTOCOLS).map((s) => `${s}://`).join(' ')}`);
  }
  return url;
}

function hasParam(url: string, key: string): boolean {
  return new RegExp(`[?&]${key}=`, 'i').test(url);
}

async function pickNumber(
  io: Io,
  prompt: string,
  list: readonly number[],
  fallback: number,
  bounds: Bounds,
  unit = '',
  even = false,
): Promise<number> {
  const choices: Choice<number>[] = list.map((n) => ({ label: `${n}${unit}`, value: n }));
  const at = Math.max(0, list.indexOf(fallback));
  return (await choose(io, prompt, choices, at, (text) => parseNumber(prompt, text, bounds, { even }))).value;
}

async function pickWord<T extends string>(io: Io, prompt: string, list: readonly T[], fallback: T): Promise<T> {
  const choices = list.map((w) => ({ label: w, value: w }));
  return (await choose(io, prompt, choices, Math.max(0, list.indexOf(fallback)), (text) => parseChoice(prompt, text, list))).value;
}

/** The flags that reproduce these options; only settings that differ from the defaults. Secrets come out as ***. */
export function commandFor(o: RunOptions): string {
  const parts = ['pushlive', shellQuote(redactUrl(o.url))];
  if (o.file) parts.push('--file', shellQuote(o.file));
  if (o.once) parts.push('--once');
  if (o.minutes) parts.push('--minutes', String(o.minutes));
  for (const key of Object.keys(ENCODE_FLAGS) as (keyof EncodeOptions)[]) {
    if (o[key] !== DEFAULT_ENCODE[key]) parts.push(`--${ENCODE_FLAGS[key]}`, String(o[key]));
  }
  return parts.join(' ');
}

/** Single quotes keep the shell from touching `?`, `&`, `$` or spaces; an embedded `'` becomes `'\''`. */
function shellQuote(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}
