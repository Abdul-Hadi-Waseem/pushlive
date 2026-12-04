import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { choose, type Choice, type Io } from './ask.js';
import {
  BREW_PATHS, FFMPEG_BUILD_OPTIONS, FFMPEG_TAP, FFMPEG_TAP_FORMULA, Glyph, HOMEBREW_INSTALL, Menu, OWN_FFMPEG, PROTOCOLS, type Protocol,
} from './constants.js';
import { canSend } from './ffmpeg.js';
import { candidates, downloadFfmpeg, findFfmpeg, ownBuild, protocolsOf, useFfmpeg, versionOf } from './ffmpeg-bin.js';
import { emit, isJsonMode, paint, say } from './format.js';

const Fix = { Download: 'download', Homebrew: 'homebrew', Quit: 'quit' } as const;
type Fix = (typeof Fix)[keyof typeof Fix];

export type EnsureOptions = {
  /** A terminal is attached, so menus can be shown. */
  interactive: boolean;
  /** --yes: download the ready-made ffmpeg without asking (for scripts and AI assistants). */
  autoYes?: boolean;
  /** The protocol it must send; any working ffmpeg when omitted. */
  protocol?: Protocol;
  /** --ffmpeg / PUSHLIVE_FFMPEG: that binary or nothing. */
  override?: string;
};

/** `brew` on PATH, else Homebrew's usual install folders; undefined when the Mac has no Homebrew. */
export function findBrew(paths: readonly string[] = BREW_PATHS): string | undefined {
  if (spawnSync('brew', ['--version'], { stdio: 'ignore' }).status === 0) return 'brew';
  return paths.find((p) => existsSync(p));
}

/** The brew commands that build an ffmpeg able to send `needs` (SRT by default), as argument lists. */
export function installSteps(needs: string | undefined, replaceExisting: boolean): string[][] {
  const options = FFMPEG_BUILD_OPTIONS[needs ?? 'srt'] ?? FFMPEG_BUILD_OPTIONS.srt ?? [];
  return [
    ['tap', FFMPEG_TAP],
    ...(replaceExisting ? [['uninstall', '--ignore-dependencies', 'ffmpeg']] : []),
    ['install', FFMPEG_TAP_FORMULA, ...options],
  ];
}

/**
 * Called by cli. Picks the ffmpeg every spawn will use and returns its path, or null when there is none that can send
 * the protocol. Order: the override; the first ffmpeg on the Mac that can send it (all of PATH, Homebrew, MacPorts,
 * pushlive's own); otherwise get one: with --yes the ready-made download straight away, in a terminal a menu
 * (download / Homebrew / quit), without either the commands to run.
 */
