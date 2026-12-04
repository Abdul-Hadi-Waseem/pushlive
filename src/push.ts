import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { basename } from 'node:path';
import {
  ANSI,
  Defaults,
  ExitCode,
  Glyph,
  LOG_EVERY_REPORTS,
  MUXER_LABEL,
  NO_BFRAMES_PROFILE,
  Reconnect,
  SLOW_SPEED,
  SLOW_TIP_AFTER,
  SPARK_SAMPLES,
  type Protocol,
} from './constants.js';
import { buildFfmpegArgs, createProgressParser, redactUrl, widthFor, type Progress, type RunOptions } from './ffmpeg.js';
import { tilde } from './ask.js';
import { ffmpegPath, versionOf } from './ffmpeg-bin.js';
import { card, emit, formatDuration, human, isJsonMode, paint, safeText, say, sparkline } from './format.js';
import { isSlowReport, readMachine, reportSpeed, slowCause, slowTip } from './slow.js';

const ERROR_TAIL_LINES = 2;
const STDERR_KEEP_CHARS = 4000;
const FFMPEG_LOG_PREFIX = /^(\[[^\]]*\]\s*)+/;
type RunResult = { code: number | null; reason: string; connected: boolean; liveMs: number };
/** Shared across connection attempts so the falling-behind tip is shown once per session. */
type Session = { slowTipShown: boolean; preset: string; targetKbps: number };

/** Called by cli for --file. Decodes one frame so a bad file fails now, not as a "connection" problem later. */
export function checkVideoFile(file: string): string | null {
  const result = spawnSync(ffmpegPath(), ['-v', 'error', '-i', file, '-map', '0:v:0', '-frames:v', '1', '-f', 'null', '-'], {
    encoding: 'utf8',
  });
  if (result.status === 0) return null;
  const why = cleanLines(result.stderr ?? '').at(-1) ?? 'no video found';
  return `Can't play ${safeText(basename(file))} as a video: ${why}`;
}

/** Called by cli. Pushes until Ctrl+C, until `minutes` runs out, or until the link keeps failing. */
export async function push(options: RunOptions, protocol: Protocol, version: string): Promise<ExitCode> {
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
  process.on('SIGHUP', stop);
  process.on('exit', killChild);
  process.stderr.on('error', stop);

  printHeader(options, protocol, version);

  const session: Session = { slowTipShown: false, preset: options.preset, targetKbps: options.bitrateKbps };
  const [lostText, failedText] = protocol.connected ? ['Connection lost', 'Could not connect'] : ['Sending stopped', 'Could not send'];
  let quickFailures = 0;
  let connections = 0;
  let liveMs = 0;
  const summary = () =>
    `Streamed ${formatDuration(liveMs)}${connections > 1 ? ` ${Glyph.dot} ${plural(connections - 1, 'reconnect')}` : ''}`;
  /** The last event of every run, for --json. */
  const end = (result: 'done' | 'stopped' | 'failed', code: ExitCode, reason?: string): ExitCode => {
    emit('end', { result, exit_code: code, streamed_s: Math.round(liveMs / 1000), reconnects: Math.max(0, connections - 1), ...(reason ? { reason } : {}) });
    return code;
  };

  try {
    while (!stopping) {
      const seconds = deadline ? Math.ceil((deadline - Date.now()) / 1000) : undefined;
      if (seconds !== undefined && seconds <= 0) break;

      const run = await runOnce(buildFfmpegArgs({ ...options, seconds }), options.url, protocol, session, (c) => (child = c));
      child = undefined;
      liveMs += run.liveMs;
      if (run.connected) connections++;
      if (stopping) break;
      // ffmpeg ends cleanly when --once reaches the end of the file or -t reaches the deadline.
      if (run.code === 0 && (options.once || (deadline && Date.now() >= deadline - 1000))) break;

      quickFailures = run.liveMs >= Reconnect.healthyRunMs ? 0 : quickFailures + 1;
      emit('disconnected', { was_connected: run.connected, reason: run.reason });
      say(Glyph.fail, 'red', `${run.connected ? lostText : failedText}: ${run.reason}`);
      if (quickFailures >= Reconnect.maxQuickFailures) {
        say(Glyph.fail, 'red', paint('bold', `Gave up after ${quickFailures} failed attempts in a row.`));
        human(paint('dim', '  Check the URL, and that the receiver is running and expecting a stream.'));
        return end('failed', ExitCode.Failed, `gave up after ${quickFailures} failed attempts in a row: ${run.reason}`);
      }
      if (deadline && Date.now() + Reconnect.delayMs >= deadline) break;
      emit('retry', { in_s: Reconnect.delayMs / 1000, failed_in_a_row: quickFailures, gives_up_at: Reconnect.maxQuickFailures });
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
      return end('stopped', ExitCode.Ok);
    }
    if (liveMs === 0) {
      say(Glyph.fail, 'red', paint('bold', 'Time ran out before the stream ever got through.'));
      return end('failed', ExitCode.Failed, 'time ran out before the stream ever got through');
    }
    say(Glyph.ok, 'green', `Done. ${paint('dim', summary())}`);
    return end('done', ExitCode.Ok);
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    process.off('SIGHUP', stop);
    process.off('exit', killChild);
    process.stderr.off('error', stop);
  }
}

