import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { basename } from 'node:path';
import {
  ANSI,
  Defaults,
  ExitCode,
  FFMPEG,
  Glyph,
  INSTALL_HINT,
  LOG_EVERY_REPORTS,
  Reconnect,
  SLOW_SPEED,
  SPARK_SAMPLES,
} from './constants.js';
import { buildFfmpegArgs, createProgressParser, redactUrl, srtSupported, widthFor, type Progress, type PushOptions } from './ffmpeg.js';
import { card, formatDuration, paint, safeText, say, sparkline } from './format.js';

const ERROR_TAIL_LINES = 2;
const STDERR_KEEP_CHARS = 4000;
const FFMPEG_LOG_PREFIX = /^(\[[^\]]*\]\s*)+/;

type RunOptions = Omit<PushOptions, 'seconds'> & { minutes?: number };
type RunResult = { code: number | null; reason: string; connected: boolean; liveMs: number };

/** Called by cli before pushing. Returns what is wrong, or null when ffmpeg can push SRT. */
export function checkFfmpeg(): string | null {
  const result = spawnSync(FFMPEG, ['-hide_banner', '-protocols'], { encoding: 'utf8' });
  if (result.error) return `ffmpeg is not installed. ${INSTALL_HINT}`;
  if (!srtSupported(result.stdout)) return `Your ffmpeg can't send SRT. ${INSTALL_HINT}`;
  return null;
}

/** Called by cli for --file. Decodes one frame so a bad file fails now, not as a "connection" problem later. */
export function checkVideoFile(file: string): string | null {
  const result = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-map', '0:v:0', '-frames:v', '1', '-f', 'null', '-'], {
    encoding: 'utf8',
  });
  if (result.status === 0) return null;
  const why = cleanLines(result.stderr ?? '').at(-1) ?? 'no video found';
  return `Can't play ${safeText(basename(file))} as a video: ${why}`;
}

/** Called by cli. Pushes until Ctrl+C, until `minutes` runs out, or until the link keeps failing. */
export async function push(options: RunOptions, version: string): Promise<ExitCode> {
  const deadline = options.minutes ? Date.now() + options.minutes * 60_000 : undefined;
  let child: ChildProcess | undefined;
  let stopping = false;
  let wake: (() => void) | undefined;

  const stop = () => {
    if (stopping) return void child?.kill('SIGKILL');
    stopping = true;
    child?.kill('SIGINT');
    wake?.();
  };
  // If node itself dies (uncaught error, closed pipe), never leave ffmpeg streaming on its own.
  const killChild = () => void child?.kill('SIGKILL');
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('exit', killChild);
  process.stderr.on('error', stop);

  printHeader(options, version);

  let quickFailures = 0;
  let connections = 0;
  let liveMs = 0;
  const summary = () =>
    `Streamed ${formatDuration(liveMs)}${connections > 1 ? ` ${Glyph.dot} ${plural(connections - 1, 'reconnect')}` : ''}`;

  try {
    while (!stopping) {
      const seconds = deadline ? Math.ceil((deadline - Date.now()) / 1000) : undefined;
      if (seconds !== undefined && seconds <= 0) break;

      const run = await runOnce(buildFfmpegArgs({ ...options, seconds }), options.url, (c) => (child = c));
      child = undefined;
      liveMs += run.liveMs;
      if (run.connected) connections++;
      if (stopping) break;
      if (run.code === 0 && deadline && Date.now() >= deadline - 1000) break;

      quickFailures = run.liveMs >= Reconnect.healthyRunMs ? 0 : quickFailures + 1;
      say(Glyph.fail, 'red', `${run.connected ? 'Connection lost' : 'Could not connect'}: ${run.reason}`);
      if (quickFailures >= Reconnect.maxQuickFailures) {
        say(Glyph.fail, 'red', paint('bold', `Gave up after ${quickFailures} failed attempts in a row.`));
        console.error(paint('dim', '  Check the URL, and that the receiver is running and expecting a stream.'));
        return ExitCode.Failed;
      }
      if (deadline && Date.now() + Reconnect.delayMs >= deadline) break;
      const streak = quickFailures ? paint('dim', ` (${quickFailures} failed in a row, gives up at ${Reconnect.maxQuickFailures})`) : '';
      say(Glyph.retry, 'yellow', `Reconnecting in ${Reconnect.delayMs / 1000} s${streak}`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Reconnect.delayMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      wake = undefined;
    }

    if (stopping) {
      say(Glyph.stop, 'cyan', `Stopped. ${paint('dim', summary())}`);
      return ExitCode.Ok;
    }
    if (liveMs === 0) {
      say(Glyph.fail, 'red', paint('bold', 'Time ran out before the stream ever got through.'));
      return ExitCode.Failed;
    }
    say(Glyph.ok, 'green', `Done. ${paint('dim', summary())}`);
    return ExitCode.Ok;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    process.off('exit', killChild);
    process.stderr.off('error', stop);
  }
}

function printHeader(o: RunOptions, version: string): void {
  const size = o.file ? `${o.height}p` : `${widthFor(o.height)}×${o.height}`;
  const d = ` ${Glyph.dot} `;
  console.error(`\n  ${paint('magenta', Glyph.logo)} ${paint('bold', 'Pushlive')} ${paint('dim', version)}\n`);
  console.error(
    card([
      ['Target', paint('cyan', safeText(redactUrl(o.url)))],
      ['Source', o.file ? safeText(basename(o.file)) + paint('dim', ' (looped)') : `Test pattern with a ${Defaults.toneHz / 1000} kHz tone`],
      ['Video', [size, `${o.fps} fps`, 'H.264', `${o.bitrateKbps / 1000} Mbps`, `keyframe every ${Defaults.gopSeconds} s`].join(d)],
      ['Audio', ['AAC', `${Defaults.audioKbps} kbps`, `${Defaults.audioRate / 1000} kHz stereo`].join(d)],
      ['Runs', o.minutes ? `for ${plural(o.minutes, 'minute')}` : `until you press ${paint('bold', 'Ctrl+C')}`],
    ]),
  );
  console.error('');
}

function runOnce(args: string[], url: string, onSpawn: (child: ChildProcess) => void): Promise<RunResult> {
  return new Promise((resolve) => {
    say(Glyph.waiting, 'dim', paint('dim', `Connecting to ${hostOf(url)}…`));
    const child = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    onSpawn(child);
    let connectedAt: number | undefined;
    let reports = 0;
    let statusDrawn = false;
    let stderr = '';
    const rates: number[] = [];
    let previous: { bytes: number; us: number } | undefined;

    child.stdout?.setEncoding('utf8').on(
      'data',
      createProgressParser((p) => {
        // The first progress report (after ~1 s) is the first sign that SRT accepted the stream.
        if (connectedAt === undefined) {
          connectedAt = Date.now();
          say(Glyph.ok, 'green', 'Connected');
        }
        // ffmpeg's own `bitrate` is a running average; the rate since the last report shows real dips.
        const sample = { bytes: Number(p.total_size), us: Number(p.out_time_us) };
        if (previous && sample.us > previous.us && sample.bytes >= previous.bytes) {
          rates.push(((sample.bytes - previous.bytes) * 8000) / (sample.us - previous.us));
          if (rates.length > SPARK_SAMPLES) rates.shift();
        }
        if (Number.isFinite(sample.bytes) && Number.isFinite(sample.us)) previous = sample;
        if (process.stderr.isTTY || reports++ % LOG_EVERY_REPORTS === 0) {
          statusDrawn = writeStatus(p, Date.now() - connectedAt, rates) || statusDrawn;
        }
      }),
    );
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_KEEP_CHARS);
    });

    const finish = (code: number | null, fallback: string) => {
      if (statusDrawn) process.stderr.write('\n');
      // Once trimmed, the first line may start mid-way through `passphrase=…`; drop it rather than risk the value.
      const kept = stderr.length >= STDERR_KEEP_CHARS ? stderr.slice(stderr.indexOf('\n') + 1) : stderr;
      const reason = redactUrl(cleanLines(kept).slice(-ERROR_TAIL_LINES).join(' | ')) || fallback;
      resolve({ code, reason, connected: connectedAt !== undefined, liveMs: connectedAt ? Date.now() - connectedAt : 0 });
    };
    child.on('error', (err) => finish(null, err.message));
    child.on('close', (code) => finish(code, `ffmpeg exited with code ${code}`));
  });
}

