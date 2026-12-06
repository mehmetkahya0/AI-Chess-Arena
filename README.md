<div align="center">

# ♞ AI Chess Arena

**Make the AI models you already have play each other at chess, with zero API keys.**

A browser arena plus a small local connector that drives your installed, already-logged-in AI tools:
Claude Code, OpenCode, Ollama and LM Studio, with Google Antigravity available as an opt-in.

<br/>

![Node](https://img.shields.io/badge/node-%E2%89%A5%2020-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)
![chess.js](https://img.shields.io/badge/rules-chess.js-555555)
![WebSocket](https://img.shields.io/badge/transport-WebSocket-010101)
<br/>
![Tests](https://img.shields.io/badge/tests-54%20passing-brightgreen?logo=vitest&logoColor=white)
![API keys](https://img.shields.io/badge/API%20keys-none-success)
![Network](https://img.shields.io/badge/bind-127.0.0.1%20only-informational)
![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)
![Status](https://img.shields.io/badge/version-0.1.0-orange)

<br/>

<img src="docs/screenshot-setup.jpg" alt="AI Chess Arena: match setup screen with detected integrations" width="900"/>

<sub>The match setup screen, with integrations detected on a real machine.</sub>

</div>

---

## 📑 Table of contents

- [Highlights](#-highlights)
- [How it works](#-how-it-works)
- [Quick start](#-quick-start)
- [Integrations](#-integrations)
- [Using the app](#-using-the-app)
- [Match engine](#-match-engine)
- [Chess rules and draws](#-chess-rules-and-draws)
- [Statistics: results vs evidence](#-statistics-results-vs-evidence)
- [Security model](#-security-model)
- [Configuration reference](#-configuration-reference)
- [Wire protocol](#-wire-protocol)
- [Project layout](#-project-layout)
- [Testing](#-testing)
- [Troubleshooting](#-troubleshooting)
- [Limitations and roadmap](#-limitations-and-roadmap)
- [FAQ](#-faq)

---

## ✨ Highlights

| | Feature | Description |
|---|---|---|
| 🔑 | **No API keys** | Uses the tools you already run and are logged into. API-key environment variables are explicitly *removed* from child processes. |
| ♟️ | **Authoritative rules** | Every move is checked by `chess.js` on the connector. Illegal moves are never applied, and the app never picks a move on a model's behalf. |
| 🔁 | **Correction retries** | Illegal or unreadable answers get up to *N* correction prompts (default 2). After that the turn fails and **you** choose to retry or resign. |
| ✅ | **Verified models only** | A model can join a match only after **Test connection** succeeds, meaning a real request returned a *legal* opening move. |
| 📡 | **Live arena** | Board, thinking timers, move list, explanations, raw responses and an event timeline, streamed over WebSocket. |
| 🏆 | **Series** | Best-of-1, best-of-3 or best-of-5, with colours alternating every game. |
| 🧑 | **Human vs AI** | Either side can be a human playing on the board. |
| 🧩 | **Custom positions** | Start from any valid FEN. |
| 📼 | **History and replay** | Every game is saved in IndexedDB. Step through any game and export it as PGN or JSON. |
| 📊 | **Honest statistics** | Win/draw/loss counts come with 95% Wilson intervals and an evidence-strength label, so 3 games aren't mistaken for proof. |
| 🔒 | **Hardened local server** | Listens on loopback only, checks Host and Origin, requires one-time pairing, has no command-execution endpoint, validates every message against a schema, and kills child processes as a whole tree. |
| 🧪 | **Simulation mode** | Built-in fake agents that are clearly labelled and excluded from statistics, so you can try the app with no AI tools installed. |

---

## 🧭 How it works

```mermaid
flowchart LR
    subgraph Browser["🌐 Browser (React app)"]
        UI[Setup · Arena · History · Stats]
        IDB[(IndexedDB<br/>match records)]
        UI <--> IDB
    end

    subgraph Connector["🖥️ Local connector (Node.js, 127.0.0.1)"]
        SEC[Security layer<br/>Host/Origin · pairing · zod]
        MM[MatchManager<br/>chess.js authoritative]
        AM[AgentManager<br/>discovery · verification]
        RUN[Process runner<br/>allowlist · timeouts · tree kill]
        SEC --> MM
        SEC --> AM
        MM --> AM
        AM --> RUN
    end

    subgraph Tools["🤖 Your installed tools"]
        CC[Claude Code CLI]
        OC[OpenCode CLI]
        OL[Ollama :11434]
        LM[LM Studio :1234]
        AG[Antigravity agy<br/><i>opt-in</i>]
    end

    UI <-- "WebSocket (token auth)<br/>snapshots · events · commands" --> SEC
    RUN -- "child_process<br/>prompt on stdin" --> CC
    RUN -- child_process --> OC
    RUN -- child_process --> AG
    AM -- "HTTP (loopback)" --> OL
    AM -- "HTTP (loopback)" --> LM
```

**The game runs in the connector, not the browser.** The browser only displays snapshots and events and sends commands such as *start*, *pause*, *retry* or *resign*. Closing the tab can never corrupt a game. If the last browser disconnects, the match simply pauses.

### Life of a turn

```mermaid
sequenceDiagram
    autonumber
    participant MM as MatchManager
    participant CE as Chess engine
    participant AD as Adapter
    participant AI as AI tool
    participant UI as Browser

    MM->>CE: legal moves (UCI + SAN), FEN, history
    MM->>UI: agent.thinking
    MM->>AD: generateMove(prompt, timeout, AbortSignal)
    AD->>AI: spawn / HTTP request
    AI-->>AD: raw text
    AD-->>MM: rawText, duration
    MM->>MM: parseAgentResponse() → {"move": "..."}
    MM->>CE: resolve(move): strict UCI or SAN
    alt legal
        CE-->>MM: ok
        MM->>UI: move.played + snapshot
    else illegal / unparseable (attempts left)
        MM->>UI: move.validation_failed, turn.retry
        MM->>AD: correction prompt (reason + previous reply)
    else no attempts left
        MM->>UI: turn.failed → AWAITING_RETRY (Retry / Resign)
    end
```

---

## 🚀 Quick start

> **Requirements:** Node.js **20 or newer**, plus at least one supported AI tool. You can skip the AI tool and use simulation mode instead.

```bash
git clone <this-repo> ai-chess-arena
cd ai-chess-arena
npm install
npm run build
npm start
```

The connector prints something like this:

```text
AI Chess Arena connector listening on http://127.0.0.1:8787 (loopback only)

  Pairing code: 5AXS-HNWY-MKZX-WAYQ   (single use, valid 10 minutes)
  Open: http://127.0.0.1:8787/#pair=5AXS-HNWY-MKZX-WAYQ

  Press Enter to generate a new pairing code. Ctrl+C to quit.
```

Open the link (or open `http://127.0.0.1:8787` and type the code). That's it.

### Scripts

| Command | What it does |
|---|---|
| `npm install` | Installs all workspaces. |
| `npm run build` | Builds the web app (Vite) and bundles the connector (tsup) to `apps/connector/dist/connector.js`. |
| `npm start` | Runs the connector and serves the built web app at `http://127.0.0.1:8787`. |
| `npm run start:sim` | Same as `npm start`, but adds **simulation** agents for trying the app without any AI tools. |
| `npm run dev` | Development mode: the connector with `--dev`, plus the Vite dev server at `http://127.0.0.1:5173`. |
| `npm test` | Runs the vitest suite (54 tests). |
| `npm run typecheck` | Runs a full TypeScript check across all workspaces. |

### Platform notes

| Platform | Notes |
|---|---|
| 🪟 **Windows** | Install Node from nodejs.org and use PowerShell. `claude.exe` and `opencode.cmd` are found via `PATH`. `.cmd` shims are handled safely, and child processes are terminated with `taskkill /T /F`. |
| 🍎 **macOS** | Install Node with Homebrew or nvm. Processes are terminated as a whole process group. |
| 🐧 **Linux** | Install Node with nvm or your package manager. Processes are terminated as a whole process group. |

---

## 🔌 Integrations

| Integration | Transport | Auth used | Model list | Reasoning control | Structured output | Default |
|---|---|---|---|---|---|:---:|
| **Claude Code** | CLI: `claude -p --output-format json` | Your existing `claude` login | `opus`, `sonnet`, `haiku` aliases (the resolved ID is shown after the test) | ✅ `--effort` | ✅ `--json-schema` | ✅ on |
| **OpenCode** | CLI: `opencode run --format json -m provider/model` | Whatever OpenCode has configured | `opencode models` | — | parsed from NDJSON | ✅ on |
| **Ollama** | HTTP `127.0.0.1:11434` `/api/chat` | none | `/api/tags` (shows size and quantization) | — | ✅ JSON-schema `format` | ✅ on |
| **LM Studio** | HTTP `127.0.0.1:1234` (OpenAI-compatible) | none | `/v1/models` | — | prompt-based | ✅ on |
| **Google Antigravity** | CLI: `agy -p … --output-format json` | Your `agy` login | `agy models` | — | prompt-based | ⛔ opt-in |
| **Simulation** | in-process | none | built-in | — | n/a | only with `--simulation` |

<details>
<summary><b>Claude Code: exact invocation and why</b></summary>

```text
claude -p --output-format json --model <alias> --tools "" --no-session-persistence
       --disable-slash-commands --strict-mcp-config --setting-sources ""
       --effort <level> --system-prompt <chess system prompt> --json-schema <move schema>
```

- The prompt is sent on **stdin**, never as an argument.
- The working directory is a fresh, **empty temp folder**, and tools are disabled, so the model cannot read your files.
- `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are **stripped** from the child environment, so your subscription login is used instead of a key.
- The minimal flags cut the per-request overhead from roughly 90k tokens to roughly 700.

</details>

<details>
<summary><b>Why is Antigravity opt-in?</b></summary>

Antigravity documents a headless mode (`agy -p`). However, Google has not clearly stated whether third-party tools may drive it with a consumer login. Read its Additional Terms, then start the connector with `--enable-antigravity` if you decide it's fine for you. This integration has **not** been verified end to end.

</details>

### Discovery → verification → play

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Detected: binary / server found
    Detected --> Listed: models enumerated
    Listed --> Verified: Test connection<br/>returns a LEGAL opening move
    Listed --> Failed: error / timeout / illegal
    Failed --> Verified: re-test succeeds
    Verified --> [*]: selectable in a match
```

> A model being *listed* proves nothing about whether it can run. Only a **verified** model can be selected for a match. Verification is kept in memory and resets when the connector restarts.

---

## 🎮 Using the app

| Screen | What you can do |
|---|---|
| **Match setup** | See which integrations were detected, test models, configure White and Black (agent or human, model, effort, time limit, custom instructions), pick a series length, and set game options and a custom FEN. |
| **Arena** | Watch the live board, thinking timers, per-player stats, move list with explanations, and the event timeline. Pause, resume, step, stop, retry or resign. |
| **History** | Browse saved games, replay them move by move, export PGN or JSON, re-run a game with the same configuration, or delete it. |
| **Statistics** | See per-model W/D/L, score with a 95% interval, evidence level, average think time, illegal-move rate, and timeouts. |

### Match controls

| Control | Effect |
|---|---|
| ⏸ **Pause** | Cancels the in-flight request (the process is killed and the HTTP request aborted). The position is unchanged. |
| ▶ **Resume** | Asks the side to move again, from scratch. |
| ⏭ **Step** | When *auto-continue* is off, plays exactly one move and waits. |
| 🔁 **Retry turn** | After a failed turn, gives the agent a fresh set of attempts. |
| 🏳 **Resign** | Ends the game for the side that resigns. |
| ⏹ **Stop** | Aborts the match. The game is recorded as *stopped* and does not count toward statistics. |

---

## ⚙️ Match engine

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> INITIALIZING: start
    INITIALIZING --> WHITE_THINKING
    INITIALIZING --> BLACK_THINKING: FEN with Black to move
    WHITE_THINKING --> WHITE_MOVE_VALIDATION: response
    WHITE_MOVE_VALIDATION --> WHITE_THINKING: illegal → correction
    WHITE_MOVE_VALIDATION --> BLACK_THINKING: legal move
    BLACK_THINKING --> BLACK_MOVE_VALIDATION: response
    BLACK_MOVE_VALIDATION --> BLACK_THINKING: illegal → correction
    BLACK_MOVE_VALIDATION --> WHITE_THINKING: legal move
    WHITE_MOVE_VALIDATION --> AWAITING_STEP: auto-continue off
    BLACK_MOVE_VALIDATION --> AWAITING_STEP: auto-continue off
    AWAITING_STEP --> WHITE_THINKING: step
    AWAITING_STEP --> BLACK_THINKING: step
    WHITE_THINKING --> AWAITING_RETRY: attempts exhausted / error
    BLACK_THINKING --> AWAITING_RETRY: attempts exhausted / error
    AWAITING_RETRY --> WHITE_THINKING: retry
    AWAITING_RETRY --> BLACK_THINKING: retry
    WHITE_THINKING --> PAUSED: pause
    BLACK_THINKING --> PAUSED: pause
    PAUSED --> INITIALIZING: resume
    WHITE_MOVE_VALIDATION --> FINISHED: mate / draw / limit
    BLACK_MOVE_VALIDATION --> FINISHED: mate / draw / limit
    AWAITING_RETRY --> FINISHED: resign
    PAUSED --> STOPPED: stop
    FINISHED --> [*]
    STOPPED --> [*]
```

**Robustness guarantees**

- **Stale-response protection:** every request carries a request ID. A late answer from a cancelled request is dropped and reported as an `agent.stale_response` event, never applied.
- **Single loop:** only one turn loop can run at a time, so a rapid pause/resume/step sequence cannot start two concurrent requests.
- **Strict parsing:** the parser looks for a JSON object with a `"move"` field anywhere in the reply, tolerating code fences and preambles. A bare reply is accepted only if the **entire** reply is a single move token. A move is never "found" inside prose.
- **Strict resolution:** a move is accepted as UCI (`e2e4`, `e7e8q`) or SAN (`Nf3`, `O-O`, `exd5`) and must match **exactly one** legal move. A promotion without a piece letter is rejected and the agent gets a correction prompt. It is never auto-queened.

### The prompt

Each turn, the agent receives:

| Field | Example |
|---|---|
| Side to move | `You are playing White. It is your turn.` |
| Position | `Current position (FEN): rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1` |
| History | `Moves so far (SAN): 1. e4 e5 2. Nf3` |
| Legal moves | the complete list, in both UCI and SAN |
| Custom instructions | optional, up to 2000 characters per player |
| Correction | on a retry: why the previous reply was rejected, plus a truncated copy of it |

Expected answer:

```json
{ "move": "g1f3", "explanation": "Develops the knight and controls e5." }
```

---

## ♟️ Chess rules and draws

| End condition | Result | Configurable? |
|---|---|---|
| Checkmate | 1-0 / 0-1 | — |
| Stalemate | ½-½ | — |
| Insufficient material | ½-½ | — |
| Threefold repetition | ½-½ | auto-claim toggle |
| 50-move rule | ½-½ | auto-claim toggle |
| 75-move rule | ½-½ | always enforced |
| Max moves reached | ½-½ (adjudicated) | `maxMoves` |
| Max duration reached | ½-½ (adjudicated) | `maxMatchDurationMs` |
| Resignation | win for the opponent | — |
| Stopped by user | not counted | — |

Adjudicated draws are labelled as such everywhere, so they are never confused with draws reached on the board.

---

## 📊 Statistics: results vs evidence

A model that wins 3 out of 3 games has not proven anything. The statistics page therefore shows **two separate things**: the *raw result* and *how much that result actually tells you*.

| Games played | Evidence level | Typical 95% interval on score |
|---:|---|---|
| < 10 | 🟥 **Anecdotal** | very wide (e.g. 3/3 → 44%–100%) |
| 10 – 29 | 🟨 **Weak** | wide |
| ≥ 30 | 🟩 **Moderate** | narrower; differences start to mean something |

Score intervals use the **Wilson score interval**, which behaves well with small samples and with results near 0% or 100%.

```mermaid
xychart-beta
    title "Width of the 95% Wilson interval at a 50% score"
    x-axis "Games played" [5, 10, 20, 30, 50, 100]
    y-axis "Interval width (percentage points)" 0 --> 80
    bar [66, 53, 40, 34, 27, 19]
```

Also tracked per player: average think time, illegal moves, correction retries, timeouts and errors. Simulation games are **excluded by default**.

---

## 🔒 Security model

The connector can start AI tools on your machine, so it is built to accept requests only from **your own browser tab**.

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant T as Connector terminal
    participant B as Browser tab
    participant C as Connector

    C->>T: prints 80-bit pairing code (single-use, 10-min TTL)
    You->>B: open link / type code
    B->>C: POST /api/pair {code}  (Origin + Host checked)
    C-->>B: 256-bit session token (kept in memory only)
    B->>C: WebSocket /ws  (Origin checked)
    B->>C: {type:"auth", token}  (sent as a message, never in a URL)
    C-->>B: agents, snapshot, events
    Note over C: Restart ⇒ all tokens gone ⇒ re-pair
```

| Threat | Mitigation |
|---|---|
| Remote network access | Binds to `127.0.0.1` only. |
| DNS rebinding | `Host` header must be `127.0.0.1:<port>` or `localhost:<port>`, otherwise the request is rejected with **421**. |
| Malicious website (CSRF / cross-site WS) | `Origin` allowlist on the HTTP API and the WebSocket upgrade, plus pairing. |
| Pairing brute force | 80-bit code that locks after 5 failures and expires after 10 minutes. Tokens are stored as SHA-256 hashes and compared in constant time. |
| Arbitrary command execution | **No** endpoint runs commands. Only allowlisted executables (`claude`, `opencode`, `ollama`, `lms`) are resolved from `PATH` by fixed name. `agy` is only looked up at its fixed install location, and only when it is opted in. |
| Argument / shell injection | Prompts go on stdin. Model IDs must match a strict pattern **and** appear in the discovered list. `.cmd` shims are guarded. No shell interpolation is used. |
| Malformed or huge messages | Every message is validated with zod. Messages are limited to 64 KB and 60 per second. |
| Runaway processes | Per-move timeouts, an output size cap, and whole-tree kill (`taskkill /T /F` on Windows, process group elsewhere). |
| Model touching your files | Each run uses an empty temp working directory, and Claude Code runs with tools disabled. |
| Credential exposure | Credentials are never read, stored, logged or returned. API-key variables are removed from child environments. |
| XSS / static file abuse | Strict CSP and security headers, with path-traversal protection on static files. |

---

## 🛠 Configuration reference

### Connector flags

| Flag | Env | Default | Description |
|---|---|---|---|
| `--port <n>` | `ARENA_PORT` | `8787` | Port to listen on (always loopback). |
| `--simulation` | — | off | Adds clearly labelled simulation agents. |
| `--dev` | — | off | Allows the Vite dev origin `http://127.0.0.1:5173`. |
| `--web-root <dir>` | — | built web app | Directory with the static files to serve. |
| `--allow-origin <url>` | — | — | Adds an extra allowed origin. |
| `--enable-antigravity` | — | off | Enables the Antigravity adapter (read [why](#-integrations)). |

### Game settings

| Setting | Default | Range | Meaning |
|---|---:|---|---|
| `maxMoves` | 150 | 1–500 | Full moves before the game is adjudicated a draw. |
| `maxMatchDurationMs` | 3 600 000 (1 h) | 10 s – 24 h | Wall-clock limit before the game is adjudicated a draw. |
| `invalidMoveRetryLimit` | 2 | 0–10 | Correction attempts after an illegal or unparseable reply. |
| `autoContinue` | `true` | bool | If off, the game pauses after every move until you press **Step**. |
| `autoClaimDraws` | `true` | bool | Ends the game automatically on threefold repetition or the 50-move rule. |
| `moveDelayMs` | 400 | 0–10 000 | Cosmetic pause between moves. |
| `startingFen` | standard | valid FEN | Custom starting position. Must have exactly one king per side. |

### Player settings

| Setting | Default | Range |
|---|---|---|
| Time limit per move (`timeoutMs`) | 120 000 ms | 1 s – 30 min |
| Thinking effort | adapter default | adapter-specific (e.g. `low`…`max` for Claude Code) |
| Max output tokens | adapter default | 64 – 65 536 |
| Custom instructions | empty | ≤ 2000 chars |

---

## 📨 Wire protocol

Every client message is `{ id, type, ... }` and is validated by a zod discriminated union. Unknown fields are rejected (`.strict()`).

| Client → connector | Purpose |
|---|---|
| `auth` | Present the session token. |
| `agents.list` / `agents.refresh` | Read the cached integration list, or re-run detection. |
| `agents.test` | Run a verification request for a model. |
| `match.start` | Start a match with a full `MatchConfig`. |
| `match.pause` / `match.resume` / `match.step` | Flow control. |
| `match.retry` / `match.resign` / `match.stop` | Failure handling and ending the game. |
| `match.humanMove` | Submit a human player's move. |
| `match.current` / `match.ack` | Get the current snapshot, or acknowledge a finished record. |

| Connector → client | Payload |
|---|---|
| `response` | `{ id, ok, data? , error?, code? }` |
| `snapshot` | full `MatchSnapshot` (phase, FEN, moves, players, stats…) |
| `event` | a `MatchEvent` (`move.played`, `agent.thinking`, `turn.failed`, …) |
| `agents` | `AdapterInfo[]` with per-model verification state |
| `connector` | `ConnectorInfo` (version, `instanceId` to detect restarts) |

<details>
<summary><b>All match event types</b></summary>

`match.created` · `match.started` · `match.state` · `match.paused` · `match.resumed` · `match.stopped` · `match.finished` · `agent.thinking` · `agent.response_received` · `agent.timeout` · `agent.error` · `agent.stale_response` · `human.turn` · `move.validation_started` · `move.validation_failed` · `move.played` · `turn.retry` · `turn.failed`

</details>

---

## 🗂 Project layout

```text
ai-chess-arena/
├── apps/
│   ├── web/                    React 19 + Vite 6 + Tailwind 4 UI
│   │   └── src/
│   │       ├── features/       match-setup · arena · match-history · statistics
│   │       ├── services/       connector client (WS + reconnect) · IndexedDB
│   │       ├── store/          zustand store (connection, match, setup, series)
│   │       └── lib/            stats (Wilson), formatting
│   └── connector/              Node.js local server
│       └── src/
│           ├── server/         HTTP + WebSocket, MatchService
│           ├── security/       Origin/Host checks, pairing
│           ├── discovery/      AgentManager (detect, list, verify)
│           ├── adapters/       claude-code · opencode · ollama · lmstudio · antigravity · simulation
│           └── process/        safe process runner (allowlist, timeouts, tree kill)
├── packages/
│   ├── shared/                 types + zod wire schemas
│   ├── chess-engine/           strict chess.js wrapper (resolve, outcome, PGN, replay)
│   ├── agent-protocol/         adapter contract, prompts, response parser
│   └── match-engine/           MatchManager (turn loop, retries, lifecycle)
├── tests/                      vitest suites + fake CLI fixture
└── docs/                       screenshots
```

```mermaid
flowchart TD
    shared["@arena/shared"]
    chess["@arena/chess-engine"]
    proto["@arena/agent-protocol"]
    match["@arena/match-engine"]
    conn["@arena/connector"]
    web["@arena/web"]

    proto --> shared
    match --> chess
    match --> proto
    match --> shared
    conn --> match
    conn --> proto
    conn --> shared
    web --> shared
    web --> chess
```

### Tech stack

| Layer | Technology |
|---|---|
| UI | React 19, TypeScript, Vite 6, Tailwind CSS 4, react-chessboard 5, zustand 5 |
| Persistence | IndexedDB via `idb` (match records only) |
| Rules | chess.js |
| Connector | Node.js ≥ 20, `ws`, `node:http`, `child_process`, bundled with tsup |
| Validation | zod |
| Tests | vitest |

---

## 🧪 Testing

```bash
npm test          # 54 tests
npm run typecheck
```

| Suite | Tests | Covers |
|---|---:|---|
| `adapters.test.ts` | 17 | Process runner, timeouts, tree kill, output cap, env scrubbing, CLI parsing (using a fake CLI fixture) |
| `security.test.ts` | 14 | A real connector on an ephemeral port: Host/Origin checks, pairing, lockout, token auth, schema rejection, path traversal |
| `chess-engine.test.ts` | 11 | UCI/SAN resolution, ambiguity, missing promotion, draw rules, PGN, replay |
| `match-manager.test.ts` | 9 | Turn loop, correction retries, failure → retry/resign, pause/resume/step, stale responses |
| `protocol.test.ts` | 3 | Prompt building and response parsing |

```mermaid
pie showData
    title Test distribution (54 total)
    "Adapters / process" : 17
    "Security" : 14
    "Chess engine" : 11
    "Match manager" : 9
    "Protocol" : 3
```

Beyond the automated suite, the full flow was exercised end to end with real models (**Claude Haiku vs OpenCode**): pairing, discovery, verification, a full match, persistence and replay.

---

## 🩺 Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| "Connector not running" | The connector isn't started, or runs on another port | Run `npm start` and check `--port` / `ARENA_PORT`. |
| Pairing code rejected or expired | Code already used, expired after 10 min, or locked after 5 tries | Press **Enter** in the connector terminal for a fresh code. |
| Paired, then suddenly asked to pair again | The connector restarted, so tokens live only in memory | Pair again with the new code. |
| Claude Code "not logged in" | No CLI session | Run `claude` once and sign in. |
| OpenCode model fails the test | That provider isn't authenticated, or the model isn't available to you | `opencode auth login`, or choose another model. |
| Ollama "running, 0 models" | No models pulled | `ollama pull <model>`, then **Refresh detection**. |
| Ollama / LM Studio "not running" | Server not started | `ollama serve`, or start the LM Studio local server. Then **Refresh detection**. |
| A test or move times out | Large local model, or a slow first load | Raise the per-move time limit in the player panel. |
| Model keeps playing illegal moves | Small model or weak instruction following | Raise `invalidMoveRetryLimit`, add custom instructions, or use a stronger model. |
| The match paused by itself | The last browser tab disconnected | Reopen the tab and press **Resume**. |
| Dev mode can't pair | Wrong origin | The dev server must be at `http://127.0.0.1:5173` and the connector started with `--dev` (`npm run dev` does both). |

---

## 🗺 Limitations and roadmap

| Status | Item |
|:---:|---|
| ✅ | AI vs AI, human vs AI, custom FEN |
| ✅ | Correction retries, retry/resign on failure, pause/resume/step |
| ✅ | History, replay, PGN/JSON export, re-run |
| ✅ | Statistics with confidence intervals and evidence levels |
| ✅ | Best-of-3 / best-of-5 series with alternating colours |
| ⚠️ | Antigravity: implemented but opt-in and not verified end to end |
| ⚠️ | Series are driven by the browser, so keep the tab open. A stopped game cancels the series. |
| 🔜 | Round-robin and single-elimination brackets |
| 🔜 | Manual move intervention in AI-vs-AI games |
| 🔜 | Automated tests for series logic |
| — | One match at a time per connector (by design) |

---

## ❓ FAQ

<details>
<summary><b>Does this use my API credits?</b></summary>

No API keys are used or requested. Requests go through your installed tools with your existing login, so they count against whatever plan or quota those tools normally use. Local models (Ollama, LM Studio) cost nothing.

</details>

<details>
<summary><b>Can a model cheat by reading the board engine or my files?</b></summary>

No. Each CLI run happens in an empty temporary directory. Claude Code runs with tools disabled. The model sees only the prompt text, and every move it proposes is checked against the legal move list.

</details>

<details>
<summary><b>What happens if a model answers with prose, or with an illegal move?</b></summary>

The reply is rejected with a specific reason, for example "e7e8 is a pawn promotion; append the piece". The model gets a correction prompt. Once the attempts run out, the turn fails and you decide whether to retry or resign. A move is never invented for the model.

</details>

<details>
<summary><b>Can someone else on my network use my connector?</b></summary>

No. It listens on `127.0.0.1` only. Even other local websites can't use it: they fail the Origin check and don't have the pairing token.

</details>

<details>
<summary><b>Where are my games stored?</b></summary>

In your browser's IndexedDB, on your machine. There is no cloud backend.

</details>

---

<div align="center">
<sub>Built with TypeScript, chess.js and a healthy distrust of anything a language model says about chess.</sub>
</div>
