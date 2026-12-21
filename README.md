<p align="center"><img src="images/icon.png" alt="" width="128" /></p>

<h1 align="center">Session Bookmark Bokgwi</h1>

<p align="center">Pin OMP, Claude Code and Codex sessions in <a href="https://orca.dev">Orca</a> and resume them after a crash or a closed tab.</p>

<p align="center">
  <a href="https://github.com/0xskars/session-bookmark-bokgwi/actions/workflows/ci.yml"><img src="https://github.com/0xskars/session-bookmark-bokgwi/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/0xskars/session-bookmark-bokgwi/releases/latest"><img src="https://img.shields.io/github/v/release/0xskars/session-bookmark-bokgwi?label=release&color=6a6fe0" alt="Latest release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-6a6fe0" alt="License: MIT" /></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/screenshots-dark.webp" />
    <img src="images/screenshots-light.webp" alt="Bokgwi in the Orca sidebar: pinned sessions and project folders, the #release label across two projects, and cards with Focus and Resume" width="960" />
  </picture>
</p>

## Features

- **Pin a session** to keep it at the top of Bookmarks, or file it in a project folder. [Folders →](docs/guide.md#folders)
- **Label across projects**: put `#release` on sessions from several repos and see them together. Give folders and labels their own colors. [Labels →](docs/guide.md#labels)
- **Switch between Folders and Cards** without losing your search or selection. [Cards →](docs/guide.md#cards)
- **Find a session** by its first prompt, project, branch or a file it touched. Selecting a result never resumes it. [Search →](docs/guide.md#search)
- **Resume work**: focus a running terminal, reopen a session with Orca or the agent CLI, or start a new one with a handoff. [Recovery →](docs/guide.md#resume)

## Install

Get Session Bookmark Bokgwi from [Orca plugins](https://orca.dev/plugins/0xskars/session-bookmark-bokgwi), or run:

```sh
orca plugin install 0xskars/session-bookmark-bokgwi
```

Requires Orca 1.4.295 or newer. Review the [requested access](SECURITY.md) before approving. Open the bookmark icon in the right sidebar, choose **All**, select a session and press **Pin**.

[Guide](docs/guide.md) · [Settings](docs/guide.md#settings) · [Privacy](docs/guide.md#privacy) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md)

## License

[MIT](LICENSE)
