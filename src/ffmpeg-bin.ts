import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { FFMPEG, FFMPEG_DIRS, OWN_FFMPEG, PUSHLIVE_DIR, type Protocol } from './constants.js';
import { canSend } from './ffmpeg.js';

/** The ffmpeg every spawn uses, by full path once one has been chosen. */
let current: string = FFMPEG;

export function ffmpegPath(): string {
  return current;
}

export function useFfmpeg(path: string): void {
  current = path;
}

/** Where pushlive keeps the ffmpeg it downloads. */
export function ownFfmpegPath(home = homedir()): string {
  return join(home, PUSHLIVE_DIR, `ffmpeg-${OWN_FFMPEG.version}`, 'ffmpeg');
}

/**
 * Every ffmpeg binary on this Mac, best first: each PATH entry in order (not just the first), then Homebrew and
 * MacPorts folders, then pushlive's own download. Duplicates (symlinks to the same file) are dropped.
 */
export function candidates(pathEnv = process.env.PATH ?? '', home = homedir()): string[] {
  const seen = new Set<string>();
  const found: string[] = [];
  for (const dir of [...pathEnv.split(delimiter), ...FFMPEG_DIRS]) {
    if (dir) add(join(dir, FFMPEG));
  }
  add(ownFfmpegPath(home));
  return found;

  function add(path: string) {
    try {
      if (!statSync(path).isFile()) return;
      const real = realpathSync(path);
      if (seen.has(real)) return;
      seen.add(real);
      found.push(path);
    } catch {
      // not there
    }
  }
}

/** `ffmpeg -protocols` for one binary, or null when it doesn't run. */
export function protocolsOf(bin: string): string | null {
  const result = spawnSync(bin, ['-hide_banner', '-protocols'], { encoding: 'utf8' });
  return result.error || result.status !== 0 ? null : result.stdout;
}

/** First line of `ffmpeg -version`, shortened to the version, e.g. `9.1`. */
export function versionOf(bin: string): string {
  const out = spawnSync(bin, ['-version'], { encoding: 'utf8' }).stdout ?? '';
  // Builds add their own tag, e.g. `9.1-https://www.martin-riedl.de`; keep the ffmpeg version.
  const full = /ffmpeg version (\S+)/.exec(out)?.[1];
  return full ? full.replace(/-https?:\/\/.*$/, '') : 'unknown version';
}

export type Found = { path: string; protocols: string };

/** The first binary from `bins` that runs and can send `protocol` (any working ffmpeg when omitted). */
export function findFfmpeg(protocol?: Protocol, bins: string[] = candidates(), probe = protocolsOf): Found | undefined {
  for (const path of bins) {
    const protocols = probe(path);
    if (protocols !== null && (!protocol || canSend(protocols, protocol.needs))) return { path, protocols };
  }
  return undefined;
}

/** The pinned build for this Mac, or undefined when there is none (or it can't send this protocol). */
export function ownBuild(protocol?: Protocol, arch: string = process.arch): { url: string; sha256: string } | undefined {
  if (protocol && OWN_FFMPEG.cannotSend.includes(protocol.needs)) return undefined;
  return OWN_FFMPEG.builds[arch];
}

/** Throws unless `data` hashes to `expected`; a changed or damaged download is never unpacked. */
export function verifySha256(data: Uint8Array, expected: string): void {
  const actual = createHash('sha256').update(data).digest('hex');
  if (actual !== expected) throw new Error(`Download check failed: expected SHA256 ${expected}, got ${actual}. Nothing was installed.`);
}

/**
 * Downloads the pinned ffmpeg for this Mac into ~/.pushlive, checks its SHA256, unpacks it with macOS's `ditto` and
 * returns the binary's path. Nothing outside ~/.pushlive is touched.
 */
export async function downloadFfmpeg(onProgress: (text: string) => void, home = homedir()): Promise<string> {
  const build = ownBuild();
  if (!build) throw new Error(`No ready-made ffmpeg for this Mac (${process.arch}).`);
  const target = ownFfmpegPath(home);
  const dir = join(target, '..');

  onProgress(`Downloading ffmpeg ${OWN_FFMPEG.version} from ffmpeg.martin-riedl.de…`);
  const response = await fetch(build.url);
  if (!response.ok) throw new Error(`Download failed: HTTP ${response.status} for ${build.url}`);
  const data = new Uint8Array(await response.arrayBuffer());
  verifySha256(data, build.sha256);
  onProgress(`Checked (SHA256 matches, ${(data.length / 1e6).toFixed(0)} MB). Unpacking…`);

  // Unpack into a private folder, then move it into place, so two pushlive runs never clobber each other.
  const root = join(home, PUSHLIVE_DIR);
  mkdirSync(root, { recursive: true });
  const tmp = mkdtempSync(join(root, 'download-'));
  try {
    const zip = join(tmp, 'ffmpeg.zip');
    writeFileSync(zip, data);
    const unzip = spawnSync('ditto', ['-x', '-k', zip, tmp], { encoding: 'utf8' });
    rmSync(zip, { force: true });
    if (unzip.status !== 0) throw new Error(`Unpacking failed: ${unzip.stderr.trim() || `ditto exited ${unzip.status}`}`);
    if (!existsSync(join(tmp, FFMPEG))) throw new Error('The download had no ffmpeg binary in it.');
    chmodSync(join(tmp, FFMPEG), 0o755);

    // Another run may have finished first: a target that already works stays.
    if (protocolsOf(target) !== null) return target;
    rmSync(dir, { recursive: true, force: true });
    try {
      renameSync(tmp, dir);
    } catch (err) {
      if (protocolsOf(target) === null) throw err;
    }
    return target;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
