import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { canSend } from '../src/ffmpeg.js';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const SECRET = 'TOPSECRET9xyz';
const protocols = spawnSync('ffmpeg', ['-hide_banner', '-protocols'], { encoding: 'utf8' });
const noFfmpeg = protocols.error ? 'ffmpeg is not installed' : false;
const missing = (p: string) => noFfmpeg || (canSend(protocols.stdout, p) ? false : `ffmpeg can't send ${p}`);
/** Small, fast settings so several pushes can run side by side on any CI machine. */
const LIGHT = ['--height', '360', '--fps', '25', '--bitrate', '800', '--preset', 'veryfast'];

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
}

/** Random even high port (RTP also uses port + 1), so tests running in parallel never share one. */
function freePort(): number {
  return 2 * Math.floor((40_000 + Math.random() * 20_000) / 2);
}

/** Starts a process and collects stderr; `done` resolves with the exit code, how long it took and the log. */
function start(cmd: string, args: string[]) {
  const child = spawn(cmd, args);
  const startedAt = Date.now();
  let log = '';
  child.stderr.on('data', (c) => (log += c));
  const done = new Promise<{ code: number | null; ms: number; log: string }>((resolve) =>
    child.on('close', (code) => resolve({ code, ms: Date.now() - startedAt, log })),
  );
  return { child, done, log: () => log };
}

const pushlive = (args: string[]) => start(process.execPath, [CLI, ...args]);

function killAll(...children: (ChildProcess | undefined)[]): void {
  for (const c of children) c?.kill('SIGKILL');
}

test('usage errors exit 2', () => {
  // No URL and no terminal (a script or pipe): no menus, a usage error instead.
  assert.equal(cli([]).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--profile', 'extreme']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--gop', '0']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--audio-rate', '1']).status, 2);
  assert.equal(cli(['http://example.test/live']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--bitrate', '0x50']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--minutes', '99999999999999999999']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--height', '721']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--preset', 'turbo']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--once']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--file', '/no/such/file.mp4']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--file', '']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--file', tmpdir()]).status, 2);
  assert.equal(cli(['srt://example.test:9000', 'stray']).status, 2);
});

test('usage errors never print a passphrase, password or stream key', () => {
  for (const args of [
    [`srts://h:1?streamid=a&passphrase=${SECRET}`],
    [` srt://h:1?passphrase=${SECRET}`],
    ['srt://h:1?streamid=a', `passphrase=${SECRET}`],
    [`rtmp://h/app/${SECRET}`, '--fps', '0'],
    [`rtsp://user:${SECRET}@h/live`, '--preset', 'turbo'],
  ]) {
    const r = cli(args);
    assert.equal(r.status, 2);
    assert.ok(!r.stderr.includes(SECRET), r.stderr);
  }
});

test('--help and --version exit 0', () => {
  assert.match(cli(['--help']).stdout, /^Pushlive: .*\n\nStart here\n  pushlive {2,}asks you everything/);
  assert.match(cli(['--version']).stdout, /^\d+\.\d+\.\d+/);
});

