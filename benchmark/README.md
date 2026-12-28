# Benchmark

How many bugs does an agent find with this server, with
[Apple's Safari MCP server](https://webkit.org/blog/18136/introducing-the-safari-mcp-server-for-web-developers/)
and with [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp)?

We made this benchmark ourselves, so read [the limits](#limits) too.

## Results

Measured on 28 December 2026. Each row is 5 runs on a site with 6 bugs, so 30 is
the most a row can score. Calls, cost and time are averages per run.

### Shop on an iPhone

| Model      | Server   | Bugs found   | Calls | Cost   | Time  |
| ---------- | -------- | ------------ | ----- | ------ | ----- |
| Haiku 5.5  | This one | **27 of 30** | 50    | $0.022 | 91 s  |
| Haiku 5.5  | Apple    | 15 of 30     | 49    | $0.027 | 117 s |
| Haiku 5.5  | Chrome   | 17 of 30     | 47    | $0.040 | 86 s  |
| Sonnet 5.6 | This one | 29 of 30     | 48    | $0.293 | 85 s  |
| Sonnet 5.6 | Apple    | **30 of 30** | 20    | $0.270 | 48 s  |
| Sonnet 5.6 | Chrome   | **30 of 30** | 24    | $0.259 | 48 s  |

### Account page on the Mac

| Model      | Server   | Bugs found   | Calls | Cost   | Time  |
| ---------- | -------- | ------------ | ----- | ------ | ----- |
| Haiku 5.5  | This one | **26 of 30** | 28    | $0.010 | 41 s  |
| Haiku 5.5  | Apple    | 25 of 30     | 38    | $0.012 | 277 s |
| Haiku 5.5  | Chrome   | 22 of 30     | 36    | $0.014 | 42 s  |
| Sonnet 5.6 | This one | **30 of 30** | 28    | $0.182 | 48 s  |
| Sonnet 5.6 | Apple    | **30 of 30** | 38    | $0.173 | 155 s |
| Sonnet 5.6 | Chrome   | 26 of 30     | 42    | $0.265 | 64 s  |

## What it shows

- **A small model finds more iPhone bugs when it has an iPhone.** Without one,
  Haiku never found the page that crashes on iPhone, and mostly missed the menu
  that does not open on tap and the Pay button that is cut off.
- **A larger model does not need one for these bugs.** Sonnet found them with
  every server, and faster with the other two. It mostly read the site's code
  and knew what an iPhone would do.
- **Only our runs missed the notch**, in 4 of 10. Safari reports no safe areas
  while the phone is upright, and Haiku mostly took that as the answer.
- **On the Mac, this server and Apple's find the same bugs.** With Apple's
  server, a click that opens a dialog did not answer within our limit of 60
  seconds. Every run had one to five such waits, which is why it took longer.
- **Chrome cannot show a bug that only Safari has.** That is the date it missed.

## How it works

- Two small sites with 6 bugs each, in [`sites.mjs`](./sites.mjs). The code is
  hidden among 5,000 modules, as in a real bundle.
- Claude Code gets the address, one server and no other tools. It is not told
  how many bugs there are. The tasks are in [`bench.mjs`](./bench.mjs).
- Another agent compares each report with the list of bugs. It is not told which
  server was used.
- Every run is in [`results.json`](./results.json), with the claims that match
  none of our bugs under `other`. Some of those are real problems too.

Versions: safari-devtools-mcp 1.14.0, chrome-devtools-mcp 1.17.0, Safari 27.2,
macOS 26.7.3, simulators with iOS 26.5, Claude Code 2.1.356.

## Limits

- We chose the bugs and wrote the tasks. Your bugs are different.
- Five runs per row is little. Differences of two or three bugs can be chance.
- The other two servers do not claim to test iPhones. Their agents made the
  window small instead.
- The iPhone was a simulator, and the Mac's screen was locked.
- Six runs went on at the same time, so times are only good for comparing.
- Another model, or another agent than Claude Code, can give other results.

## Run it yourself

You need a Mac with Safari 27, Xcode with an iPhone simulator, and Claude Code.
A full run took us 36 minutes and about $8, plus a little for the scoring.

```bash
cd benchmark
npm install
npm run verify   # shows that every bug really happens
npm start        # runs everything, then writes results.json
```

`SERVERS=ours SITES=phone MODELS=haiku REPS=1 npm start` tries a small part.
