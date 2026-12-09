<p align="center">
  <img src="docs/wordmark.png" alt="Better Tab Manager" width="440" />
</p>

Store and restore your browser tabs in one click — a fast, private tab manager for
Chrome and Brave.

An independently maintained enhanced fork of
[Better Tab Manager](https://github.com/bphirsh/better-tab-manager).
Use **`enhanced`** for this version; `master` tracks upstream.

<p align="center">
  <img src="docs/store/shot-1.png" alt="Collapse a wall of open tabs into one clean list, in one click" width="760" />
</p>
<p align="center">
  <img src="docs/store/shot-2.png" alt="Tab groups are stored — and restored — as tab groups, name and color intact" width="760" />
</p>
<p align="center">
  <img src="docs/store/shot-3.png" alt="Sync without an account: your lists live in your own GitHub gist, and open on your phone" width="760" />
</p>

## Enhancements over upstream

- **Tab context menu** — access tab-storage actions directly from the browser's
  tab right-click menu.
- **Translation coverage** — fill gaps in interface text and error messages across
  all six supported languages.
- **Automatic Gist pulls** — check for remote changes on startup and every five minutes.
- **List-page improvements** — highlight matching list names, tab titles, and URLs
  while keeping the whole matching list visible; click the header logo to return
  home and scroll to the top; optionally pin newly opened list pages.
- **Website icons** — fill missing icons for saved tabs.

## Core features

- Store all, selected, left, or right tabs from the popup, context menu, or shortcuts.
  Restore individual tabs or whole lists, preserving browser tab-group names and colors.
- Organize lists with names, categories, colors, and pins; drag tabs between lists
  and search saved content.
- Keep data local, or enable GitHub Gist sync or browser device sync. A separate
  one-way bookmark mirror exposes saved lists as bookmarks.
- Undo removals, recover recently deleted items, copy lists as Markdown, and
  import or export JSON backups.
- Choose light or dark themes and compact or comfortable layouts. A standalone
  mobile viewer can display lists saved to a GitHub Gist.

## Install (unpacked)

```sh
git switch enhanced
npm install
npm run build
```

Then in Brave/Chrome: `brave://extensions` → enable *Developer mode* → *Load unpacked* → select
the `dist/` folder.

Run these commands from a local checkout of this repository. This installs the
enhanced version without using the Chrome Web Store. After updating the source,
rebuild and click **Reload** on the extension's card.

## Sync setup

1. Open the extension's **Settings → Sync & mobile**.
2. [Create a GitHub token](https://github.com/settings/tokens/new?scopes=gist&description=Better+Tab+Manager+Sync)
   with only the `gist` scope.
3. Paste it in and hit **Connect** — a private gist is created. Local changes upload
   automatically; remote changes are pulled on browser startup and checked every
   five minutes while the browser is running.

## Mobile viewer

Use the [upstream mobile viewer](https://bphirsh.github.io/better-tab-manager/viewer/)
to browse synced lists on your phone. Enter the same token + gist ID once —
they're stored in that browser's local storage.

`viewer/index.html` is fully self-contained, so you can also host it anywhere else static or
just open the file directly.

## Development

```sh
npm run dev     # rebuild on change
npm run check   # typecheck (svelte-check)
npm run build   # production build into dist/
```

Architecture, in short: `src/sw.ts` is the MV3 service worker — it owns all list mutations
(single writer, serialized queue) and the sync push (debounced via `chrome.alarms`). The popup
and the list page are small Svelte apps that send mutation messages and react to
`chrome.storage.onChanged`. Sync backends implement the two-method `SyncProvider` interface
(`src/core/sync/provider.ts`); GitHub Gist is the built-in one, and the merge logic lives in
`src/core/sync/merge.ts`.

## License

Thanks to **Brian Hirsh** for developing
[Better Tab Manager](https://github.com/bphirsh/better-tab-manager), the upstream
project on which this enhanced version is based.

MIT — original extension © WangJie, this rewrite © Brian Hirsh.
