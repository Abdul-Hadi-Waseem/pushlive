# Pushlive

**Push a live test stream to any SRT, RTMP, RTSP, RTP, UDP or TCP URL from your Mac. One command, no video files needed.**

Someone sends you an ingest URL and asks you to "push something to it". Pushlive does exactly that: it sends a
broadcast-style 1080p50 test stream, shows you live whether it's getting through, reconnects by itself if the
link drops, and stops cleanly when you press Ctrl+C.

```
npx pushlive
```

Pushlive needs ffmpeg. If yours is missing, or can't send SRT (Homebrew's standard `brew install ffmpeg` can't),
Pushlive offers to install one that can, with Homebrew, and then carries on. That build compiles from source, so it
takes a few minutes the first time.

## Just run `pushlive`

Run it with no URL and it asks you everything, one step at a time. First it asks for the URL: paste it, and the
protocol is read from it. Press Enter instead to pick a protocol from a menu. In the menus, use the arrow keys (or
j/k, or a number) to pick, Enter to accept, and `c` to type your own value. The default is always pre-selected, so
Enter all the way through pushes with sensible settings.

```
? Protocol (↑/↓ move · Enter select)
  ❯ SRT    srt://host:port  (default)
    RTMP   rtmp://host/app + stream key
    RTMPS  rtmps://host/app + stream key
    RTSP   rtsp://host:port/path
    …
```

It only asks what applies: SRT latency and stream ID for SRT, the stream key for RTMP (unless the URL already has
one), loop-or-once only for a video file, B-frames only when the profile allows them. Then the source (a test pattern or one of your newest videos from
this folder, ~/Movies or ~/Downloads), how long to run, and every video and audio setting. At the end it prints the
same push as one command, so you can run it again without the questions or send it to someone.

## What you see

```
  ◉ Pushlive 0.2.0

  Target    rtmp://live.example.com/app/***
  Protocol  RTMP · FLV
  Source    Test pattern with a 1 kHz tone
  Video     1920×1080 · 50 fps · H.264 · 12 Mbps · keyframe every 4 s
  Encoder   x264 medium · high profile · 1 B-frame · 3 ref frames
  Audio     AAC · 128 kbps · 48 kHz stereo
  Runs      until you press Ctrl+C

◌ Connecting to live.example.com…
✓ Connected
● LIVE 00:12:34  50 fps  12.5 Mbps ██████████  1.00×  0 dropped
```

- **Every common push protocol.** The URL decides: `srt://`, `rtmp://` and `rtmps://`, `rtsp://`, `rtp://`,
  `udp://`, `tcp://`, and `rist://` where your ffmpeg has it.
- **Nothing to prepare.** The default source is a moving test pattern with a tone, made on the fly.
  Want real pictures? Add `--file video.mp4` and it loops your video, or plays it once with `--once`.
- **Live health at a glance.** Frames per second, the bitrate actually going out (the sparkline dips when it does),
  and speed: when it falls behind real time it turns yellow and tells you why: your upload is full, or your Mac
  can't encode fast enough. Dropped frames turn red.
- **Light on your Mac.** Video files are decoded on the Mac's video chip, so the CPU goes to encoding.
- **Reconnects by itself.** If the link drops it tries again every 5 seconds, and only gives up after 4 quick
  failures in a row, with the reason from ffmpeg. A bad video file or a typo in the command fails at once instead.
- **Secrets stay hidden.** RTMP stream keys, `user:password@` logins and values such as `passphrase`, `password`,
  `key`, `token` and `secret` are shown as `***` everywhere Pushlive prints them. Other parts of the URL, such as an
  SRT `streamid`, are shown as they are.
- **A sharp broadcast recipe.** H.264 high profile (x264 `medium`) with a capped bitrate, a keyframe every 4 seconds
  and AAC stereo. MPEG-TS for SRT, UDP, TCP, RTP and RIST (video PID 256, audio PID 257), FLV for RTMP.

## The command line

```
pushlive "srt://host:port"                    send a test pattern until you press Ctrl+C
pushlive "rtmp://host/app/streamkey"          the same over RTMP
pushlive "srt://host:port" --minutes 30       stop by itself after 30 minutes
pushlive "srt://host:port" --file video.mp4   loop your own video instead
```

