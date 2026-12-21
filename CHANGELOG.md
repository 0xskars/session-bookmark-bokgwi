# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [0.1.2] - 2026-12-21

### Changed

- The Orca listing now uses the full name **Session Bookmark Bokgwi** and shows pinned sessions, labels and Resume in the dark Cards view. The sidebar and command names are unchanged.
- The README shows Folders, Labels and Cards in your theme. The [guide](https://github.com/0xskars/session-bookmark-bokgwi/blob/main/docs/guide.md) covers recovery, settings, limits and what a handoff shares with an agent. It also links to the original cat illustration.
- The plugin code, saved bookmarks and requested access are unchanged.

### Added

- A [Code of Conduct](https://github.com/0xskars/session-bookmark-bokgwi/blob/main/CODE_OF_CONDUCT.md) with private reporting instructions.

## [0.1.1] - 2026-12-18

Smaller images and a cover for the plugin page. The plugin's code and the access it asks for are the same as in 0.1.0.

### Changed

- The images are WebP, which takes the plugin from 4.8 MB to 1.2 MB. The README screenshots and the guide's panels are lossless, pixel for pixel the same as in 0.1.0.
- The plugin page in Orca shows the Bokgwi cover, the same image as the README hero: the approved illustration, unchanged, on a 16:10 canvas of its own paper.

## [0.1.0] - 2026-12-18

The first release.

### Added

- A sidebar panel, drawn with Orca's own components, listing agent sessions read from OMP and Claude Code session files and Codex rollouts, with Orca's live state merged in. The index lives in the plugin's own storage, outside Orca's session registry, so a crash, a closed pane or a lost chat record does not hide a session.
- **Bookmarks**, **Frequent** and **All** tabs over a Pinned group and a Project → Folder → Session tree. A row is its title, plus one short word only for a state worth knowing (running, open, stopped, folder gone, no transcript, journal only), or the age and agent when two titles start the same.
- Orca's tree keys: arrows move, → and ← open and close, Space or a click selects, and Enter or a double click resumes a session. Clicking a selected row again does nothing, so selecting never resumes.
- The selected session under the list in a narrow sidebar and beside it in a wide one: title, project and folder, a line about anything that changes how it resumes, **Resume** (or **Focus**) and **Pin**, its folder, its **Labels**, and **Details** with the files it touched, **Handoff**, **Show in Orca** and the **Project** menu.
- **Folders** inside a project, made from a session with a name suggested from the first file it touched. A folder is selected on its own, empty ones included: **Rename or recolor** (a name in use merges the two) and **Delete folder**, which asks first and moves its sessions to Unfiled.
- **Labels** that gather sessions from any project without moving them. A label can exist with no sessions. Choosing one shows only its sessions, with a count, search and **All bookmarks** to go back; **Add pinned sessions** labels several pinned sessions at once. A session's **Labels** ticks several, makes a new one or removes one, up to 8. Rename merges into a name in use; delete asks first and leaves sessions, pins, folders and other labels alone. Tags saved by development builds read as labels.
- **Colors** for folders and labels: red, orange, yellow, green, blue, purple, brown or **Default**. A color shows as a dot beside the name and is named where the folder or label is selected. It survives a rename.
- **Folders / Cards** above Bookmarks: the tree, or one card per session with its title, project, agent, age, labels, state, pin, **Resume** and **Details**, which opens its folder and labels inside the card. One column in a narrow sidebar, more in a wide one, and never an empty column. The choice is remembered.
- Project attribution from the cwd and git root, corrected by the files a session edited and read, with a manual project choice that always wins.
- A resume ladder: focus a live terminal, Orca's resume, the agent CLI in a new Orca terminal, then a handoff built from the old session's title, first request, last answer and touched files.
- Notes for a gone folder, a missing transcript, a journal-only record and an interrupted turn, shown beside **Resume**; they never reorder the tree.
- Search over title, first prompt, project, folder, labels and touched paths, inside the current tab; All searches every session at any age. A time range (24 hours, 3 days, 5 days, all time) for Frequent and All, remembered between opens.
- Pins, frecency for Frequent, a bookmark count in the status bar, and a reload when bookmarks are written outside the panel.
- Settings for which stores to scan, the resume mode and how long a scan is reused.
- Tests for each store's parser, project attribution, grouping, the worker's requests and the panel's keyboard and pointer interactions, `orca plugin check` scenarios with sample sessions, and CI against the oldest supported Orca.
