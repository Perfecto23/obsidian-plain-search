# Contributing

Start with a recent Node.js 22 (22.18 or later) or Node.js 24 and npm. The runtime depends only on Obsidian and standard browser APIs.

```sh
npm ci
npm run lint
npm run check
npx playwright install chromium webkit
npm run test:browser
```

`npm run check` checks TypeScript, runs the unit tests and bundles the three files in `dist/`. The browser tests load that bundle in Chromium and touch-enabled WebKit with a small fake Obsidian host. They exercise DOM, worker and navigation behavior. Verify the actual app on both platforms before a release.

## What good search means here

1. Pasting a line fragment works without learning query syntax. Test spaces, brackets, emoji, CRLF and Chinese input composition.
2. A result is a destination. Two notes with the same name must be distinguishable. Selection must use the original UTF-16 offsets. A moved file must never open through a stale result.
3. The app stays usable while searching. Results stream in a stable order. Changing the query cancels pending work. Surface read failures, and let the reader reach every match.
4. Use the same engine on a phone. Test a narrow sidebar, visible keyboard, dark mode, long paths, offline notes and a worker that fails to load. Keep note text local.

## Where to change behavior

- `src/matcher.ts` maps matches to UTF-16 editor ranges and extracts context on demand. `src/paths.ts` filters files before reads.
- `src/search.ts` streams batches with a bounded cache for recent notes. The text budget is 128 MiB on desktop and 18 MiB on mobile, separate from result metadata. Reads already in flight may finish after cancellation. An edit invalidates the file snapshot so an earlier read or worker response cannot publish stale results.
- `src/runner.ts` and `src/worker.ts` isolate regex and whole-word work. The build embeds the worker in the plugin. Regex never falls back to the main thread.
- `src/main.ts` listens for vault and editor changes. It collects changed paths and sends them through the same scan as the initial query. `dom.ts`, `results.ts`, `labels.ts` and `styles.css` own controls, results, translations and appearance.

For a bug report, include the app and OS versions, query, expected position and a minimal synthetic note. Remove any personal data. For a change, add a regression test, run the commands above and describe which platforms you verified.

## Packaging

Keep the version in `package.json`, its lockfile and `manifest.json` aligned. Map the new version to the minimum supported app version in `versions.json`. Run the checks in a clean checkout. In a disposable vault verify installation, updates, disabling and re-enabling, keyboard shortcuts, editor and reading mode, and opening the drawer by touch. Package only the three build outputs. Keep screenshots, search history and vault configuration out of release files.

Run `python3 scripts/package.py` after building to create the release files in `releases/<version>/`. The archive uses fixed timestamps and uncompressed entries so identical outputs produce identical bytes. From that directory, run `shasum -a 256 -c SHA256SUMS` and check that extracting `plain-search.zip` produces a single plugin directory. Use a tag matching the manifest version exactly, without a leading `v`. Attach the ZIP, three raw files and `SHA256SUMS` to the release.
