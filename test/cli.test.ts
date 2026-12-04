import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PROTOCOLS } from '../src/constants.js';
import { installSteps } from '../src/install.js';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const cli = (args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

const events = (stdout: string) => stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);

test('--json: a usage error is one JSON end event on stdout, with the secret hidden and nothing on stderr', () => {
  const r = cli(['--json', 'http://h/x?passphrase=TOPSECRET9xyz']);
  assert.equal(r.status, 2);
  assert.equal(r.stderr, '');
  const all = events(r.stdout);
  assert.equal(all.at(-1)?.event, 'end');
  assert.equal(all.at(-1)?.result, 'failed');
  assert.equal(all.at(-1)?.exit_code, 2);
  assert.ok(!r.stdout.includes('TOPSECRET9xyz'), r.stdout);
  for (const e of all) assert.ok(typeof e.time === 'string');
});

test('--json: a bad option is JSON too', () => {
  const r = cli(['srt://h:1', '--json', '--fps', 'zero']);
  assert.equal(r.status, 2);
  assert.match(String(events(r.stdout).at(-1)?.reason), /--fps must be a whole number/);
});

test('--doctor lists ffmpeg and exits 0; a missing --ffmpeg is reported', () => {
  const r = cli(['--doctor', '--ffmpeg', '/no/such/ffmpeg']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /The ffmpeg you chose:/);
  assert.match(r.stdout, /\/no\/such\/ffmpeg .*doesn't run/);
});

test("Safe-chain's npx flag is ignored, so one command works on every Mac", () => {
  const r = cli(['--safe-chain-skip-minimum-package-age', '--version']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\d+\.\d+\.\d+/);
});

test('a usage error prints the error and a pointer to --help, not the whole help', () => {
  const r = cli(['http://example.test/live']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Can't push to/);
  assert.match(r.stderr, /pushlive --help/);
  assert.ok(!r.stderr.includes('Start here'), r.stderr);
});

test('installSteps: the SRT build from the homebrew-ffmpeg tap, replacing a Homebrew ffmpeg without it', () => {
  assert.deepEqual(installSteps(undefined, false), [
    ['tap', 'homebrew-ffmpeg/ffmpeg'],
    ['install', 'homebrew-ffmpeg/ffmpeg/ffmpeg', '--with-srt'],
  ]);
  // Tap first, so a failed tap never leaves the Mac without its ffmpeg.
  assert.deepEqual(installSteps('srt', true).map((a) => a[0]), ['tap', 'uninstall', 'install']);
  assert.deepEqual(installSteps('rist', false).at(-1), ['install', 'homebrew-ffmpeg/ffmpeg/ffmpeg', '--with-srt', '--with-librist']);
});

test('every protocol has its own label (RTMPS is not shown as RTMP)', () => {
  assert.equal(PROTOCOLS.rtmps?.label, 'RTMPS');
  assert.equal(PROTOCOLS.rtsps?.label, 'RTSPS');
  const labels = Object.values(PROTOCOLS).map((p) => p.label);
  assert.equal(new Set(labels).size, labels.length);
});

test('--json --version: every stdout line is JSON, a version event then end', () => {
  const r = cli(['--json', '--version']);
  assert.equal(r.status, 0, r.stderr);
  const all = events(r.stdout);
  assert.match(String(all[0]?.version), /^\d+\.\d+\.\d+/);
  assert.equal(all.at(-1)?.event, 'end');
  assert.equal(all.at(-1)?.result, 'done');
  assert.equal(all.at(-1)?.exit_code, 0);
});

test('--json --doctor --ffmpeg: a doctor event and end, no ANSI, and no download offer', () => {
  const r = cli(['--json', '--doctor', '--ffmpeg', '/no/such']);
  assert.equal(r.status, 0, r.stderr);
  const all = events(r.stdout);
  assert.equal(all[0]?.event, 'doctor');
  assert.deepEqual(all[0]?.ffmpeg, [{ path: '/no/such', version: null, sends: [] }]);
  assert.equal(all[0]?.uses, null);
  assert.equal(all.at(-1)?.event, 'end');
  assert.ok(!r.stdout.includes('\x1b'));
  const text = cli(['--doctor', '--ffmpeg', '/no/such']).stdout;
  assert.ok(!text.includes('\x1b'));
  assert.ok(!text.includes('download'), text);
});

test('--yes on its own is a usage error, not the wizard', () => {
  const r = cli(['--yes', '--json']);
  assert.equal(r.status, 2);
  assert.match(String(events(r.stdout).at(-1)?.reason), /Missing the URL/);
});