test('a file that is not a video fails at once with exit 1, without retrying', { skip: noFfmpeg }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'pushlive-'));
  try {
    const bad = join(dir, 'notes.mp4');
    writeFileSync(bad, 'not a video');
    const r = cli([`srt://127.0.0.1:${freePort()}`, '--file', bad]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Can't play notes\.mp4 as a video/);
    assert.ok(!r.stderr.includes('Reconnecting'), r.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--minutes against a dead receiver exits 1, not 0, and does not overrun', { skip: missing('srt'), timeout: 60_000 }, async () => {
  const run = pushlive([`srt://127.0.0.1:${freePort()}?passphrase=${SECRET}`, '--minutes', '0.1']);
  try {
    const { code, ms, log } = await run.done;
    assert.equal(code, 1, log);
    assert.match(log, /Time ran out before the stream ever got through|Gave up/);
    assert.ok(ms < 6000 + 9000, `took ${ms} ms`);
    assert.ok(!log.includes(SECRET), log);
  } finally {
    killAll(run.child);
  }
});

test('Ctrl+C during the retry wait exits at once', { skip: missing('srt'), timeout: 60_000 }, async () => {
  const run = pushlive([`srt://127.0.0.1:${freePort()}`]);
  try {
    while (!run.log().includes('Reconnecting')) await new Promise((r) => setTimeout(r, 100));
    const sentAt = Date.now();
    run.child.kill('SIGINT');
    const { code, log } = await run.done;
    assert.equal(code, 0, log);
    assert.match(log, /Stopped\./);
    assert.ok(Date.now() - sentAt < 1500, `took ${Date.now() - sentAt} ms after SIGINT`);
  } finally {
    killAll(run.child);
  }
});

/**
 * One real push per protocol to a local ffmpeg receiver. The receiver decodes to nowhere at -loglevel info, so its
 * log names every stream it got (and the MPEG-TS PID, e.g. `[0x100]`).
 */
type Case = { scheme: string; needs: string; url: (p: number) => string; receiver: (p: number) => string[]; pids: boolean };
const CASES: Case[] = [
  { scheme: 'srt', needs: 'srt', pids: true, url: (p) => `srt://127.0.0.1:${p}`, receiver: (p) => ['-i', `srt://127.0.0.1:${p}?mode=listener`] },
  { scheme: 'rtmp', needs: 'rtmp', pids: false, url: (p) => `rtmp://127.0.0.1:${p}/live/${SECRET}`, receiver: (p) => ['-listen', '1', '-i', `rtmp://127.0.0.1:${p}/live/${SECRET}`] },
  { scheme: 'tcp', needs: 'tcp', pids: true, url: (p) => `tcp://127.0.0.1:${p}`, receiver: (p) => ['-i', `tcp://127.0.0.1:${p}?listen`] },
  { scheme: 'udp', needs: 'udp', pids: true, url: (p) => `udp://127.0.0.1:${p}`, receiver: (p) => ['-i', `udp://127.0.0.1:${p}?timeout=4000000`] },
  // The RTP receiver's log doesn't print MPEG-TS PIDs; the unit tests cover -streamid for RTP.
  { scheme: 'rtp', needs: 'rtp', pids: false, url: (p) => `rtp://127.0.0.1:${p}`, receiver: (p) => ['-i', `rtp://127.0.0.1:${p}?timeout=4000000`] },
  { scheme: 'rtsp', needs: 'tcp', pids: false, url: (p) => `rtsp://127.0.0.1:${p}/live`, receiver: (p) => ['-rtsp_flags', 'listen', '-listen_timeout', '30', '-i', `rtsp://127.0.0.1:${p}/live`] },
];

describe('pushes video and audio to a local receiver', { concurrency: true }, () => {
  for (const c of CASES) {
    it(c.scheme, { skip: missing(c.needs), timeout: 60_000 }, async () => {
      const port = freePort();
      const receiver = start('ffmpeg', ['-hide_banner', '-loglevel', 'info', ...c.receiver(port), '-f', 'null', '-']);
      let run: ReturnType<typeof pushlive> | undefined;
      try {
        await new Promise((r) => setTimeout(r, 1000));
        run = pushlive([c.url(port), '--minutes', '0.1', ...LIGHT]);
        const { code, log } = await run.done;
        const got = await Promise.race([receiver.done, new Promise<undefined>((r) => setTimeout(r, 10_000))]);
        const received = got?.log ?? receiver.log();

        assert.equal(code, 0, log);
        assert.match(log, c.scheme === 'udp' || c.scheme === 'rtp' ? /✓ Sending/ : /✓ Connected/);
        assert.match(log, /Done\. Streamed 00:00:0\d/);
        assert.ok(!log.includes(SECRET), log);
        assert.match(received, /Video: h264/, received);
        assert.match(received, /Audio: aac/, received);
        if (c.pids) assert.match(received, /\[0x100\].*Video: h264[\s\S]*\[0x101\].*Audio: aac/, received);
      } finally {
        killAll(run?.child, receiver.child);
      }
    });
  }
});

test('--once plays a file one time and finishes by itself', { skip: missing('tcp'), timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pushlive-'));
  const port = freePort();
  const receiver = start('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', `tcp://127.0.0.1:${port}?listen`, '-f', 'null', '-']);
  let run: ReturnType<typeof pushlive> | undefined;
  try {
    const clip = join(dir, 'clip.mp4');
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-f', 'lavfi', '-i', 'sine', '-t', '3', '-c:v', 'libx264', '-c:a', 'aac', clip]);
    assert.equal(made.status, 0, String(made.stderr));
    await new Promise((r) => setTimeout(r, 1000));
    run = pushlive([`tcp://127.0.0.1:${port}`, '--file', clip, '--once', ...LIGHT]);
    const { code, ms, log } = await run.done;
    assert.equal(code, 0, log);
    assert.match(log, /\(played once\)/);
    assert.match(log, /Done\./);
    assert.ok(ms < 15_000, `took ${ms} ms`);
  } finally {
    killAll(run?.child, receiver.child);
    rmSync(dir, { recursive: true, force: true });
  }
});
