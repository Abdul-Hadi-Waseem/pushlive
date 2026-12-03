import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildFfmpegArgs,
  createProgressParser,
  isSrtUrl,
  redactUrl,
  srtSupported,
  widthFor,
  withSrtDefaults,
  type Progress,
} from '../src/ffmpeg.js';

const base = { url: 'srt://example.test:9000', bitrateKbps: 12000, fps: 50, height: 1080 };

test('isSrtUrl accepts srt:// only', () => {
  assert.equal(isSrtUrl('srt://example.test:9000'), true);
  assert.equal(isSrtUrl('SRT://example.test:9000'), true);
  assert.equal(isSrtUrl('srt://'), false);
  assert.equal(isSrtUrl('rtmp://example.test/live'), false);
  assert.equal(isSrtUrl('example.test:9000'), false);
});

test('withSrtDefaults adds only the missing options', () => {
  assert.equal(
    withSrtDefaults('srt://h:1'),
    'srt://h:1?latency=400000&connect_timeout=8000&pkt_size=1316',
  );
  assert.equal(
    withSrtDefaults('srt://h:1?latency=200000&streamid=abc'),
    'srt://h:1?latency=200000&streamid=abc&connect_timeout=8000&pkt_size=1316',
  );
  assert.equal(
    withSrtDefaults('srt://h:1?LATENCY=1&connect_timeout=2&pkt_size=3'),
    'srt://h:1?LATENCY=1&connect_timeout=2&pkt_size=3',
  );
});

test('withSrtDefaults keeps a raw streamid byte for byte', () => {
  const url = 'srt://h:1?streamid=#!::r=live/one,m=publish';
  assert.ok(withSrtDefaults(url).startsWith(`${url}&`));
});

test('redactUrl hides the passphrase and nothing else', () => {
  assert.equal(
    redactUrl('srt://h:1?streamid=a&passphrase=hunter2secret&latency=1'),
    'srt://h:1?streamid=a&passphrase=***&latency=1',
  );
  assert.equal(redactUrl('srt://h:1?Passphrase=x'), 'srt://h:1?Passphrase=***');
  assert.equal(redactUrl('srt://h:1?streamid=a'), 'srt://h:1?streamid=a');
});

test('redactUrl also covers a split URL, a space or quote in the value, and & in place of ?', () => {
  assert.equal(redactUrl('passphrase=TOPSECRET2'), 'passphrase=***');
  assert.equal(redactUrl('Unexpected argument: passphrase=TOPSECRET2'), 'Unexpected argument: passphrase=***');
  assert.equal(redactUrl('srt://h:1?passphrase=abc def"ghi1234&x=1'), 'srt://h:1?passphrase=***&x=1');
  assert.equal(redactUrl('srt://h:1&passphrase=TOPSECRET5'), 'srt://h:1&passphrase=***');
  assert.equal(redactUrl('srt://h:1?mypassphrase=keep'), 'srt://h:1?mypassphrase=keep');
});

test('widthFor gives an even 16:9 width', () => {
  assert.equal(widthFor(1080), 1920);
  assert.equal(widthFor(720), 1280);
  assert.equal(widthFor(540) % 2, 0);
});

test('buildFfmpegArgs: test pattern with tone, GOP of 4 s, CBR-ish', () => {
  const args = buildFfmpegArgs(base);
  const joined = args.join(' ');
  assert.match(joined, /-f lavfi -i testsrc2=size=1920x1080:rate=50/);
  assert.match(joined, /-f lavfi -i sine=frequency=1000:sample_rate=48000/);
  assert.match(joined, /-b:v 12000k -maxrate 12000k -bufsize 24000k/);
  assert.match(joined, /-g 200 -keyint_min 200 -sc_threshold 0/);
  assert.ok(!args.includes('-t'));
  assert.equal(args.at(-1), withSrtDefaults(base.url));
  assert.equal(args.at(-2), 'mpegts');
});

test('buildFfmpegArgs: own file loops, audio optional, duration set', () => {
  const args = buildFfmpegArgs({ ...base, file: '/videos/a b.mp4', fps: 25, seconds: 90 });
  const joined = args.join(' ');
  assert.match(joined, /-stream_loop -1 -i \/videos\/a b\.mp4 -map 0:v:0 -map 0:a:0\?/);
  assert.ok(!joined.includes('lavfi'));
  assert.match(joined, /-g 100 -keyint_min 100/);
  assert.equal(args[args.indexOf('-t') + 1], '90');
});

test('createProgressParser emits one block per progress= line, across chunk splits', () => {
  const blocks: Progress[] = [];
  const feed = createProgressParser((p) => blocks.push(p));
  feed('frame=10\nfps=50.0\nbitr');
  feed('ate=12000.5kbits/s\nspeed=   1x\nprogress=continue\nframe=20\n');
  feed('progress=end\n');
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0], { frame: '10', fps: '50.0', bitrate: '12000.5kbits/s', speed: '1x', progress: 'continue' });
  assert.deepEqual(blocks[1], { frame: '20', progress: 'end' });
});

test('srtSupported looks in the Output section only', () => {
  assert.equal(srtSupported('Supported file protocols:\nInput:\n  file\n  srt\nOutput:\n  file\n  srt\n'), true);
  assert.equal(srtSupported('Supported file protocols:\nInput:\n  file\n  srt\nOutput:\n  file\n'), false);
  assert.equal(srtSupported(''), false);
});
