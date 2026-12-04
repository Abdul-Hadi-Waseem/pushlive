import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PROTOCOLS } from '../src/constants.js';
import {
  buildFfmpegArgs,
  canSend,
  createProgressParser,
  DEFAULT_ENCODE,
  protocolOf,
  redactUrl,
  widthFor,
  withDefaults,
  type Progress,
} from '../src/ffmpeg.js';

const base = { ...DEFAULT_ENCODE, url: 'srt://example.test:9000' };
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

test('protocolOf knows every supported scheme, case-insensitively, and nothing else', () => {
  for (const scheme of Object.keys(PROTOCOLS)) assert.ok(protocolOf(`${scheme}://example.test:1`), scheme);
  assert.equal(protocolOf('SRT://example.test:9000')?.label, 'SRT');
  assert.equal(protocolOf('rtmps://example.test/app/key')?.muxer, 'flv');
  assert.equal(protocolOf('srt://'), undefined);
  assert.equal(protocolOf('http://example.test/live'), undefined);
  assert.equal(protocolOf('example.test:9000'), undefined);
  assert.equal(protocolOf(' srt://example.test:9000'), undefined);
});

test('withDefaults adds only the missing options', () => {
  const srt = PROTOCOLS.srt?.urlDefaults ?? {};
  assert.equal(withDefaults('srt://h:1', srt), 'srt://h:1?latency=400000&connect_timeout=8000&pkt_size=1316');
  assert.equal(
    withDefaults('srt://h:1?latency=200000&streamid=abc', srt),
    'srt://h:1?latency=200000&streamid=abc&connect_timeout=8000&pkt_size=1316',
  );
  assert.equal(withDefaults('srt://h:1?LATENCY=1&connect_timeout=2&pkt_size=3', srt), 'srt://h:1?LATENCY=1&connect_timeout=2&pkt_size=3');
  assert.equal(withDefaults('rtmp://h/app/key', {}), 'rtmp://h/app/key');
});

test('withDefaults keeps a raw streamid byte for byte', () => {
  const url = 'srt://h:1?streamid=#!::r=live/one,m=publish';
  assert.ok(withDefaults(url, { pkt_size: '1316' }).startsWith(`${url}&`));
});

test('redactUrl hides secret query values and nothing else', () => {
  assert.equal(
    redactUrl('srt://h:1?streamid=a&passphrase=hunter2secret&latency=1'),
    'srt://h:1?streamid=a&passphrase=***&latency=1',
  );
  assert.equal(redactUrl('srt://h:1?Passphrase=x'), 'srt://h:1?Passphrase=***');
  assert.equal(redactUrl('srt://h:1?streamid=a'), 'srt://h:1?streamid=a');
  for (const key of ['password', 'pass', 'key', 'streamkey', 'token', 'secret', 'auth']) {
    assert.equal(redactUrl(`udp://h:1?x=1&${key}=S3CRET&y=2`), `udp://h:1?x=1&${key}=***&y=2`, key);
  }
  // Names are matched by substring, so vendor-specific names are covered too.
  for (const key of ['passphrase', 'txSecret', 'hwSecret', 'auth_key', 'streamkey', 'X-Api-Token', 'sign']) {
    assert.equal(redactUrl(`srt://h:1?${key}=S3CRET&x=1`), `srt://h:1?${key}=***&x=1`, key);
  }
  const plain = 'srt://h:1?latency=120000&streamid=live/one&pkt_size=1316&mode=caller';
  assert.equal(redactUrl(plain), plain);
});

test('redactUrl hides the whole login password, even with @ or : in it', () => {
  assert.equal(redactUrl('rtsp://user:p@ss@host:554/stream'), 'rtsp://user:***@host:554/stream');
  assert.equal(redactUrl('rtsp://user:a:b@host/stream'), 'rtsp://user:***@host/stream');
  assert.equal(redactUrl('srt://host:1?streamid=a@b'), 'srt://host:1?streamid=a@b');
});

test('redactUrl also covers a split URL, a space or quote in the value, and & in place of ?', () => {
  assert.equal(redactUrl('passphrase=TOPSECRET2'), 'passphrase=***');
  assert.equal(redactUrl('Unexpected argument: passphrase=TOPSECRET2'), 'Unexpected argument: passphrase=***');
  assert.equal(redactUrl('srt://h:1?passphrase=abc def"ghi1234&x=1'), 'srt://h:1?passphrase=***&x=1');
  assert.equal(redactUrl('srt://h:1&passphrase=TOPSECRET5'), 'srt://h:1&passphrase=***');
});

test('redactUrl hides RTMP stream keys and URL passwords', () => {
  assert.equal(redactUrl('rtmp://live.example.test/app/sk_live_ABC123'), 'rtmp://live.example.test/app/***');
  assert.equal(redactUrl('rtmps://h:443/live2/x/KEY-9?vhost=a'), 'rtmps://h:443/live2/x/***?vhost=a');
  assert.equal(redactUrl('Error opening rtmp://h/app/KEY: I/O error'), 'Error opening rtmp://h/app/*** I/O error');
  assert.equal(redactUrl('rtmp://h/app'), 'rtmp://h/app');
  assert.equal(redactUrl('rtsp://admin:Pa55word@cam.example.test:554/stream'), 'rtsp://admin:***@cam.example.test:554/stream');
  assert.equal(redactUrl('rtsp://cam.example.test/stream'), 'rtsp://cam.example.test/stream');
});

