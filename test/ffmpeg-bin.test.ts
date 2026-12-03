import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { FFMPEG_DIRS, PROTOCOLS } from '../src/constants.js';
import { candidates, findFfmpeg, ownBuild, ownFfmpegPath, verifySha256 } from '../src/ffmpeg-bin.js';

function fakeBin(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'ffmpeg');
  writeFileSync(path, '#!/bin/sh\n');
  chmodSync(path, 0o755);
  return path;
}

test('candidates: every PATH entry in order, then pushlive\'s own; symlinks to the same file count once', () => {
  const root = mkdtempSync(join(tmpdir(), 'pushlive-bin-'));
  try {
    const a = fakeBin(join(root, 'a'));
    const b = fakeBin(join(root, 'b'));
    mkdirSync(join(root, 'link'));
    symlinkSync(a, join(root, 'link', 'ffmpeg'));
    const own = fakeBin(join(ownFfmpegPath(root), '..'));
    const found = candidates([join(root, 'a'), join(root, 'missing'), join(root, 'link'), join(root, 'b')].join(delimiter), root);
    // Homebrew/MacPorts folders on this machine may add real binaries between b and own; ours keep their order.
    const ours = found.filter((p) => p.startsWith(root));
    assert.deepEqual(ours, [a, b, own]);
    assert.ok(found.every((p) => p.startsWith(root) || FFMPEG_DIRS.some((d) => p.startsWith(d))));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('findFfmpeg: the first one that runs and can send the protocol, not just the first one found', () => {
  const outputs: Record<string, string | null> = {
    '/x/broken': null,
    '/x/core': 'Input:\n  srt\nOutput:\n  rtmp\n  udp\n',
    '/x/full': 'Input:\n  srt\nOutput:\n  rtmp\n  srt\n  udp\n',
  };
  const probe = (bin: string) => outputs[bin] ?? null;
  const bins = Object.keys(outputs);
  assert.equal(findFfmpeg(PROTOCOLS.srt, bins, probe)?.path, '/x/full');
  assert.equal(findFfmpeg(PROTOCOLS.rtmp, bins, probe)?.path, '/x/core');
  assert.equal(findFfmpeg(undefined, bins, probe)?.path, '/x/core');
  assert.equal(findFfmpeg(PROTOCOLS.rist, bins, probe), undefined);
});

test('ownBuild: pinned for Apple silicon and Intel; never offered for RIST', () => {
  assert.match(ownBuild(undefined, 'arm64')?.url ?? '', /^https:\/\/ffmpeg\.martin-riedl\.de\/download\/macos\/arm64\//);
  assert.match(ownBuild(undefined, 'x64')?.url ?? '', /\/macos\/amd64\//);
  assert.match(ownBuild(PROTOCOLS.srt, 'arm64')?.sha256 ?? '', /^[0-9a-f]{64}$/);
  assert.equal(ownBuild(PROTOCOLS.rist, 'arm64'), undefined);
  assert.equal(ownBuild(undefined, 'ia32'), undefined);
});

test('verifySha256: a matching file passes; anything else is refused', () => {
  const data = new TextEncoder().encode('pretend this is ffmpeg.zip');
  const good = createHash('sha256').update(data).digest('hex');
  assert.doesNotThrow(() => verifySha256(data, good));
  assert.throws(() => verifySha256(data, '0'.repeat(64)), /Download check failed.*Nothing was installed/);
});
