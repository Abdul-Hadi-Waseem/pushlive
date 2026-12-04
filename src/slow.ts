import { spawnSync } from 'node:child_process';
import { cpus, loadavg } from 'node:os';
import { PRESETS, SLOW_SPEED, SlowCheck } from './constants.js';

export const SlowCause = { Cpu: 'cpu', Network: 'network', Unknown: 'unknown' } as const;
export type SlowCause = (typeof SlowCause)[keyof typeof SlowCause];

export type Machine = {
  /** 1-minute load average. */
  load: number;
  cores: number;
  /** The encoder's CPU use in percent of one core (macOS `ps %cpu`), or NaN when unknown. */
  encoderCpu: number;
};

/** ffmpeg's `speed=` is an average since the start; this is the speed between two progress reports (NaN when unknown). */
export function reportSpeed(prev: { us: number; at: number } | undefined, cur: { us: number; at: number }): number {
  const wallSeconds = prev ? (cur.at - prev.at) / 1000 : 0;
  return prev && wallSeconds > 0 && cur.us > prev.us ? (cur.us - prev.us) / 1e6 / wallSeconds : Number.NaN;
}

/** A report only counts as slow once the connection is past its grace period. */
export function isSlowReport(speed: number, sinceConnectedMs: number): boolean {
  return sinceConnectedMs >= SlowCheck.graceMs && speed < SLOW_SPEED;
}

/**
 * Falling behind real time has two usual causes. A busy Mac: the load is near the core count. A full upload: the
 * encoder sits nearly idle because SRT/TCP won't take more data, so ffmpeg waits instead of encoding.
 */
export function slowCause(m: Machine): SlowCause {
  if (m.load >= m.cores * SlowCheck.busyLoadPerCore) return SlowCause.Cpu;
  if (Number.isFinite(m.encoderCpu) && m.encoderCpu < SlowCheck.idleEncoderCpu) return SlowCause.Network;
  if (m.load < m.cores * SlowCheck.quietLoadPerCore) return SlowCause.Network;
  return SlowCause.Unknown;
}

/** Reads this Mac's load and the encoder's CPU use right now. */
export function readMachine(encoderPid: number | undefined): Machine {
  const ps = encoderPid ? spawnSync('ps', ['-o', '%cpu=', '-p', String(encoderPid)], { encoding: 'utf8' }) : undefined;
  return { load: loadavg()[0] ?? 0, cores: cpus().length, encoderCpu: Number.parseFloat(ps?.stdout ?? '') };
}

/** What to tell the user; never suggests the preset already in use. */
export function slowTip(cause: SlowCause, o: { preset: string; targetKbps: number; outKbps: number }): string {
  const faster = PRESETS[PRESETS.indexOf(o.preset as (typeof PRESETS)[number]) - 1];
  // Audio and MPEG-TS overhead put the output above the video bitrate; only call it short when it really is.
  const short = Number.isFinite(o.outKbps) && o.outKbps < o.targetKbps * SlowCheck.shortOutputRatio;
  const out = short ? `Only ${(o.outKbps / 1000).toFixed(1)} of ${o.targetKbps / 1000} Mbps is getting out. ` : '';
  switch (cause) {
    case SlowCause.Network:
      return `Falling behind: your upload is the limit, not this Mac. ${out}Lower --bitrate, push fewer streams at once, or use a faster connection.`;
    case SlowCause.Cpu:
      return `Falling behind: this Mac can't encode fast enough. Try ${faster ? `--preset ${faster}, ` : ''}a lower --height or --fps, or fewer streams at once.`;
    default:
      return `Falling behind real time: either this Mac or your upload can't keep up. ${out}Try a lower --bitrate${faster ? ` or --preset ${faster}` : ''}.`;
  }
}
