# Pushlive

**Push a live test stream to any SRT URL from your Mac. One command, no video files needed.**

Someone sends you an SRT URL and asks you to "push something to it". Pushlive does exactly that: it sends a
broadcast-style 1080p50 test stream, shows you live whether it's getting through, reconnects by itself if the
link drops, and stops cleanly when you press Ctrl+C.

```
brew install ffmpeg
npx pushlive "srt://host:port"
```

## What you see

```
  ◉ Pushlive 0.1.0

  Target  srt://ingest.example.com:9000?streamid=demo&passphrase=***
  Source  Test pattern with a 1 kHz tone
  Video   1920×1080 · 50 fps · H.264 · 12 Mbps · keyframe every 4 s
  Audio   AAC · 128 kbps · 48 kHz stereo
  Runs    until you press Ctrl+C

◌ Connecting to ingest.example.com:9000…
✓ Connected
● LIVE 00:12:34  50 fps  12.5 Mbps ██████████  1.00×  0 dropped
```

- **Nothing to prepare.** The default source is a moving test pattern with a tone, made on the fly.
  Want real pictures? Add `--file video.mp4` and it loops your video instead.
- **Live health at a glance.** Frames per second, the bitrate actually going out (the sparkline dips when it does),
  and speed: when it falls behind real time it turns yellow, meaning your Mac can't keep up. Dropped frames turn red.
- **Reconnects by itself.** If the link drops it tries again every 5 seconds, and only gives up after 4 quick
  failures in a row, with the reason from ffmpeg. A bad video file or a typo in the command fails at once instead.
- **Passphrases stay hidden.** A `passphrase` in the URL is shown as `***` everywhere Pushlive prints it. Other
  parts of the URL, such as `streamid`, are shown as they are.
- **A sensible broadcast recipe.** H.264 high profile with a capped bitrate, a keyframe every 4 seconds, AAC stereo,
  MPEG-TS over SRT. The same settings work for most live ingest services.

## The command line

```
pushlive "srt://host:port"                    send a test pattern until you press Ctrl+C
pushlive "srt://host:port" --minutes 30       stop by itself after 30 minutes
pushlive "srt://host:port" --file video.mp4   loop your own video instead
```

| Option | What it does | Default |
| --- | --- | --- |
| `--file <path>` | loop this video instead of the test pattern | test pattern |
| `--minutes <n>` | stop after n minutes | until Ctrl+C |
| `--bitrate <kbps>` | video bitrate | `12000` |
| `--fps <n>` | frames per second | `50` |
| `--height <px>` | picture height; the width follows | `1080` |

**SRT settings go in the URL**, exactly as the receiver gave them to you: `streamid`, `passphrase`, `latency`
and so on. Put the URL in quotes so your shell leaves `?` and `&` alone. If the URL doesn't set them, Pushlive
adds `latency=400000` (400 ms), `connect_timeout=8000` and `pkt_size=1316`.

To use `pushlive` without `npx`, install it once: `npm install -g pushlive`.

### In scripts

`pushlive` exits `0` when it finished or you stopped it, `1` when it gave up, never got through before `--minutes`
ran out, ffmpeg is missing or the video file can't be read, and `2` for a mistake in the command. Status and errors go to stderr (only `--help` and `--version` print to stdout); colours switch off when it isn't a terminal or `NO_COLOR` is set.

```
pushlive "srt://host:port" --minutes 5 && echo "pushed for 5 minutes"
```

## Troubleshooting

- **"ffmpeg is not installed" / "can't send SRT"**: `brew install ffmpeg`. Homebrew's ffmpeg includes SRT.
- **"Could not connect" four times**: the URL, port or streamid is wrong, the receiver isn't running yet, or a
  firewall is in the way. SRT uses UDP.
- **Speed stays below 1.00×**: your Mac can't encode 1080p50 in real time. Try `--height 720 --fps 25`.
- **Connected, then dropped at once** (or "Could not connect" although the receiver is up): the receiver refused
  the stream. Often a wrong `streamid` or `passphrase`, or someone else is already pushing to that URL.

## Good to know

The URL, passphrase included, is passed to ffmpeg on its command line, so other programs on your Mac that list
processes (Activity Monitor, `ps`) can see it while Pushlive runs. That is how ffmpeg takes SRT options.

## Requirements

macOS, Node.js 22 or newer, and ffmpeg with SRT support (`brew install ffmpeg`).

## License

MIT
