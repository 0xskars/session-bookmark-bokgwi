# Instructions for coding agents

Session Bookmark is an Orca plugin with no build step and no dependencies: a trusted worker (`src/worker.ts`) and a components panel (`src/ui/panel.tsx`) that talk through `src/protocol.ts`. [CONTRIBUTING.md](CONTRIBUTING.md) has the code map and conventions; these rules come first.

## Checks

- After a change, run `.github/scripts/check.sh` (typings, `tsc`, `orca plugin validate`, `orca plugin test`, `orca plugin release-entry`). The last step reads the committed `HEAD`.
- For a panel change, also run `orca plugin check .`, which renders every scenario in `src/ui/panel.check.ts`.
- Do not hide, raise or focus the user's Orca window to take a screenshot, and do not reload or restart the user's installed or dev-loaded plugin unless asked.

## Data

- Never read the user's own sessions into code, tests, fixtures, screenshots, issues or commits. Use the sample sessions in `src/ui/panel.check.ts` and the test fixtures (`/work/acme-api`, `/home/dev`).
- Tests never resume, focus or launch a real session: drive the worker and panel through `mockHost` and `orca/testing`.
- The plugin stays read-only on `~/.omp`, `~/.claude`, `~/.codex`, Orca's data and every transcript, and makes no network requests. Only the worker writes the plugin's storage.
- Stored keys (`pins.v1`, `tags.v1`, `labels.v1`, `folders.v1`, `folder-assignments.v1` and the rest in `src/model.ts`) keep loading what earlier builds wrote. Extend the parsers; do not rename keys or add a second place for labels.

## Behaviour to keep

- Selecting a row or a card never resumes. Only Enter, a double click on a session row, or a **Resume** button do.
- Pin, folder and labels are independent: one never changes another.
- Rename and delete of a folder or label ask first, and never delete sessions, pins or other folders and labels.

## Writing

- UI text and docs are plain English: short sentences, no filler. Results read as one line; red is for errors, a lost transcript and delete confirmations.
- Comments are one line.
- Update `README.md`, `docs/guide.md` and `CHANGELOG.md` (under **Unreleased**) when behaviour changes.

## Off limits

Do not create tags or GitHub releases, publish to an Orca catalog, change the repository's visibility, add remotes, or force-push. Releases are the maintainer's.
