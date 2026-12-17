<p align="center">
  <img src="images/cover.png" alt="Bokgwi, Session Bookmark for Orca: a black cat asleep on a retro computer whose screen shows a terminal prompt, with a red bookmark ribbon coming out of its disk slot. Pin, label, and resume your coding agent sessions." width="960" />
</p>

<p align="center">
  <a href="https://github.com/0xskars/session-bookmark-bokgwi/actions/workflows/ci.yml"><img src="https://github.com/0xskars/session-bookmark-bokgwi/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/license-MIT-6a6fe0" alt="License: MIT" />
</p>

**Session Bookmark** (Bokgwi, 복귀, "return to duty") is an [Orca](https://orca.dev) plugin for getting back to your coding agent sessions. Pin them, file them into project folders, label them across projects, and resume them, even after Orca crashed, a pane closed, or a session started in the wrong folder.

> [!NOTE]
> **Private review.** This repository is private and nothing has been released: there is no tag, no GitHub release and no Orca catalog entry. To try it, load a local checkout into Orca as a development plugin, as described in [Installation](#installation).

## Screenshots

<p align="center">
  <a href="images/screenshots-light.png"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/screenshots-dark.png" />
    <img src="images/screenshots-light.png" alt="Session Bookmark in Orca with sample sessions, in three panels. Folders: two pinned sessions, then the acme-api and acme-web projects with blue, green and orange folders, and the selected session's Resume and Pin. Labels: the red #release label gathers sessions from both projects, with Add pinned sessions, Rename or recolor and Delete label. Cards: one card per session with colored label chips and Focus or Resume." width="960" />
  </picture></a>
  <br />
  <sub>Full size: <a href="images/screenshots-light.png">light</a> · <a href="images/screenshots-dark.png">dark</a></sub>
</p>

## Features

- **Bookmarks first.** The panel opens on the sessions you pinned or filed. **Frequent** and **All** are one tab away, so hundreds of transcripts never land at once.
- **Folders or Cards.** Folders is a tree: Pinned, then each project with its folders and their sessions. Cards shows one card per session with its labels and **Resume**. The choice is remembered. [Cards →](docs/guide.md#cards)
- **Labels across projects.** Put `#release` on sessions from three repos without moving them, then pick the label to see only those. A session can carry several labels; pin, folder and labels never change each other. [Labels →](docs/guide.md#labels)
- **Colors.** Folders and labels take one of seven colors or Default, shown as a dot and named where they are chosen, so color is never the only cue. [Colors →](docs/guide.md#colors)
- **Resume that survives a crash.** **Resume** focuses the session's terminal if it still exists, otherwise reopens it with Orca or the agent's CLI, or hands it off to a new session. [Resume →](docs/guide.md#resume)
- **Selecting never resumes.** Arrows move and Space or a click selects. Only Enter, a double click or the **Resume** button resume a session.
- **Every session, not only Orca's.** It reads OMP and Claude Code session files, and Codex rollouts when that store exists, and merges Orca's live state.
- **Native to Orca.** Drawn with Orca's own components, so it follows Orca's theme, font and density, light and dark.

## Installation

Session Bookmark is not in Orca's plugin directory and `orca plugin install` does not offer it. Load a local checkout instead. You need [Orca](https://orca.dev) 1.4.295 or newer, its `orca` CLI, and read access to this repository.

```sh
git clone https://github.com/0xskars/session-bookmark-bokgwi.git
cd session-bookmark-bokgwi
orca plugin dev load .
```

Orca refuses to run new code until you approve it: `dev load` lists the access Session Bookmark asks for and prints a fingerprint. Read the list ([SECURITY.md](SECURITY.md) explains each item), then approve it:

```sh
orca plugin dev load . --approve <fingerprint>
```

Orca reloads the plugin when its files change. `orca plugin dev unload .` removes it. If another copy of Session Bookmark is already loaded as a development folder, unload that one first so only one copy runs.

## Usage & documentation

Session Bookmark is a panel in Orca's right sidebar, behind the bookmark icon; `orca plugin open local.session-bookmark-bokgwi` shows it. The **Bookmarks** item in the status bar and the **Session Bookmark: Toggle sidebar** command show or hide that sidebar. **Bookmarks** stays empty until you bookmark something: open **All**, select a session and press **Pin**.

- [Guide](docs/guide.md): each part of the panel, with a short walkthrough.
- [SECURITY.md](SECURITY.md): what it reads and why it needs each access.
- [CONTRIBUTING.md](CONTRIBUTING.md): setup, checks (`orca plugin test .` runs the tests without the app), the code map and the release policy. Coding agents follow [AGENTS.md](AGENTS.md).
- [CHANGELOG.md](CHANGELOG.md): what changed.

### How recovery works

1. **A list Orca cannot lose.** The list comes from the agents' own session files plus Orca's live state and Agent Session History. Its index is a cache in the plugin's storage that the next scan rebuilds; pins, folders, labels and colors are kept there too, so they survive a restart, a crash and a closed pane.
2. **The right project.** A session starts in its cwd's git root and moves to another repo when most of the files it edited and read sit there. A project you pick by hand always wins.
3. **A resume ladder.** **Resume** tries, in order: focus the session's terminal; Orca's own resume, in the workspace that holds the project; the agent's CLI in a new Orca terminal (`omp --resume <file>`, `claude --resume <id>` or `codex resume <id>`); a handoff, a new session whose prompt carries the old title, first request, last answer and touched files. The **Resume with** setting limits it to one step.
4. **Plain about what is left.** A row says **folder gone**, **no transcript** or **journal only** when that changes what Resume can do, and a note beside **Resume** says what will happen.

### Settings

| Setting | What it does |
| --- | --- |
| Scan OMP sessions | Read `~/.omp/agent/sessions` and OMP profiles. On by default. |
| Scan Claude Code sessions | Read `~/.claude/projects`. On by default. |
| Scan Codex sessions | Read `~/.codex/sessions` when it exists. On by default. |
| Resume with | `auto` (Orca, then CLI, then handoff), `orca`, `cli` or `handoff`. |
| Keep the scan for (seconds) | Reuse a scan for this long. Refresh always scans now. |

### Limitations

- **Not released.** It runs only from a local checkout loaded with `orca plugin dev load`.
- **This computer only.** It reads the OMP, Claude Code and Codex stores of the machine Orca runs on. SSH and WSL hosts, other machines and OpenCode's SQLite store are not read.
- **Claude Code and Codex need their original folder.** Their CLIs find a session from the cwd it started in. When that folder is gone, Session Bookmark offers a handoff instead of copying or rewriting their files. OMP resumes from its file.
- **No transcript, no resume.** A session whose transcript is gone, or that only Orca's journal remembers, can only continue as a handoff.
- **Partial reads.** A scan reads the first 256 KiB and the last 128 KiB of each transcript, so files touched only in the middle of a very long session do not count toward its project.
- **Labels.** At most 8 per session. Names are lower case with dashes, up to 24 characters, so `Release QA` and `release-qa` are one label.
- **Platforms.** Developed on macOS. CI runs the tests on Linux with the Orca 1.4.295 CLI, the oldest Orca the manifest accepts. Windows is not tested.

### Privacy and access

Session Bookmark never writes to `~/.omp`, `~/.claude`, `~/.codex`, Orca's databases or any transcript. It makes no network requests and opens no Keychain prompts. Its index, bookmarks, labels and colors stay in its own plugin storage on your machine. Session titles and first requests can hold sensitive text; they stay local.

## License

[MIT](LICENSE)