| Option | What it does | Default |
| --- | --- | --- |
| `--file <path>` | loop this video instead of the test pattern | test pattern |
| `--once` | with `--file`: play it once, then stop | loop |
| `--minutes <n>` | stop after n minutes | until Ctrl+C |
| `--bitrate <kbps>` | video bitrate | `12000` |
| `--fps <n>` | frames per second | `50` |
| `--height <px>` | picture height; the width follows | `1080` |
| `--preset <name>` | x264 speed, `ultrafast` … `veryslow`; faster is lighter on your Mac, softer on screen | `medium` |
| `--gop <seconds>` | a keyframe every n seconds | `4` |
| `--bframes <n>` | B-frames (always 0 with the baseline profile) | `1` |
| `--refs <n>` | reference frames | `3` |
| `--profile <name>` | H.264 profile: `baseline`, `main`, `high` | `high` |
| `--audio-bitrate <kbps>` | AAC bitrate | `128` |
| `--audio-rate <hz>` | audio sample rate | `48000` |

**Protocol settings go in the URL**, exactly as the receiver gave them to you: an SRT `streamid`, `passphrase` or
`latency`, an RTMP stream key, an RTSP login, and so on. Put the URL in quotes so your shell leaves `?` and `&`
alone. If the URL doesn't set them, Pushlive adds `latency=400000` (400 ms), `connect_timeout=8000` and
`pkt_size=1316` for SRT, and `pkt_size=1316` for UDP and RTP. RTSP is sent over TCP.

| Protocol | Sent as | Note |
| --- | --- | --- |
| SRT, TCP, RIST | MPEG-TS | |
| UDP | MPEG-TS | no connection: Pushlive says "Sending" and can't tell whether anything receives it |
| RTP | MPEG-TS over RTP | no connection, as for UDP |
| RTMP, RTMPS | FLV | the stream key is the last part of the URL |
| RTSP | RTSP publish (ANNOUNCE) over TCP | |

To use `pushlive` without `npx`, install it once: `npm install -g pushlive`.

### In scripts

`pushlive` exits `0` when it finished or you stopped it, `1` when it gave up, never got through before `--minutes`
ran out, ffmpeg is missing or can't send that protocol, or the video file can't be read, and `2` for a mistake in
the command. Status and errors go to stderr (only `--help` and `--version` print to stdout); colours switch off when
it isn't a terminal or `NO_COLOR` is set.

```
pushlive "srt://host:port" --minutes 5 && echo "pushed for 5 minutes"
```

## Troubleshooting

- **"ffmpeg is not installed" / "Your ffmpeg can't send SRT"**: say Yes when Pushlive offers to install one. Or do it
  yourself: `brew tap homebrew-ffmpeg/ffmpeg && brew install homebrew-ffmpeg/ffmpeg/ffmpeg --with-srt` (after
  `brew uninstall ffmpeg` if you installed the standard one). Homebrew's standard ffmpeg has no SRT or RIST; it does
  send RTMP, RTSP, RTP, UDP and TCP. Add `--with-librist` for RIST.
- **"Could not connect" four times**: the URL, port, stream key or streamid is wrong, the receiver isn't running
  yet, or a firewall is in the way. SRT, UDP and RTP use UDP; RTMP, RTSP and TCP use TCP.
- **"Falling behind: your upload is the limit"**: your connection can't carry the bitrate. Each stream needs at
  least its `--bitrate` in upload (two 12 Mbps pushes need 24 Mbps or more). Lower `--bitrate`, push fewer streams at
  once, or use a faster (wired) connection. macOS's `networkQuality` shows your upload capacity.
- **"Falling behind: this Mac can't encode fast enough"**: use the faster `--preset` it suggests (e.g. `veryfast`),
  or a lower `--height` or `--fps`. Several pushes at once share the same CPU.
- **Connected, then dropped at once** (or "Could not connect" although the receiver is up): the receiver refused
  the stream. Often a wrong `streamid`, stream key or `passphrase`, or someone else is already pushing to that URL.

## Good to know

The URL, with any passphrase or stream key, is passed to ffmpeg on its command line, so other programs on your Mac
that list processes (Activity Monitor, `ps`) can see it while Pushlive runs. That is how ffmpeg takes these options.

## Requirements

macOS, Node.js 20 or newer, and ffmpeg (Pushlive offers to install it with Homebrew).

## License

MIT