function printHeader(o: RunOptions, protocol: Protocol, version: string): void {
  const size = o.file ? `${o.height}p` : `${widthFor(o.height)}×${o.height}`;
  const d = ` ${Glyph.dot} `;
  const noHandshake = protocol.connected
    ? ''
    : paint('dim', `  (no handshake: pushlive can't tell whether anything receives it)`);
  const bframes = o.profile === NO_BFRAMES_PROFILE ? 0 : o.bframes;
  emit('start', {
    version,
    target: safeText(redactUrl(o.url)),
    protocol: protocol.label,
    container: MUXER_LABEL[protocol.muxer],
    has_handshake: protocol.connected,
    source: o.file ? { file: o.file, loop: !o.once } : { test_pattern: true },
    video: { width: o.file ? null : widthFor(o.height), height: o.height, fps: o.fps, bitrate_kbps: o.bitrateKbps, gop_s: o.gopSeconds },
    encoder: { preset: o.preset, profile: o.profile, bframes, refs: o.refs },
    audio: { codec: 'aac', bitrate_kbps: o.audioKbps, sample_rate: o.audioRate },
    ffmpeg: { path: ffmpegPath(), version: versionOf(ffmpegPath()) },
    minutes: o.minutes ?? null,
  });
  human(`\n  ${paint('magenta', Glyph.logo)} ${paint('bold', 'Pushlive')} ${paint('dim', version)}\n`);
  human(
    card([
      ['Target', paint('cyan', safeText(redactUrl(o.url)))],
      ['Protocol', `${protocol.label}${d}${MUXER_LABEL[protocol.muxer]}${noHandshake}`],
      ['Source', o.file
        ? safeText(basename(o.file)) + paint('dim', o.once ? ' (played once)' : ' (looped)')
        : `Test pattern with a ${Defaults.toneHz / 1000} kHz tone`],
      ['Video', [size, `${o.fps} fps`, 'H.264', `${o.bitrateKbps / 1000} Mbps`, `keyframe every ${o.gopSeconds} s`].join(d)],
      ['Encoder', [`x264 ${o.preset}`, `${o.profile} profile`, plural(bframes, 'B-frame'), plural(o.refs, 'ref frame')].join(d)],
      ['Audio', ['AAC', `${o.audioKbps} kbps`, `${o.audioRate / 1000} kHz stereo`].join(d)],
      ['ffmpeg', `${safeText(tilde(ffmpegPath()))} ${paint('dim', `(${versionOf(ffmpegPath())})`)}`],
      ['Runs', o.minutes ? `for ${plural(o.minutes, 'minute')}` : `until you press ${paint('bold', 'Ctrl+C')}`],
    ]),
  );
  human('');
}

