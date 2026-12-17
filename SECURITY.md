# Security

## Reporting a vulnerability

The repository is private, and GitHub's private vulnerability reporting only works for public repositories. Until it is public, open an [issue](https://github.com/0xskars/session-bookmark-bokgwi/issues/new) whose title starts with `Security:`; only the repository's collaborators can see it. Include what you found, how to reproduce it, and the commit and Orca version. Use sample sessions; never paste a transcript, a real path or a token.

Fixes go to `main`.

## What Session Bookmark can do

Session Bookmark is a `trusted-worker` plugin: its worker runs as a Node.js process on the Orca host with your user account's access. It makes no network requests and opens no Keychain prompts.

It **reads**:

- `~/.omp/agent/sessions`, OMP profiles and `PI_CODING_AGENT_DIR`;
- `~/.claude/projects` and `CLAUDE_CONFIG_DIR`;
- `~/.codex/sessions` and `archived_sessions`, when present;
- Orca's Agent Session History through the host API (titles and metadata, never the conversation).

Of each transcript it reads at most the first 256 KiB and the last 128 KiB. It skips subagent transcripts and does not parse tool output, only tool names and file paths.

It **writes only** its own plugin storage: the cached session index, pins, labels and their colors, folders and their colors, which folder each session is in, open counts, the time range and manual project choices. Orca keeps the panel's view choices (tab, selection, closed groups, chosen label, Folders or Cards) between opens. Session Bookmark never writes to an agent transcript, an agent store, Orca's databases or your repositories.

It asks Orca for:

| Capability | Why |
| --- | --- |
| `storage:own` | Keep the session index, pins, labels, folders, colors, open counts and project choices. |
| `settings:own` | Read and change its own settings. |
| `workspace:read` | List workspaces and the agents running in them. |
| `workspace:write` | Focus a terminal, show a workspace, open a workspace's file. |
| `agent:read` | Hear agent status changes and see live sessions. |
| `agent:launch` | Resume a session with Orca, or start a handoff. |
| `history:read` | List past sessions from Orca's Agent Session History. |
| `terminal:send` | Open a terminal and run the agent CLI as a fallback. |

`orca plugin inspect .` prints the same access as Orca describes it.

## Data handling

Session titles, first requests and file paths can contain sensitive text. They stay in the plugin's local storage and the panel; the plugin sends them nowhere. A handoff prompt goes to the agent you choose, in your own terminal, exactly as if you typed it.

Tests, `orca plugin check` scenarios and screenshots use sample sessions only (`src/ui/panel.check.ts` and the test fixtures), never anyone's own sessions. The README cover is an illustration and holds no session data.
