import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname } from 'node:path';
import { choose, type Io } from './ask.js';
import { BREW_PATHS, FFMPEG_BUILD_OPTIONS, FFMPEG_TAP, FFMPEG_TAP_FORMULA, Glyph, HOMEBREW_INSTALL, type Protocol } from './constants.js';
import { canSend } from './ffmpeg.js';
import { paint, say } from './format.js';
import { ffmpegProtocols } from './push.js';

/** `brew` on PATH, else Homebrew's usual install folders; undefined when the Mac has no Homebrew. */
export function findBrew(paths: readonly string[] = BREW_PATHS): string | undefined {
  if (spawnSync('brew', ['--version'], { stdio: 'ignore' }).status === 0) return 'brew';
  return paths.find((p) => existsSync(p));
}

/** The brew commands that give an ffmpeg able to send `needs` (SRT by default), as argument lists. */
export function installSteps(needs: string | undefined, replaceExisting: boolean): string[][] {
  const options = FFMPEG_BUILD_OPTIONS[needs ?? 'srt'] ?? FFMPEG_BUILD_OPTIONS.srt ?? [];
  return [
    ...(replaceExisting ? [['uninstall', '--ignore-dependencies', 'ffmpeg']] : []),
    ['tap', FFMPEG_TAP],
    ['install', FFMPEG_TAP_FORMULA, ...options],
  ];
}

/**
 * Called by cli. Returns `ffmpeg -protocols` output once ffmpeg is there and can send `protocol` (any protocol when
 * omitted), or null when it still can't. In a terminal with Homebrew it offers to install an ffmpeg built with SRT
 * (Yes pre-selected), replacing a Homebrew ffmpeg without it, and carries on. Otherwise it prints the commands.
 */
export async function ensureFfmpeg(io: Io, interactive: boolean, protocol?: Protocol): Promise<string | null> {
  const found = ffmpegProtocols();
  if (found !== null && (!protocol || canSend(found, protocol.needs))) return found;

  const problem = found === null ? 'ffmpeg is not installed' : `Your ffmpeg can't send ${protocol?.label ?? 'this protocol'}`;
  const brew = findBrew();
  // Only replace an ffmpeg that Homebrew itself installed; leave any other one alone.
  const replace = found !== null && !!brew && spawnSync(brew, ['list', '--formula', 'ffmpeg'], { stdio: 'ignore' }).status === 0;
  const steps = installSteps(protocol?.needs, replace);
  const commands = steps.map((args) => `brew ${args.join(' ')}`);

  if (!brew || !interactive) {
    say(Glyph.fail, 'red', `${problem}.${found === null ? '' : ' Homebrew\'s standard ffmpeg is built without SRT.'}`);
    if (!brew) console.error(paint('dim', `  Install Homebrew first:  ${HOMEBREW_INSTALL}`));
    console.error(paint('dim', `  Then run:  ${commands.join(' && ')}`));
    return null;
  }

  const answer = await choose(
    io,
    `${problem}. Install an ffmpeg that can (Homebrew, builds from source, a few minutes)?`,
    [{ label: `Yes, run: ${commands.join(' && ')}`, summary: 'yes', value: true }, { label: 'No, quit', summary: 'no', value: false }],
    0,
  );
  if (!answer.value) return null;

  for (const args of steps) {
    const ok = spawnSync(brew, args, { stdio: 'inherit' }).status === 0;
    if (!ok && args[0] !== 'uninstall') {
      say(Glyph.fail, 'red', `brew ${args.join(' ')} didn't finish. Run it yourself, then start pushlive again.`);
      return null;
    }
  }
  // A brew found outside PATH puts ffmpeg next to itself; let this run find it too.
  if (brew !== 'brew') process.env.PATH = `${dirname(brew)}${delimiter}${process.env.PATH ?? ''}`;
  const after = ffmpegProtocols();
  if (after === null || (protocol && !canSend(after, protocol.needs))) {
    say(Glyph.fail, 'red', `The new ffmpeg still can't send ${protocol?.label ?? 'video'}. Open a new terminal and try again.`);
    return null;
  }
  say(Glyph.ok, 'green', 'ffmpeg installed.');
  return after;
}