function runOnce(
  args: string[],
  url: string,
  protocol: Protocol,
  session: Session,
  onSpawn: (child: ChildProcess) => void,
): Promise<RunResult> {
  return new Promise((resolve) => {
    emit('connecting', { host: hostOf(url) });
    say(Glyph.waiting, 'dim', paint('dim', `${protocol.connected ? 'Connecting to' : 'Sending to'} ${hostOf(url)}…`));
    const child = spawn(ffmpegPath(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    onSpawn(child);
    let connectedAt: number | undefined;
    let reports = 0;
    let slowReports = 0;
    let statusDrawn = false;
    let stderr = '';
    const rates: number[] = [];
    let previous: { bytes: number; us: number; at: number } | undefined;

    child.stdout?.setEncoding('utf8').on(
      'data',
      createProgressParser((p) => {
        // The first progress report (after ~1 s) is the first sign that the receiver accepted the stream.
        if (connectedAt === undefined) {
          connectedAt = Date.now();
          // UDP/RTP have no handshake: "connected" there only means ffmpeg started sending.
          emit('connected', { has_handshake: protocol.connected });
          say(Glyph.ok, 'green', protocol.connected ? 'Connected' : 'Sending');
        }
        const sample = { bytes: Number(p.total_size), us: Number(p.out_time_us), at: Date.now() };
        const speed = reportSpeed(previous, sample);
        slowReports = isSlowReport(speed, sample.at - connectedAt) ? slowReports + 1 : 0;
        if (slowReports >= SLOW_TIP_AFTER && !session.slowTipShown) {
          session.slowTipShown = true;
          if (statusDrawn) process.stderr.write('\n');
          // `rates` are per second of video; at speed < 1 only that fraction leaves the Mac each real second.
          const outKbps = (rates.reduce((a, b) => a + b, 0) / rates.length) * speed;
          const cause = slowCause(readMachine(child.pid));
          const message = slowTip(cause, { preset: session.preset, targetKbps: session.targetKbps, outKbps });
          emit('slow', {
            cause,
            speed,
            out_mbps: Number.isFinite(outKbps) ? Number((outKbps / 1000).toFixed(1)) : null,
            target_mbps: session.targetKbps / 1000,
            message,
          });
          say(Glyph.retry, 'yellow', message);
        }
        // ffmpeg's own `bitrate` is a running average; the rate since the last report shows real dips.
        if (previous && sample.us > previous.us && sample.bytes >= previous.bytes) {
          rates.push(((sample.bytes - previous.bytes) * 8000) / (sample.us - previous.us));
          if (rates.length > SPARK_SAMPLES) rates.shift();
        }
        if (Number.isFinite(sample.bytes) && Number.isFinite(sample.us)) previous = sample;
        if ((process.stderr.isTTY && !isJsonMode()) || reports++ % LOG_EVERY_REPORTS === 0) {
          statusDrawn = writeStatus(p, Date.now() - connectedAt, rates, speed) || statusDrawn;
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
      const reason = cleanLines(kept).slice(-ERROR_TAIL_LINES).map(redactUrl).join(' | ') || fallback;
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
function writeStatus(p: Progress, liveMs: number, rates: number[], speed: number): boolean {
  const mbps = (rates.at(-1) ?? Number.parseFloat(p.bitrate ?? '')) / 1000;
  const fps = Number.parseFloat(p.fps ?? '');
  const dropped = Number.parseInt(p.drop_frames ?? '0', 10) || 0;
  if (isJsonMode()) {
    const num = (n: number, digits: number) => (Number.isFinite(n) ? Number(n.toFixed(digits)) : null);
    emit('status', { live_s: Math.round(liveMs / 1000), fps: num(fps, 1), mbps: num(mbps, 1), speed: num(speed, 2), dropped });
    return false;
  }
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

/** `host:port` for the connecting line (no scheme, login, path or query); the full URL is already in the header. */
function hostOf(url: string): string {
  const authority = url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[?&/#]/).at(0) ?? '';
  return safeText(redactUrl(authority.slice(authority.lastIndexOf('@') + 1)));
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
