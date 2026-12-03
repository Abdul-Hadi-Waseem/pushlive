import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PROTOCOLS } from '../src/constants.js';
import { installSteps } from '../src/install.js';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const cli = (args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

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
  assert.deepEqual(installSteps('srt', true)[0], ['uninstall', '--ignore-dependencies', 'ffmpeg']);
  assert.deepEqual(installSteps('rist', false).at(-1), ['install', 'homebrew-ffmpeg/ffmpeg/ffmpeg', '--with-srt', '--with-librist']);
});

test('every protocol has its own label (RTMPS is not shown as RTMP)', () => {
  assert.equal(PROTOCOLS.rtmps?.label, 'RTMPS');
  assert.equal(PROTOCOLS.rtsps?.label, 'RTSPS');
  const labels = Object.values(PROTOCOLS).map((p) => p.label);
  assert.equal(new Set(labels).size, labels.length);
});