test('widthFor gives an even 16:9 width', () => {
  assert.equal(widthFor(1080), 1920);
  assert.equal(widthFor(720), 1280);
  assert.equal(widthFor(540) % 2, 0);
});

test('buildFfmpegArgs: test pattern, medium preset without zerolatency, GOP of 4 s, capped bitrate', () => {
  const args = buildFfmpegArgs(base);
  const joined = args.join(' ');
  assert.match(joined, /-f lavfi -i testsrc2=size=1920x1080:rate=50/);
  assert.match(joined, /-f lavfi -i sine=frequency=1000:sample_rate=48000/);
  assert.equal(after(args, '-preset'), 'medium');
  assert.ok(!args.includes('-tune'));
  assert.match(joined, /-b:v 12000k -maxrate 12000k -bufsize 24000k/);
  assert.match(joined, /-g 200 -keyint_min 200 -sc_threshold 0/);
  assert.ok(!args.includes('-t'));
  assert.equal(args.at(-1), withDefaults(base.url, PROTOCOLS.srt?.urlDefaults ?? {}));
  assert.equal(args.at(-2), 'mpegts');
});

test('buildFfmpegArgs: own file loops unless --once, audio optional, duration set', () => {
  const looped = buildFfmpegArgs({ ...base, file: '/videos/a b.mp4', fps: 25, seconds: 90 });
  assert.match(looped.join(' '), /-stream_loop -1 -i \/videos\/a b\.mp4 -map 0:v:0 -map 0:a:0\?/);
  assert.ok(!looped.join(' ').includes('lavfi'));
  assert.match(looped.join(' '), /^.*-hwaccel videotoolbox -re -stream_loop/);
  assert.ok(!buildFfmpegArgs(base).includes('-hwaccel'), 'the test pattern needs no decoding');
  assert.match(looped.join(' '), /-g 100 -keyint_min 100/);
  assert.equal(after(looped, '-t'), '90');
  const once = buildFfmpegArgs({ ...base, file: '/videos/a.mp4', once: true });
  assert.ok(!once.includes('-stream_loop'));
});

test('buildFfmpegArgs picks the muxer, PIDs, extra args and URL defaults from the scheme', () => {
  const cases = [
    ['srt://h:1', 'mpegts', true],
    ['tcp://h:1', 'mpegts', true],
    ['udp://h:1', 'mpegts', true],
    ['rtp://h:1', 'rtp_mpegts', true],
    ['rtmp://h/app/key', 'flv', false],
    ['rtmps://h/app/key', 'flv', false],
    ['rtsp://h:554/live', 'rtsp', false],
  ] as const;
  for (const [url, muxer, pinsPids] of cases) {
    const args = buildFfmpegArgs({ ...base, url });
    assert.equal(args.at(-2), muxer, url);
    assert.equal(args.join(' ').includes('-streamid 0:256 -streamid 1:257'), pinsPids, url);
  }
  assert.equal(buildFfmpegArgs({ ...base, url: 'udp://h:1' }).at(-1), 'udp://h:1?pkt_size=1316');
  assert.equal(buildFfmpegArgs({ ...base, url: 'rtmp://h/app/key' }).at(-1), 'rtmp://h/app/key');
  assert.match(buildFfmpegArgs({ ...base, url: 'rtsp://h/live' }).join(' '), /-rtsp_transport tcp -f rtsp rtsp:\/\/h\/live$/);
  assert.throws(() => buildFfmpegArgs({ ...base, url: 'http://h/x?token=SECRET' }), (err: Error) => !err.message.includes('SECRET'));
});

test('buildFfmpegArgs uses every encode setting; baseline forces 0 B-frames', () => {
  const args = buildFfmpegArgs({
    ...base, fps: 25, gopSeconds: 2, bframes: 3, refs: 4, profile: 'main', preset: 'veryfast', audioKbps: 192, audioRate: 44100,
  });
  assert.equal(after(args, '-g'), '50');
  assert.equal(after(args, '-keyint_min'), '50');
  assert.equal(after(args, '-bf'), '3');
  assert.equal(after(args, '-refs'), '4');
  assert.equal(after(args, '-profile:v'), 'main');
  assert.equal(after(args, '-preset'), 'veryfast');
  assert.equal(after(args, '-b:a'), '192k');
  assert.equal(after(args, '-ar'), '44100');
  assert.match(args.join(' '), /sine=frequency=1000:sample_rate=44100/);
  assert.equal(after(buildFfmpegArgs({ ...base, profile: 'baseline', bframes: 2 }), '-bf'), '0');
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

test('canSend looks in the Output section only', () => {
  const out = 'Supported file protocols:\nInput:\n  file\n  rist\n  srt\nOutput:\n  file\n  rtmp\n  srt\n';
  assert.equal(canSend(out, 'srt'), true);
  assert.equal(canSend(out, 'rtmp'), true);
  assert.equal(canSend(out, 'rist'), false);
  assert.equal(canSend('', 'srt'), false);
});
