# Pushlive

**Push a live test stream to any SRT, RTMP, RTSP, RTP, UDP or TCP URL from your Mac. One command, no video files needed.**

Someone sends you an ingest URL and asks you to "push something to it". Pushlive does exactly that: it sends a
broadcast-style 1080p50 test stream, shows you live whether it's getting through, reconnects by itself if the
link drops, and stops cleanly when you press Ctrl+C.

```
npx pushlive
```

Pushlive needs ffmpeg, and works with whichever one you have: it checks every ffmpeg on your Mac (all of PATH,
Homebrew, MacPorts) and uses one that can send your protocol. If none can (Homebrew's standard
`brew install ffmpeg`, for one, has no SRT), it offers to download a ready-made ffmpeg with SRT into `~/.pushlive`
(about 30 MB, checked against a pinned SHA256; nothing else on your Mac is changed), or to build one with Homebrew.

Or ask your AI assistant: *"Install pushlive and push SRT to srt://host:port"*. See below.

## For AI assistants

This section is for AI coding assistants (Claude Code, Cursor, Codex and others) asked to push a stream with
Pushlive. Run it without questions and read its JSON output:

```
npx -y pushlive "<URL>" --yes --json --minutes 10
```

- **`<URL>`** is the URL the user gave, in quotes, exactly as given: `srt://…`, `rtmp://…/app/key`, `rtsp://…`,
  `rtp://…`, `udp://…` or `tcp://…`. The protocol comes from the URL.
- **`--yes`** never asks anything. If no ffmpeg on the Mac can send the protocol, Pushlive downloads a checked,
  ready-made one into `~/.pushlive` and carries on.
- **`--json`** prints one JSON object per line on stdout and nothing else: `start`, `ffmpeg`, `connecting`,
  `connected`, `status` (every 10 s: `live_s`, `fps`, `mbps`, `speed`, `dropped`), `slow` (with `cause`: `network`, `cpu` or
  `unknown`, and a `message`), `disconnected`, `retry`, and always a final `end` with `result` (`done`, `stopped` or
  `failed`), `exit_code` and `reason`. `--help`, `--version` and `--doctor` give one `help`, `version` or `doctor`
  event, then `end`. Secrets (passphrase, stream key, password) appear as `***`.
- **Always give `--minutes`**, or run it in the background: without it Pushlive streams until stopped. To stop it,
  send SIGINT (like Ctrl+C); it ends with `{"event":"end","result":"stopped",…}`.
- **Exit codes:** `0` finished or stopped, `1` failed (gave up, no usable ffmpeg, bad video file), `2` bad command.
- **Tell the user what happened:** confirm `connected` and one healthy `status` (`speed` about 1.0). If a `slow` event
  says `network`, the user's upload is too slow for the bitrate: suggest `--bitrate 4000` or fewer streams. If it
  says `cpu`, suggest `--preset veryfast`.
- **Other settings** are flags too: `--file <video>`, `--bitrate <kbps>`, `--fps`, `--height`, `--preset`; see
  `npx -y pushlive --help`. `npx -y pushlive --doctor` shows which ffmpeg it would use.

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
  ◉ Pushlive 0.3.2

  Target    rtmp://live.example.com/app/***
  Protocol  RTMP · FLV
  Source    Test pattern with a 1 kHz tone
  Video     1920×1080 · 50 fps · H.264 · 12 Mbps · keyframe every 4 s
  Encoder   x264 medium · high profile · 1 B-frame · 3 ref frames
  Audio     AAC · 128 kbps · 48 kHz stereo
  ffmpeg    /opt/homebrew/bin/ffmpeg (9.1)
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
- **Secrets stay hidden.** RTMP stream keys, `user:password@` logins and the values of any parameter whose name contains
  `secret`, `token`, `key`, `pass`, `auth` or `sign` (`passphrase`, `txSecret`, `auth_key`…) are shown as `***`
  everywhere Pushlive prints them. Other parts of the URL, such as an
  SRT `streamid`, are shown as they are.
- **A sharp broadcast recipe.** H.264 high profile (x264 `medium`) with a capped bitrate, a keyframe every 4 seconds
  and AAC stereo. MPEG-TS for SRT, UDP, TCP, RTP and RIST (video PID 256, audio PID 257), FLV for RTMP.

## The command line

```
pushlive "srt://host:port"                    asks what to push (Enter = test pattern), then pushes until Ctrl+C
pushlive "rtmp://host/app/streamkey"          the same over RTMP
pushlive "srt://host:port" --minutes 30       stop by itself after 30 minutes
pushlive "srt://host:port" --file video.mp4   loop your own video, no questions
```

With a URL, the only question is the source: the test pattern, one of your newest videos, or any path you type. Give
`--file` (or `--yes`, or `--json`) and nothing is asked at all.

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
| `-y`, `--yes` | never ask; download a ready-made ffmpeg if none here can send the protocol | ask |
| `--json` | one JSON event per line on stdout (see "For AI assistants") | off |
| `--ffmpeg <path>` | use exactly this ffmpeg (or set `PUSHLIVE_FFMPEG`) | best one found |
| `--doctor` | list every ffmpeg on this Mac and what each can send | |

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
ran out, ffmpeg is missing or can't send that protocol, or the video file can't be played, and `2` for a mistake in
the command (including a `--file` that doesn't exist). Status and errors go to stderr (`--help`, `--version`,
`--doctor` and `--json` events print to stdout); colours switch off when it isn't a terminal or `NO_COLOR` is set.

```
pushlive "srt://host:port" --minutes 5 --yes && echo "pushed for 5 minutes"
```

## Troubleshooting

- **"ffmpeg is not installed" / "None of the ffmpeg on this Mac can send SRT"**: choose **Download** when Pushlive
  offers (or run with `--yes`). `pushlive --doctor` lists every ffmpeg it found and what each can send.
  Homebrew's standard ffmpeg has no SRT or RIST (it does send RTMP, RTSP, RTP, UDP and TCP). To build one with SRT
  yourself: `brew tap homebrew-ffmpeg/ffmpeg && brew install homebrew-ffmpeg/ffmpeg/ffmpeg --with-srt`, after
  `brew uninstall ffmpeg` if you have the standard one; add `--with-librist` for RIST (the download has no RIST).
- **Use one particular ffmpeg**: `--ffmpeg /path/to/ffmpeg`, or set `PUSHLIVE_FFMPEG`.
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

macOS, Node.js 20 or newer, and ffmpeg: any you already have, or the one Pushlive downloads for you.

The downloadable ffmpeg is the static macOS build from [Martin Riedl's FFmpeg build server](https://ffmpeg.martin-riedl.de/)
(ffmpeg 9.1, GPL v3), fetched from its fixed release URL and refused unless its SHA256 matches the one pinned in
Pushlive. It is not shipped inside the npm package.

## License

MIT
