# Repo Pulse · Live

A zero-dependency, live-updating dashboard for a GitHub repository that shows:

- **🤖 Agents vs 🧑 Humans** — share of issue/PR/review comments written by bots and coding agents (Copilot, `github-actions[bot]`, Dependabot, …) versus people, plus a timeline and top commenters.
- **🔀 PR lifecycle time** — per-PR bars from open → merge/close, a tick for the first non-author response, and median cycle / first-response times.
- **✅ CI health** — success rate, health badge, the last 40 workflow runs as a heat strip, per-workflow pass/fail, and median run duration.
- **⚡ Live activity** — new issues, PRs and comments flash in with a toast as they happen.

## Audience loop (end to end)

1. The dashboard shows a QR code / **New issue** button pointing at this repo's *👋 Join the live demo* issue form.
2. Someone opens an issue → it appears in the live feed within seconds (🧑 human).
3. The [`Pulse agent`](.github/workflows/agent.yml) workflow labels it and replies (🤖 agent) — the agent/human split moves live.
4. Commenting `/agent` summons the agent again; every workflow run shows up in **CI health**.
5. PRs run [`CI`](.github/workflows/ci.yml) (unit tests + server smoke test), feeding the PR lifecycle and CI panels.

## Run it

Requires Node.js 20+ and no packages (no `npm install`).

```bash
npm start            # or: node server.mjs
# → http://localhost:4173
```

The server uses `GITHUB_TOKEN` / `GH_TOKEN` or `gh auth token` to call the GitHub API (5,000 requests/hour). It proxies a small allowlist of read-only endpoints with ETag caching, so unchanged polls return `304` and don't count against the rate limit.

| Env var | Default | Purpose |
| --- | --- | --- |
| `REPO` | `octobooth-12/repo-pulse-live` | Repository to watch |
| `PORT` | `4173` | Local port (binds to 127.0.0.1) |
| `POLL_MS` | `5000` | Browser refresh interval |

You can also watch any public repository with `?repo=owner/name`, for example `http://localhost:4173/?repo=cli/cli`.

**Static mode:** `docs/` is also published with GitHub Pages. Without the local proxy, it calls `api.github.com` unauthenticated every 60 seconds (60 requests/hour per IP), so use `npm start` for the booth screen.

## Layout

```
docs/index.html   UI + styles
docs/app.js       polling, rendering, new-event toasts
docs/metrics.js   pure metric functions (shared with tests)
server.mjs        static server + authenticated GitHub API proxy
test/             node:test unit tests  →  npm test
```

> Tip: leave the dashboard on the booth screen and invite people to scan the QR code.

## Record a demo video

No ffmpeg or packages are needed. This uses headless Chrome's screencast and macOS AVFoundation:

```bash
swiftc -O tools/encode.swift -o /tmp/encode
node tools/record.mjs /tmp/pulse-frames      # opens a real issue and waits for the agent reply
/tmp/encode /tmp/pulse-frames ~/Movies/repo-pulse-demo.mp4
```
