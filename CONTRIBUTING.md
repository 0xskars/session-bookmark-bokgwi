# Contributing

Thanks for helping. An [issue](https://github.com/0xskars/session-bookmark-bokgwi/issues/new/choose) is the best way in: a bug with steps to reproduce, or an idea with the problem it solves. Security problems go privately, as [SECURITY.md](SECURITY.md) says, never into an issue.

Everyone taking part in issues, pull requests and discussions follows the [Code of Conduct](CODE_OF_CONDUCT.md). Coding agents should also read [AGENTS.md](AGENTS.md).

## Prerequisites

- [Orca](https://orca.dev) 1.4.295 or newer, with its `orca` CLI.
- Node.js, for `npx` (type checking only; the plugin has no build step and no dependencies).

## Setup

```sh
git clone https://github.com/0xskars/session-bookmark-bokgwi.git && cd session-bookmark-bokgwi
orca plugin types .      # writes Orca's typings into .orca/, which Git ignores
orca plugin dev load .   # then re-run with the --approve <fingerprint> it prints
```

Orca reloads the plugin when files change, and `orca plugin dev unload .` removes it. If Session Bookmark is also installed from Orca plugins, disable that copy while you work (`orca plugin disable 0xskars.session-bookmark-bokgwi`) so only one runs. A dev-loaded Session Bookmark answers `orca plugin dev request local.session-bookmark-bokgwi <request>`; the requests and their payloads are typed in `src/protocol.ts`.

## Checks

CI runs these on every push to `main` and every pull request, against the Orca CLI pinned in `.github/orca.json` (1.4.295, the oldest Orca the manifest accepts):

```sh
.github/scripts/check.sh
# which runs:
orca plugin types .
npx -y -p typescript@7.0.2 tsc -p . --noEmit   # types
orca plugin validate .                          # manifest and packaging
orca plugin test .                              # unit and panel tests
orca plugin release-entry .                     # the catalog entry builds from HEAD; prints it, submits nothing
```

`orca plugin release-entry` reads the committed `HEAD`, so commit before running the script. `orca plugin check .` also renders every scenario in `src/ui/panel.check.ts`; it needs the Orca app, so run it locally.

## Tests and sample data

- `src/scan.test.ts` parses each store from small fixtures; `src/model.test.ts` covers preferences, attribution, grouping, search, frecency and the resume commands; `src/worker.test.ts` drives the worker's requests through `mockHost`, including restarts and data written by development builds.
- `src/ui/panel.test.tsx` uses `orca/testing` to drive the panel the way a person does: selecting rows, Enter, buttons, forms. Resume goes to a mock host, so a test never starts or focuses a real session.
- `src/ui/panel.check.ts` holds the sample sessions (`acme-api`, `acme-web`, `/home/dev`) for `orca plugin check` and for screenshots.

Never put your own sessions, titles or paths into a fixture, a screenshot, an issue or a commit.

## Screenshots and the cover

Keep images small: they ship with the plugin. The panel captures and gallery are lossless WebP. The art scripts use Google Chrome on macOS and `cwebp` (`brew install webp`).

`images/panel-dark.webp` and `images/panel-light.webp` come from the `session` and `session-light` scenarios: `orca plugin shot . --scenario session --theme dark --width 420 --out panel-dark.png`, then `cwebp -lossless -z 9 -metadata none panel-dark.png -o images/panel-dark.webp`, and the same with `session-light` and `--theme light`. `--theme` only takes effect while Orca's window is hidden or minimized.

The README and the Orca gallery share `images/screenshots-dark.webp` and `images/screenshots-light.webp`: Folders, the `#release` label and Cards. `.github/art/make.sh` composes them from `.github/art/screenshots.html` and six captures of the sample sessions, 420 × 882 CSS px at twice the size. Its header lists each capture's state. Keep captures outside Git (`.github/art/captures/` or `ART_CAPTURES=<dir>`). Redo both themes when the panel changes.

Run `.github/art/cover.sh` from a checkout to rebuild `images/marketplace.webp` (1920 × 1200) from `.github/art/cover.html`, `images/icon.png` and the committed dark gallery. No live sessions or separate captures are needed. If you change the gallery layout, adjust the Cards crop in `cover.html`. Check that the pinned cards, labels and Resume are visible at 800 × 500 and the name is clear at thumbnail size.

`images/illustration.webp` is the approved cat artwork linked from the guide, not the marketplace cover. `.github/art/illustration.sh` rebuilds it from `images/cover.png` at `v0.1.0`. Change the illustration only with the maintainer's approval.

## Code map

| File | What it does |
| --- | --- |
| `orca-plugin.json` | Manifest: panel, commands, status bar item, settings, capabilities. |
| `src/worker.ts` | The worker, the only writer of storage: requests, scans, Orca's live state, the resume ladder, the status bar. |
| `src/scan.ts` | Read-only readers for OMP, Claude Code and Codex session files. |
| `src/model.ts` | Pure rules: storage keys and parsing, project attribution, grouping, search, frecency, folders, labels, resume commands. |
| `src/protocol.ts` | The worker ↔ panel contract: requests, rows, folders, labels, the view. |
| `src/node.d.ts` | Types for the few Node built-ins the worker uses. |
| `src/ui/panel.tsx` | The panel: search, tabs, label menu, Folders and Cards, the inspector, folder and label forms. |
| `src/ui/tree.ts` | Grouped rows as Orca `Tree` items. |
| `src/ui/accent.ts` | Folder and label colors as dots and names. |

## Conventions

- Read-only on `~/.omp`, `~/.claude`, `~/.codex`, Orca's data and every transcript. Only the plugin's own storage is written, by the worker; the panel asks it through requests.
- No network requests and no Keychain prompts. A new access needs a reason in `SECURITY.md`.
- Selecting never resumes. Only Enter, a double click or a **Resume** button do; keep it covered by panel tests.
- Labels are the session tags (`tags.v1`) plus the label list (`labels.v1`); folders are `folders.v1`. Data from earlier builds must keep loading: add to the parsers, do not rename keys.
- Draw with Orca's components; no custom HTML or CSS. A new control has to earn its place.
- UI text is plain English. Results read as one line; red is for errors, a lost transcript and delete confirmations.
- Comments are one line.

## Pull requests

1. Branch from `main` and keep the change to one topic.
2. Add or update tests for logic changes; CI has to pass.
3. Update `README.md`, `docs/guide.md` and `CHANGELOG.md` (under **Unreleased**) when behaviour changes.
4. Open the pull request and fill in the template. `@0xskars` is the code owner and reviews pull requests before squash-merging them.

## Forks

Session Bookmark is MIT licensed: you may fork it, change it and publish your own version. If you publish a fork as an Orca plugin, give it its own name and `id` so it is not mistaken for Session Bookmark.

## Releases

A release is an annotated `vX.Y.Z` tag on `main` whose version matches `orca-plugin.json` and whose section exists in `CHANGELOG.md` (rename **Unreleased** to the version and date). The Release workflow checks both, runs every check, and publishes a GitHub release with a source archive and a provenance attestation. Only the maintainer pushes release tags.

The repository's `orca-plugin` topic lists it in Orca's community plugin directory, which picks up each new version tag, usually within an hour; [its page](https://orca.dev/plugins/0xskars/session-bookmark-bokgwi) shows whether a version is listed. A listed version never changes, so a fix ships as a new version, never as a moved tag.

Dependabot proposes updates to the pinned GitHub Actions once a week. Moving CI to a newer Orca is a manual change to `.github/orca.json` (version and the package's SHA-256).
