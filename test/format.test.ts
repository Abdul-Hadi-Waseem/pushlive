import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatDuration, safeText, sparkline } from '../src/format.js';

test('safeText strips escape sequences and bidi overrides from outside text', () => {
  assert.equal(safeText('ok\x1b[2J\x1b]0;pwned\x07 done'), 'ok[2J]0;pwned done');
  assert.equal(safeText('abc‮def'), 'abcdef');
  assert.equal(safeText('srt://h:1?streamid=#!::r=live'), 'srt://h:1?streamid=#!::r=live');
});

test('formatDuration pads hours, minutes and seconds', () => {
  assert.equal(formatDuration(0), '00:00:00');
  assert.equal(formatDuration(3_723_999), '01:02:03');
  assert.equal(formatDuration(-5), '00:00:00');
});

test('sparkline scales from zero, so a steady rate is a full flat line', () => {
  assert.equal(sparkline([]), '');
  assert.equal(sparkline([0, 7, 14]), '▁▅█');
  assert.equal(sparkline([12_500, 12_480, 12_520]), '███');
  assert.equal(sparkline([0, 0]), '▁▁');
});