/** ffmpeg stderr as plain, unique lines: no `[out#0/mpegts @ 0x…]` prefixes, no control characters. */
function cleanLines(text: string): string[] {
  const lines = text.split('\n').map((l) => safeText(l.replace(FFMPEG_LOG_PREFIX, '')).trim()).filter(Boolean);
  return [...new Set(lines)];
}

/** Returns true when it drew the in-place line (a terminal), false when it printed a log line. */
function writeStatus(p: Progress, liveMs: number, rates: number[]): boolean {
  const mbps = (rates.at(-1) ?? Number.parseFloat(p.bitrate ?? '')) / 1000;
  const fps = Number.parseFloat(p.fps ?? '');
  const speed = Number.parseFloat(p.speed ?? '');
  const dropped = Number.parseInt(p.drop_frames ?? '0', 10) || 0;
  const line = [
    `${paint('red', Glyph.live)} ${paint('bold', 'LIVE')} ${formatDuration(liveMs)}`,
    `${Number.isFinite(fps) ? Math.round(fps) : '–'} fps`,
    `${Number.isFinite(mbps) ? mbps.toFixed(1) : '–'} Mbps ${paint('cyan', sparkline(rates))}`,
    Number.isFinite(speed) ? (speed < SLOW_SPEED ? paint('yellow', `${speed.toFixed(2)}× slow`) : `${speed.toFixed(2)}×`) : '–×',
    dropped ? paint('red', `${dropped} dropped`) : paint('dim', '0 dropped'),
  ].join('  ');
  if (process.stderr.isTTY) {
    process.stderr.write(`\r${line}${ANSI.clearLine}`);
    return true;
  }
  console.error(line);
  return false;
}

/** `host:port` for the connecting line; the full URL is already in the header. */
function hostOf(url: string): string {
  return safeText(redactUrl(url.replace(/^srt:\/\//i, '').split(/[?&/#]/).at(0) ?? ''));
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
