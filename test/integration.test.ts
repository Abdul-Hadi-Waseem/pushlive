import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { srtSupported } from '../src/ffmpeg.js';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const SECRET = 'TOPSECRET9xyz';
const protocols = spawnSync('ffmpeg', ['-hide_banner', '-protocols'], { encoding: 'utf8' });
const noSrt = protocols.error || !srtSupported(protocols.stdout) ? 'ffmpeg with SRT is not installed' : false;

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
}

/** Random high port, so test files running in parallel never share one. */
function freePort(): number {
  return 40_000 + Math.floor(Math.random() * 20_000);
}

/** Starts the CLI and collects stderr; `done` resolves with the exit code and how long it took. */
function start(args: string[]) {
  const child = spawn(process.execPath, [CLI, ...args]);
  const startedAt = Date.now();
  let log = '';
  child.stderr.on('data', (c) => (log += c));
  const done = new Promise<{ code: number | null; ms: number; log: string }>((resolve) =>
    child.on('close', (code) => resolve({ code, ms: Date.now() - startedAt, log })),
  );
  return { child, done, log: () => log };
}

function killAll(...children: (ChildProcess | undefined)[]): void {
  for (const c of children) c?.kill('SIGKILL');
}

test('usage errors exit 2', () => {
  assert.equal(cli([]).status, 2);
  assert.equal(cli(['rtmp://example.test/live']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--bitrate', '0x50']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--minutes', '99999999999999999999']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--height', '721']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--file', '/no/such/file.mp4']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--file', '']).status, 2);
  assert.equal(cli(['srt://example.test:9000', '--file', tmpdir()]).status, 2);
  assert.equal(cli(['srt://example.test:9000', 'stray']).status, 2);
});

test('usage errors never print the passphrase', () => {
  for (const args of [
    [`srts://h:1?streamid=a&passphrase=${SECRET}`],
    [` srt://h:1?passphrase=${SECRET}`],
    ['srt://h:1?streamid=a', `passphrase=${SECRET}`],
  ]) {
    const r = cli(args);
    assert.equal(r.status, 2);
    assert.ok(!r.stderr.includes(SECRET), r.stderr);
  }
});

test('--help and --version exit 0', () => {
  assert.match(cli(['--help']).stdout, /^Pushlive: .*\n\nStart here\n  pushlive "srt:\/\/host:port"/);
  assert.match(cli(['--version']).stdout, /^\d+\.\d+\.\d+/);
});

test('a file that is not a video fails at once with exit 1, without retrying', { skip: noSrt }, () => {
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

test('--minutes against a dead receiver exits 1, not 0, and does not overrun', { skip: noSrt, timeout: 60_000 }, async () => {
  const run = start([`srt://127.0.0.1:${freePort()}?passphrase=${SECRET}`, '--minutes', '0.1']);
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

test('Ctrl+C during the retry wait exits at once', { skip: noSrt, timeout: 60_000 }, async () => {
  const run = start([`srt://127.0.0.1:${freePort()}`]);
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

test('pushes video and audio to a local SRT listener', { skip: noSrt, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pushlive-'));
  const out = join(dir, 'received.ts');
  const port = freePort();
  let listener: ChildProcess | undefined;
  let run: ReturnType<typeof start> | undefined;
  try {
    listener = spawn('ffmpeg', [
      '-hide_banner', '-loglevel', 'error',
      '-i', `srt://127.0.0.1:${port}?mode=listener&latency=400000`,
      '-c', 'copy', '-f', 'mpegts', out,
    ]);
    const listenerDone = new Promise((resolve) => listener?.on('close', resolve));

    run = start([`srt://127.0.0.1:${port}`, '--minutes', '0.1', '--height', '360', '--fps', '25', '--bitrate', '800']);
    const { code, log } = await run.done;
    await Promise.race([listenerDone, new Promise((r) => setTimeout(r, 10_000))]);

    assert.equal(code, 0, log);
    assert.match(log, /Connected/);
    assert.match(log, /Done\. Streamed 00:00:0\d/);
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,height', '-of', 'csv=p=0', out], { encoding: 'utf8' });
    assert.match(probe.stdout, /h264,360/);
    assert.match(probe.stdout, /aac/);
  } finally {
    killAll(run?.child, listener);
    rmSync(dir, { recursive: true, force: true });
  }
});
