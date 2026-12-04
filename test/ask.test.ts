import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { askText, Cancelled, choose, listVideos, tilde, type Io } from '../src/ask.js';
import { Limits } from '../src/constants.js';
import { DEFAULT_ENCODE } from '../src/ffmpeg.js';
import { parseChoice, parseFile, parseNumber } from '../src/options.js';
import { commandFor } from '../src/wizard.js';

const Keys = { enter: '\r', down: '\x1b[B', up: '\x1b[A', ctrlC: '\x03' } as const;

/** A fake terminal: keys typed into `input` one at a time, everything written collected from `output`. */
function fakeTty(keys: string[]): { io: Io; screen: () => string } {
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => input });
  const output = Object.assign(new PassThrough(), { isTTY: true, columns: 100 });
  let screen = '';
  output.on('data', (c) => (screen += c));
  let i = 0;
  const next = () => {
    if (i < keys.length) input.write(keys[i++] ?? '');
  };
  // Type the next key each time the program writes (it has drawn a menu or a question).
  output.on('data', () => setImmediate(next));
  return { io: { input, output }, screen: () => screen.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '') };
}

const numbers = [{ label: '25', value: 25 }, { label: '50', value: 50 }, { label: '60', value: 60 }];
const parseFps = (t: string) => parseNumber('FPS', t, Limits.fps);

test('choose: Enter keeps the default', async () => {
  const { io, screen } = fakeTty([Keys.enter]);
  const picked = await choose(io, 'FPS', numbers, 1, parseFps);
  assert.deepEqual(picked, { label: '50', value: 50, how: 'default' });
  assert.match(screen(), /\? FPS \(↑\/↓ move · Enter select · c custom\)/);
  assert.match(screen(), /50  \(default\)/);
  assert.match(screen(), /✎ Custom…/);
  assert.match(screen(), /✔ FPS: 50 \(default\)/);
});

test('choose: arrows, k/j and number keys move; the pick is a preset', async () => {
  assert.equal((await choose(fakeTty([Keys.down, Keys.enter]).io, 'FPS', numbers, 1, parseFps)).value, 60);
  assert.equal((await choose(fakeTty([Keys.up, Keys.enter]).io, 'FPS', numbers, 1, parseFps)).value, 25);
  assert.equal((await choose(fakeTty(['k', Keys.enter]).io, 'FPS', numbers, 1, parseFps)).value, 25);
  const third = await choose(fakeTty(['3', Keys.enter]).io, 'FPS', numbers, 1, parseFps);
  assert.deepEqual(third, { label: '60', value: 60, how: 'preset' });
});

test('choose: c opens Custom; a bad value is refused with the reason and asked again', async () => {
  const { io, screen } = fakeTty(['c', `abc${Keys.enter}`, `30${Keys.enter}`]);
  const picked = await choose(io, 'FPS', numbers, 1, parseFps);
  assert.deepEqual(picked, { label: '30', value: 30, how: 'custom' });
  assert.match(screen(), /FPS must be a whole number from 1 to 120, got "abc"/);
  assert.match(screen(), /✔ FPS: 30 \(custom\)/);
});

test('choose: Custom with an empty answer keeps the default', async () => {
  const picked = await choose(fakeTty(['c', Keys.enter]).io, 'FPS', numbers, 1, parseFps);
  assert.deepEqual(picked, { label: '50', value: 50, how: 'default' });
});

test('choose: the result line shows the summary, never raw colour codes', async () => {
  const { io, screen } = fakeTty([Keys.enter]);
  const picked = await choose(io, 'Protocol', [{ label: 'SRT    \x1b[2msrt://host:port\x1b[0m', summary: 'SRT', value: 'srt' }], 0);
  assert.equal(picked.label, 'SRT');
  assert.match(screen(), /✔ Protocol: SRT \(default\)/);
  const plain = await choose(fakeTty([Keys.enter]).io, 'X', [{ label: 'a \x1b[2mb\x1b[0m', value: 1 }], 0);
  assert.equal(plain.label, 'a b');
});

test('choose: no Custom row when there is no parser; c does nothing then', async () => {
  const { io, screen } = fakeTty(['c', Keys.down, Keys.enter]);
  const picked = await choose(io, 'Loop', [{ label: 'Loop', value: false }, { label: 'Once', value: true }], 0);
  assert.equal(picked.value, true);
  assert.ok(!screen().includes('Custom'));
});

