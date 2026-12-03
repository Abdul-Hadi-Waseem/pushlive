import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SlowCause, slowCause, slowTip } from '../src/slow.js';

test('slowCause: a busy Mac is the CPU; an idle encoder on a quiet Mac is the upload', () => {
  // The 4K case: load 15.7 on 12 cores, encoder at 356 %.
  assert.equal(slowCause({ load: 15.7, cores: 12, encoderCpu: 356 }), SlowCause.Cpu);
  // The two-streams case: load 9.8 on 12 cores, encoder at 0.2 % (waiting on the network).
  assert.equal(slowCause({ load: 9.8, cores: 12, encoderCpu: 0.2 }), SlowCause.Network);
  // The fresh-install test: medium 1080p50 held back by the upload still uses ~250 %, but the Mac is far from busy.
  assert.equal(slowCause({ load: 4.5, cores: 12, encoderCpu: 250 }), SlowCause.Network);
  // Encoder busy and the Mac fairly busy, but not full: can't tell.
  assert.equal(slowCause({ load: 8, cores: 12, encoderCpu: 250 }), SlowCause.Unknown);
  assert.equal(slowCause({ load: 8, cores: 12, encoderCpu: Number.NaN }), SlowCause.Unknown);
});

test('slowTip: names the cause, shows what is getting out, never suggests the preset in use', () => {
  const network = slowTip(SlowCause.Network, { preset: 'veryfast', targetKbps: 12000, outKbps: 8200 });
  assert.match(network, /your upload is the limit, not this Mac/);
  assert.match(network, /Only 8\.2 of 12 Mbps is getting out/);
  assert.match(network, /Lower --bitrate/);

  const cpu = slowTip(SlowCause.Cpu, { preset: 'veryfast', targetKbps: 12000, outKbps: 9000 });
  assert.match(cpu, /this Mac can't encode fast enough/);
  assert.match(cpu, /--preset superfast/);
  assert.ok(!cpu.includes('--preset veryfast'));
  assert.ok(!slowTip(SlowCause.Cpu, { preset: 'ultrafast', targetKbps: 12000, outKbps: 9000 }).includes('--preset'));

  // Output at or above the target (audio + MPEG-TS overhead) is not called "only".
  assert.ok(!slowTip(SlowCause.Unknown, { preset: 'medium', targetKbps: 12000, outKbps: 12900 }).includes('Only'));
  assert.match(slowTip(SlowCause.Unknown, { preset: 'medium', targetKbps: 12000, outKbps: Number.NaN }), /either this Mac or your upload.*--preset fast/);
});