export async function ensureFfmpeg(io: Io, o: EnsureOptions): Promise<string | null> {
  const what = o.protocol?.label ?? 'video';
  if (o.override) {
    const protocols = protocolsOf(o.override);
    if (protocols !== null && (!o.protocol || canSend(protocols, o.protocol.needs))) return use(o.override, 'override');
    say(Glyph.fail, 'red', protocols === null ? `Can't run the ffmpeg you chose: ${o.override}` : `The ffmpeg you chose can't send ${what}: ${o.override}`);
    return null;
  }

  const found = findFfmpeg(o.protocol);
  if (found) return use(found.path, 'found');

  const problem = candidates().length ? `None of the ffmpeg on this Mac can send ${what}` : 'ffmpeg is not installed';
  const brew = findBrew();
  const build = ownBuild(o.protocol);
  const replace = !!brew && spawnSync(brew, ['list', '--formula', 'ffmpeg'], { stdio: 'ignore' }).status === 0;
  const brewCommands = installSteps(o.protocol?.needs, replace).map((args) => `brew ${args.join(' ')}`).join(' && ');

  let fix: Fix;
  if (o.autoYes && build) {
    say(Glyph.waiting, 'dim', `${problem}. --yes: downloading a ready-made one.`);
    fix = Fix.Download;
  } else if (!o.interactive || o.autoYes) {
    // say(), not human(): in --json mode these hints must reach the AI assistant as log events.
    say(Glyph.fail, 'red', `${problem}.`);
    if (build) say(' ', 'dim', 'Add --yes to download a ready-made one automatically, or install one yourself:');
    say(' ', 'dim', `${brew ? '' : `${HOMEBREW_INSTALL} && `}${brewCommands}`);
    return null;
  } else {
    const options: Choice<Fix>[] = [
      ...(build ? [{ label: `Download a ready-made ffmpeg ${OWN_FFMPEG.version} with SRT  ${paint('dim', '(recommended, about a minute, into ~/.pushlive)')}`, summary: 'download', value: Fix.Download }] : []),
      ...(brew ? [{ label: `Build one with Homebrew  ${paint('dim', `(several minutes: ${brewCommands})`)}`, summary: 'Homebrew', value: Fix.Homebrew }] : []),
      { label: 'No, quit', summary: 'quit', value: Fix.Quit },
    ];
    // Never default to the Homebrew row: it can uninstall the ffmpeg already there.
    fix = (await choose(io, `${problem}. Get one that can?`, options, build ? 0 : options.length - 1)).value;
  }

  if (fix === Fix.Download) {
    try {
      const path = await downloadFfmpeg((text) => say(Glyph.waiting, 'dim', paint('dim', text)));
      const protocols = protocolsOf(path);
      if (protocols === null || (o.protocol && !canSend(protocols, o.protocol.needs))) throw new Error(`the downloaded ffmpeg can't send ${what}`);
      say(Glyph.ok, 'green', `ffmpeg ready: ${path}`);
      return use(path, 'download');
    } catch (err) {
      say(Glyph.fail, 'red', (err as Error).message);
      return null;
    }
  }
  if (fix === Fix.Homebrew && brew) {
    for (const args of installSteps(o.protocol?.needs, replace)) {
      const ok = spawnSync(brew, args, { stdio: 'inherit' }).status === 0;
      if (!ok && args[0] !== 'uninstall') {
        say(Glyph.fail, 'red', `brew ${args.join(' ')} didn't finish. Run it yourself, then start pushlive again.`);
        return null;
      }
    }
    const built = findFfmpeg(o.protocol);
    if (built) {
      say(Glyph.ok, 'green', `ffmpeg ready: ${built.path}`);
      return use(built.path, 'homebrew');
    }
    say(Glyph.fail, 'red', `The new ffmpeg still can't send ${what}. Run pushlive --doctor to see what is installed.`);
  }
  return null;
}

/**
 * `pushlive --doctor`: every ffmpeg on this Mac, what each can send, and which one pushlive would use for SRT.
 * In --json mode one `doctor` event instead. The text goes to stdout, so colour follows stdout.
 */
export function doctor(override?: string): void {
  const bins = override ? [override] : candidates();
  const srt = PROTOCOLS.srt;
  const style = process.stdout.isTTY ? paint : (_style: Parameters<typeof paint>[0], text: string) => text;
  const rows = bins.map((bin) => {
    const protocols = protocolsOf(bin);
    const sends = protocols === null ? [] : Menu.protocols.filter((s) => {
      const p = PROTOCOLS[s];
      return p && canSend(protocols, p.needs);
    }).map((s) => PROTOCOLS[s]?.label ?? s);
    return { path: bin, protocols, version: protocols === null ? null : versionOf(bin), sends };
  });
  const chosen = findFfmpeg(srt, bins);
  if (isJsonMode()) {
    emit('doctor', { ffmpeg: rows.map(({ path, version, sends }) => ({ path, version, sends })), uses: chosen?.path ?? null });
    return;
  }
  console.log(style('bold', override ? 'The ffmpeg you chose:' : 'ffmpeg on this Mac, in the order pushlive tries them:'));
  if (!rows.length) console.log('  none found');
  for (const { path, protocols, version, sends } of rows) {
    const mark = srt && protocols !== null && canSend(protocols, srt.needs) ? style('green', Glyph.ok) : style('red', Glyph.fail);
    console.log(`  ${mark} ${path}  ${style('dim', version ?? '')}  ${protocols === null ? "doesn't run" : `sends ${sends.join(' ') || 'nothing'}`}`);
  }
  const none = override ? "none (the ffmpeg you chose can't send SRT)" : 'none yet; it offers to download one (or run with --yes)';
  console.log(`\n${style('bold', 'For SRT pushlive uses:')} ${chosen?.path ?? none}`);
  if (override) return;
  const build = ownBuild();
  console.log(style('dim', build ? `Ready-made download for this Mac (${process.arch}): ffmpeg ${OWN_FFMPEG.version} from ${build.url}` : `No ready-made download for this Mac (${process.arch}).`));
  console.log(style('dim', `Homebrew: ${findBrew() ?? 'not installed'}`));
}

function use(path: string, source: 'override' | 'found' | 'download' | 'homebrew'): string {
  useFfmpeg(path);
  emit('ffmpeg', { path, version: versionOf(path), source });
  return path;
}