test('choose and askText: Ctrl+C throws Cancelled', async () => {
  await assert.rejects(choose(fakeTty([Keys.ctrlC]).io, 'FPS', numbers, 1, parseFps), Cancelled);
  await assert.rejects(askText(fakeTty([Keys.ctrlC]).io, 'URL: ', (t) => t), Cancelled);
});

test('askText: starts with the given text and returns what was typed after it', async () => {
  const url = await askText(fakeTty([`example.test:9000${Keys.enter}`]).io, 'URL: ', (t) => t, 'srt://');
  assert.equal(url, 'srt://example.test:9000');
});

test('listVideos: newest first, video files only, two folder levels, at most 9', () => {
  const home = mkdtempSync(join(tmpdir(), 'pushlive-home-'));
  try {
    mkdirSync(join(home, 'Movies', 'deep', 'deeper'), { recursive: true });
    const touch = (path: string, at: number) => {
      writeFileSync(path, '');
      utimesSync(path, at, at);
    };
    touch(join(home, 'Movies', 'old.mp4'), 1000);
    touch(join(home, 'Movies', 'deep', 'new.MKV'), 3000);
    touch(join(home, 'Movies', 'deep', 'deeper', 'too-deep.mp4'), 4000);
    touch(join(home, 'Movies', 'notes.txt'), 5000);
    touch(join(home, 'Movies', '.hidden.mp4'), 6000);
    const found = listVideos(join(home, 'nowhere'), home);
    assert.deepEqual(found, [join(home, 'Movies', 'deep', 'new.MKV'), join(home, 'Movies', 'old.mp4')]);
    assert.equal(tilde(join(home, 'Movies', 'old.mp4'), home), '~/Movies/old.mp4');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('listVideos: a .ts file counts only when it starts with the MPEG-TS sync byte 0x47', () => {
  const home = mkdtempSync(join(tmpdir(), 'pushlive-home-'));
  try {
    mkdirSync(join(home, 'Movies'), { recursive: true });
    writeFileSync(join(home, 'Movies', 'real.ts'), Buffer.from([0x47, 0x40, 0x00]));
    writeFileSync(join(home, 'Movies', 'source.ts'), 'import { x } from "./x";\n');
    writeFileSync(join(home, 'Movies', 'empty.ts'), '');
    assert.deepEqual(listVideos(join(home, 'nowhere'), home), [join(home, 'Movies', 'real.ts')]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('option parsers: bounds, even heights, choices, files', () => {
  assert.equal(parseNumber('--fps', '25', Limits.fps), 25);
  assert.throws(() => parseNumber('--fps', '0x50', Limits.fps), /--fps must be a whole number from 1 to 120/);
  assert.throws(() => parseNumber('--height', '721', Limits.height, { even: true }), /even/);
  assert.equal(parseNumber('--bframes', '0', Limits.bframes), 0);
  assert.equal(parseNumber('--minutes', '0.5', Limits.minutes, { integer: false }), 0.5);
  assert.equal(parseChoice('--profile', 'main', ['baseline', 'main', 'high']), 'main');
  assert.throws(() => parseChoice('--profile', 'extreme', ['baseline', 'main', 'high']), /one of baseline, main, high/);
  assert.throws(() => parseFile(tmpdir()), /File not found/);
});

test('commandFor: only what differs from the defaults, secrets hidden', () => {
  assert.equal(commandFor({ ...DEFAULT_ENCODE, url: 'srt://h:1?passphrase=SECRET' }), `pushlive 'srt://h:1?passphrase=***'`);
  assert.equal(commandFor({ ...DEFAULT_ENCODE, url: 'srt://h:1', file: "/v/it's.mp4" }), `pushlive 'srt://h:1' --file '/v/it'\\''s.mp4'`);
  assert.equal(
    commandFor({ ...DEFAULT_ENCODE, url: 'rtmp://h/app/KEY', file: '/v/a b.mp4', once: true, minutes: 5, fps: 25, preset: 'veryfast', audioRate: 44100 }),
    `pushlive 'rtmp://h/app/***' --file '/v/a b.mp4' --once --minutes 5 --fps 25 --preset veryfast --audio-rate 44100`,
  );
});
