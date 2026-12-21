# Session Bookmark Bokgwi guide

Bokgwi combines local agent sessions with Orca's history and live terminals. You can find a session after its tab closes, even if Orca no longer lists it.

[Getting started](#getting-started) · [Recovery](#resume) · [Settings](#settings) · [Limits](#limits) · [Privacy](#privacy) · [Troubleshooting](#troubleshooting)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../images/panel-dark.webp" />
    <img src="../images/panel-light.webp" alt="The panel with sample sessions: Bookmarks, Frequent and All tabs, the label menu and the Folders or Cards switch, a Pinned group, projects with colored folders, and the selected session's title, Resume and Pin below" width="420" />
  </picture>
</p>

## Getting started

Install [Session Bookmark Bokgwi](https://orca.dev/plugins/0xskars/session-bookmark-bokgwi) in Orca 1.4.295 or newer. If you use the [CLI install command](../README.md#install), review the [requested access](../SECURITY.md) and rerun the command with `--approve` and the fingerprint Orca printed.

Open **Session Bookmark** from the bookmark icon in Orca's right sidebar or run `orca plugin open 0xskars.session-bookmark-bokgwi`. The **Bookmarks** status bar item and **Session Bookmark: Toggle sidebar** show or hide that sidebar. **Bookmarks** starts empty.

1. Open **All**. It lists the sessions from the chosen time range, grouped by project. Search finds one by title, first prompt, project, label or a file it touched.
2. Select a session with a click or Space. Its title, project, **Resume** and **Pin** appear under the list, or beside it in a wide sidebar.
3. Press **Pin** to keep it at the top of **Bookmarks**, or pick **New folder…** under **Folder** to file it inside its project.
4. Open **Labels** under the session, type `release` into **New label** and press **Add**. Do the same on a session from another project.
5. In **Bookmarks**, choose `#release` in the menu above the list. Only sessions with that label show, with a count; **All bookmarks** goes back.
6. Switch **Folders / Cards** to see the same bookmarks as one card per session.
7. To get back into a session, press **Resume**, or press Enter or double-click its row in Folders. Session Bookmark focuses its terminal when it is still open, and otherwise works down the [resume ladder](#resume).

## Where the list comes from

| Agent | Read | Identified by |
| --- | --- | --- |
| OMP | `~/.omp/agent/sessions/*/*.jsonl`, OMP profiles, `PI_CODING_AGENT_DIR` | `session.id`; resume with `omp --resume <file>` |
| Claude Code | `~/.claude/projects/*/*.jsonl`, `CLAUDE_CONFIG_DIR` | filename / `sessionId`; resume with `claude --resume <id>` from the original cwd |
| Codex | `~/.codex/sessions` and `archived_sessions`, `rollout-*.jsonl` | `session_meta.payload.id`; resume with `codex resume <id>` |
| Orca history | `agent.listSessions` | adds live/running state and sessions Orca only kept in its journal |

The scan reads at most the first 256 KiB and last 128 KiB of a transcript. It can miss files touched only in the middle of a long session. The index is a cache that a scan can rebuild from the agents' files. Pins, folders, labels and colors survive restarts in separate plugin storage entries; a scan cannot reconstruct them if you clear that storage.

## Projects

A row starts at its cwd's git root. If the transcript shows a strong file majority in another git root, the row moves there:

- `edit` and `write` count 5; `read`, `grep` and `glob` count 1.
- A different project needs at least 2 weighted hits and 60% of the total weight.
- Paths under the agents' own stores, `node_modules`, `.git` and Orca's data are ignored.
- A manual **Move** always wins and is stored per session key.

A session's **Details** list the files it touched and hold the **Project** menu, where **Detected project** clears a manual choice.

## The panel

Orca draws the panel with its own components, so it follows Orca's theme, font and density, light and dark included.

```text
[ Search title, project, file or label ]  ⟳
 Bookmarks | Frequent | All
 [ All bookmarks       ▾ ]  (•) Folders ( ) Cards
 ⌄ Pinned                                2
     Ship dark mode                running
     Prototype the export CLI  no transcript
 ⌄ acme-api                              3
   ⌄ 🔵 Billing                          2
       Fix flaky checkout test
       Retry webhooks with backoff
     Migrate to Postgres 17
 ─────────────────────────────────────
 Fix flaky checkout test
 acme-api / 🔵 Billing · Claude · 3h ago
 [▶ Resume] [☆ Pin]
 Folder  [🔵 Billing ▾]
 › Labels
 › Details
```

- **Pinned** comes first. Then one group per project, with its folders, then its sessions without a folder. **No project** holds sessions outside any project.
- A row is its title. A short word follows only when it matters: a state (**running**, **open**, **stopped**, **folder gone**, **no transcript**, **journal only**), or the age and agent when two titles start the same. The icon shows the state.
- Keys are Orca's tree keys: ↑ and ↓ move, → and ← open and close a group, Home and End jump. Space or a click selects; Enter or a double click resumes a session. Selecting a row that is already selected does nothing, so moving around never resumes anything. Tab after the list reaches **Resume**, then **Pin**.
- The selected session shows under the list in a narrow sidebar, and beside it in a wide one: its title, where it belongs, one line about anything that changes how it resumes, then **Resume** and **Pin**, its folder, its **Labels**, and **Details** for the rest. The list never goes away, so there is no page to go back from.
- The tab, the selection, the closed groups, the chosen label and Folders or Cards are remembered between opens. A selection or label that is gone is dropped.
- A live status change switches **Resume** to **Focus** and marks the row **running**. Rows move on a refresh or after your own action, never while you look at them.
- The answer to an action (pinned, moved, resumed, an error) appears as one line where you acted, and stays until your next action. Only an error, a lost transcript and delete confirmations use red.

## Cards

**Folders / Cards** above Bookmarks switches how bookmarks are drawn. **Cards** shows one card per session: the title on up to two lines, project, agent and age, its labels, a line about its state when it matters, the pin, **Resume** (or **Focus**) and **Details**. Pinned cards come first, then the rest, newest first. A sidebar fits one card per line; a wide one fits more, and never leaves an empty column. A session with several labels is still one card.

Only **Resume** on a card resumes. **Details** opens the session's folder, labels and details inside its card, and **Hide details** closes them. Search, the label filter and the selection carry over when you switch.

## Bookmarks, Frequent and All

**Bookmarks** opens first: sessions you pinned, then Project → Folder → Session for sessions you filed. A row appears once; a pinned row stays in **Pinned** even when it also has a folder. Bookmarks ignore the time range. With a label chosen, Bookmarks shows every session that carries it, bookmarked or not.

**Frequent** lists sessions you resumed or focused from the panel, highest frecency first and at most 20. It skips anything already bookmarked.

**All** shows every session in the time range, grouped the same way: pinned sessions, then each project with its folders and its sessions without one. **No project** holds sessions outside any project.

## Folders

Projects can have folders, and folders hold sessions:

```text
acme-api
  🔵 Billing        2
  Security          1
  Migrate to Postgres 17
acme-web
  🟠 Billing        1
```

- Under a selected session, the **Folder** menu moves it to **Unfiled**, an existing folder, or **New folder…**. A new folder's name starts with a suggestion from the first file the session touched (`src/security-ui.tsx` suggests `security-ui`), and it can take a color.
- Select a folder to manage it: its project, how many sessions it holds and its color. **Rename or recolor** changes the name for every session inside (a name already in use merges the two) and the color; **Cancel** leaves both. **Delete folder** asks first (**Keep it** cancels), then moves its sessions to **Unfiled**.
- Folders are virtual. Nothing is created in the project; they live in plugin storage. A folder belongs to one project, so `Billing` in two projects is two folders with their own colors. Moving a session to another project clears its folder. A folder with no sessions left shows as **empty** until folders next change, then it is dropped.

## Labels

A label gathers sessions from any project, without moving them out of their folders. Labels are the tags sessions already carried, so older tags appear as labels with their sessions.

- The menu above Bookmarks lists **All bookmarks**, each label with how many sessions carry it, and **New label…**. A new label can have no sessions yet.
- Choosing a label shows only its sessions, with its count and color, search inside it, and **All bookmarks** to go back. **Add pinned sessions** lists your pinned sessions from every project; tick several to label them at once.
- A selected session's **Labels** ticks or unticks any label, and **New label** makes one and adds it on the spot. A session carries at most 8 labels.
- Names are lower case with dashes, up to 24 characters: `Release QA` and `release-qa` are one label.
- Pin, folder and labels are independent: unpinning keeps a session's labels, and labeling never moves or pins a session.
- **Rename or recolor** under the chosen label renames it on every session that carries it; a name already in use merges the two. **Delete label** asks first, then takes it off its sessions; sessions, pins, folders and other labels stay.

## Colors

Folders and labels take one of seven colors (red, orange, yellow, green, blue, purple, brown) or **Default**. The color shows as a small dot before the name in the tree, the menus, the chips and the cards; where a folder or label is selected its color is also named, so color is never the only cue. **Rename or recolor** previews the choice in the color menu, **Cancel** leaves it, and **Default** removes it. Folders and labels from earlier versions start on **Default**, and a color survives a rename.

## Pins and frecency

- **Pin** keeps a session in **Pinned** above everything else. Unpinning keeps the session selected, so **Pin** undoes it, and keeps its labels and folder.
- Every successful focus, resume, CLI start or handoff counts as an open. Frecency decays with a two-week half-life.

## Search

Search looks at the title, first prompt, project, folder, branch, cwd, labels and touched paths. It stays inside the current tab: Bookmarks searches bookmarks, Frequent the frequent list, and All every session regardless of the time range. Enter in the search box opens nothing; select a result to see it. When Bookmarks or Frequent has no match, **Search all sessions** switches to All and keeps the search. While All is searching, the time range menu steps aside and the count says **all time**.

## Time range

**Frequent** and **All** have a time range menu: last 24 hours, 3 days, 5 days, or all time. The choice is remembered; activity is measured from the last write to the transcript. Pinned sessions are never hidden by it. An empty range offers **Show all time**.

## Resume

By default, **Resume** tries these steps in order. After a crash or a closed tab, use **All** to find the session if you hadn't bookmarked it.

1. **Focus** the terminal if Orca lists one for the session.
2. **Orca Resume** (`agent.resume`) in the session's Orca workspace, or one containing the project.
3. **CLI** in a new Orca terminal:
   - OMP: `omp --resume '<file>' --cwd '<project or original cwd>'`
   - Claude: `cd '<original cwd>' && claude --resume '<id>'`
   - Codex: `cd '<original cwd>' && codex resume '<id>'`
4. **Handoff**: start a new session with the same agent. The prompt includes the title, project, original working directory and, when available, the branch, excerpts from the first request and last answer, and touched files. This is not a copy of the conversation.

**Details → Handoff** asks for a handoff without trying Orca Resume or the CLI. A reachable terminal takes priority in every mode. Otherwise, open the project in Orca first: even a handoff needs a workspace.

## Settings

| Plugin setting | Default | What it controls |
| --- | --- | --- |
| Scan OMP sessions | On | Read OMP's sessions, including profiles. |
| Scan Claude Code sessions | On | Read Claude Code's project directories. |
| Scan Codex sessions | On | Read current and archived Codex rollouts. |
| Resume with | `auto` | After Focus, try Orca, CLI, then handoff. Choose `orca`, `cli` or `handoff` to try just that method after Focus. |
| Keep the scan for (seconds) | 30 | Reuse a scan for 5–600 seconds. Refresh or **Session Bookmark: Scan sessions now** scans immediately. |

Turning off a scan also filters that agent out of Bokgwi's history and live results on the next scan. It does not delete anything from Orca or the agent's store.

## Limits

- **Local files only.** Bokgwi's own scan does not read remote machines, SSH or WSL stores, or OpenCode's SQLite database. It also asks Orca for up to 200 history records, which can include WSL sessions on Windows.
- **Folder gone.** OMP can use its transcript file and the project path. The Claude Code and Codex CLIs need the original working directory. Try a handoff instead of moving or rewriting transcripts.
- **No transcript** or **journal only**: the CLI cannot reopen a missing file. If Orca cannot resume it either, a handoff can use only the context still available. A journal record alone has no conversation text.
- **Labels**: up to eight per session and 24 characters per name. See [Labels](#labels) for naming and merging.
- **Platforms**: developed on macOS. CI tests on Linux with Orca 1.4.295. Windows is untested.

## Health

Health shows only beside **Resume**, in the selected session or its card, as a note that says what Resume will do: the folder is gone, no transcript is left, only Orca's journal is left, or the last turn stopped mid-tool. It never reorders the tree or adds a group.

## Privacy

Bokgwi makes no network requests or Keychain prompts. It reads agent stores and transcripts without writing to them. Its index and bookmarks live in local plugin storage, not in your repositories or the agents' files.

A handoff shares context with a new agent session. The agent may send sensitive text or paths to its provider. To prevent automatic handoffs, set **Resume with** to `orca` or `cli`. See [Security](../SECURITY.md) for what the plugin reads and why it needs each permission.

## Troubleshooting

- **A session is missing**: check that its agent's store is enabled in Settings and that the file still exists. Refresh in the header.
- **Wrong project**: select the session, open **Details**, and pick its **Project**; the choice survives rescans. **Detected project** goes back to the automatic one.
- **Resume opens the wrong place**: Orca Resume uses the session's workspace/account. Use **Handoff** or set `resume.mode` to `cli`.
- **Claude says "No conversation found"**: its original cwd moved or was deleted. Use **Handoff**; Session Bookmark will not rewrite Claude's project directories.
- **The list looks stale**: the scan is reused for `cache.seconds`; the refresh button scans now.

---

Bokgwi (복귀) means “return to duty.” [See the original cat illustration](../images/illustration.webp).
