# Plain Search

[![Check](https://github.com/Perfecto23/obsidian-plain-search/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/Perfecto23/obsidian-plain-search/actions/workflows/check.yml) [![Release](https://img.shields.io/github/v/release/Perfecto23/obsidian-plain-search)](https://github.com/Perfecto23/obsidian-plain-search/releases/latest) [![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**VS Code-style search for Obsidian on desktop and mobile.** Type `blue hour` to find those two words together, including the space. Click a highlighted excerpt to jump straight to the match. Search runs locally without a separate index.

[Install in Obsidian](https://community.obsidian.md/plugins/plain-search) · [Download ZIP](https://github.com/Perfecto23/obsidian-plain-search/releases/latest/download/plain-search.zip) · [中文说明](README.zh-CN.md) · [Development and testing](CONTRIBUTING.md)

<p>
  <img width="48%" src="docs/desktop.png" alt="Desktop search for blue hour with results grouped by file">
  <img width="48%" src="docs/mobile.png" alt="Mobile sidebar with Chinese results and highlighted text">
</p>

_Desktop and mobile layouts rendered in the browser test host with sample notes._

## Search

Open **Plain Search** from the ribbon or use **Plain Search → Open search** in the command palette. The left sidebar keeps the results while you read. The first search lists recent notes first. Click the arrows beside a match to see two lines above and below it. Click the excerpt to select the full match in edit mode, even across line breaks.

Paste a paragraph or press **Shift+Enter** for a new line. Spaces, indentation and blank lines count. A query with a space will not match a line break. Use the regular expression `blue\s+hour` to allow either.

The sidebar includes unsaved Markdown edits. Changing a note updates its results in place. Other notes keep their expanded excerpts and pages. New matches in previously unlisted files appear at the end. Use **Refresh** to sort by last edit again.

| Control       | Behavior                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------- |
| Search field  | Matches text as typed, including punctuation and spaces. By default, case is ignored.                       |
| **Aa**        | Match case.                                                                                                 |
| **<u>ab</u>** | Match whole words. `API` matches `读API文档` and skips `APIs` and `API_v2`.                                 |
| **.\***       | Use JavaScript regular expressions across lines. Try `^## .+` for second-level headings.                    |
| Filter        | Include or exclude path fragments, such as `Research/`. Use commas for alternatives. Exclusions win.        |
| File name     | Collapse or expand that file. **Show more** reveals the remaining matches or files.                         |
| Match         | Select text in edit mode or jump to its line in reading view. Hold Cmd or Ctrl when clicking for a new tab. |

Use the arrows to move through results, **Enter** to open a focused match, and **Esc** to return to the field or clear it. To set a keyboard shortcut, find **Plain Search** under **Settings → Hotkeys**. The plugin leaves existing shortcuts alone.

On a phone, use the ribbon menu or the command palette. Tap a result to close the left drawer and read the note. Reopen the search to continue.

## Install

Requires Obsidian 1.8.7 or later on desktop or mobile. [Open the community listing](https://community.obsidian.md/plugins/plain-search) and select **Add to Obsidian**.

For a manual install, [download plain-search.zip](https://github.com/Perfecto23/obsidian-plain-search/releases/latest/download/plain-search.zip), extract it and move the entire `plain-search` folder into the active vault's plugins directory. The [release page](https://github.com/Perfecto23/obsidian-plain-search/releases/latest) also has the individual files and SHA-256 checksums.

```text
.obsidian/plugins/plain-search/
├── main.js
├── manifest.json
└── styles.css
```

Restart Obsidian and enable **Plain Search** in **Community plugins**. If your mobile app uses a separate configuration folder, install the same three files under that folder and enable the plugin there too. Disable the plugin to stop using it. Removing its folder removes the installation.

## Scope and privacy

- Searches the raw text of Markdown notes, including frontmatter, link targets, comments and code. Filenames, rendered embeds, PDFs and other attachments are outside the search scope.
- No remote services, telemetry, shell commands, persistent index or saved search history. The plugin requests content through the vault API. A sync provider may need to download files. Unreadable notes are counted and can be retried.
- Path filters ignore case. A pattern with `*` matches the whole vault-relative path and `*` spans folders. Use `*.md` or `Notes/*plan*.md`. Plain text filters match anywhere in a path. Git and ripgrep ignore files do not apply. Obsidian's exclusion check is used when available. Filters are a convenience, never an access control.
- Results count non-overlapping occurrences, including repeats on a line. Initially 40 files and three excerpts per file are shown. Counts include all matches. Very long excerpts are shortened for display. Clear the field or close the view to release cached text.
- Whole-word matching uses Unicode letters, combining marks, digits and connector punctuation. Han characters act as boundaries. No dictionary segmentation is performed. Regex matches with zero length are skipped. A worker timeout stops expensive expressions. Older WebViews without lookbehind filter whole-word regex matches after evaluation and may miss a longer alternative.

## License

[MIT](LICENSE)
