# Repository Guidelines

## Project Overview

Better Tab Manager is a Chrome/Brave Manifest V3 extension for saving and restoring tabs as named lists. It supports tab groups, search, drag-and-drop, deleted-item history, and JSON import/export. Optional synchronization uses a private GitHub Gist or browser device sync; a one-way bookmark mirror exposes lists as bookmarks. `viewer/index.html` is a separate static mobile viewer for Gist data.

The extension uses Svelte 5, TypeScript, and Vite. It is a rewrite of better-onetab and retains legacy storage and snapshot formats for compatibility.

## Branch Workflow

- `master` tracks upstream only. Develop, use, and publish the enhanced version from `enhanced`; create feature branches only when needed for an upstream PR. Leave the existing `feat/tab-context-menu` branch and its submitted PR untouched unless explicitly asked to update them.
- To absorb upstream updates, update `master`, then rebase `enhanced` onto it. Resolve conflicts and verify the affected behavior before publishing. Keep this integration history linear rather than adding merge commits.
- Keep each feature update in one focused commit, separate from unrelated refactoring or formatting. When asked to commit further work on the same unpublished update, prefer amending the latest commit if it contains only that update. If other work follows it, keep changes separate until history can be deliberately reorganized.
- Fixes after a published release belong in new commits. Rebasing `enhanced` may change commit IDs, but published tags stay fixed. When an explicitly requested push requires rewritten history, use `--force-with-lease`.
- For an upstream PR, branch from the latest `master`, extract the relevant commits, resolve any dependencies on enhanced-only changes, and verify the result. After upstream accepts a change, check for duplicate changes or conflicts during the next rebase.

Commit, amend, rebase, tag, and push only when explicitly requested; these workflow rules do not authorize those actions automatically.

## Architecture & Data Flow

The extension has three entry points: the service worker (`src/sw.ts`), full-page app (`src/app/main.ts`), and toolbar popup (`src/popup/main.ts`). The app contains list, settings, and history views, with hash-based routing.

The worker owns list mutations and serializes them through `src/background/mutations.ts`. Pages send typed messages using `src/core/messages.ts`, then receive persisted changes through `chrome.storage.onChanged`. Shared reactive state lives in `src/ui/state.svelte.ts`. Options can also be written directly by settings pages.

`src/background/sync.ts` coordinates synchronization using `chrome.alarms`. Merge logic in `src/core/sync/merge.ts` compares per-list timestamps and uses tombstones to propagate deletions. Custom background images and their settings remain device-local rather than entering sync snapshots.

## Main Modules

- `src/core/`: data models, storage accessors, options, list normalization, message contracts, and sync transports/merge logic.
- `src/background/`: browser tab/group operations, serialized mutations, context menus, migrations, sync orchestration, and bookmark mirroring.
- `src/app/`, `src/popup/`, `src/ui/`: the two Svelte interfaces and shared state, components, toasts, and theme styles.
- `src/i18n/`, `public/_locales/`: application translations and separate Chrome manifest strings. Translation context is documented in `src/i18n/CONTEXT.md`.
- `src/feature-background/`: isolated custom-background feature with its own README. Outside the extension bundle, `viewer/` and `privacy/` contain static pages; `docs/store/` contains store assets.

## Code Patterns

Svelte components use runes and callback props; reactive modules have a `.svelte.ts` suffix. Styling combines scoped component CSS with shared tokens in `src/ui/theme.css`. Imports are relative; TypeScript is strict. Existing formatting uses two spaces, single quotes, and no semicolons.

The `Message` union and worker dispatcher define the cross-context API. Async code uses `async/await`; `send()` propagates worker errors, while `src/app/actions.ts` provides the toast-displaying `act()` wrapper. Dependencies are wired through module imports and component props rather than a DI container.

Persisted models are normalized in `src/core/lists.ts`; options are defined by `Options` and `DEFAULT_OPTIONS` in `src/core/options.ts`. UI text uses dotted translation keys and locale catalogs, with English fallback.

## Development & Verification

The documented toolchain is Node.js and npm with `package-lock.json`; no Node version is pinned.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Watch-build into `dist/`; no dev server or HMR. |
| `npm run check` | Svelte and TypeScript static checks. |
| `npm run build` | Production extension build into `dist/`. |
| `npm run package` | Archive the existing build; requires a POSIX shell with `rm` and `zip`. |

The extension runs by loading `dist/` unpacked in Chrome/Brave and reloading it after rebuilds. `vite.config.ts` defines the three build entries, targets `chrome110`, and stamps the manifest version from `package.json`. `public/manifest.json` defines permissions and browser entry points; `public/` assets are copied into the build.

There is no configured test runner, coverage target, linter, or CI workflow; `tests/` is empty. Browser behavior is verified manually in the loaded extension. The standalone viewer is outside the extension build and TypeScript checks.
