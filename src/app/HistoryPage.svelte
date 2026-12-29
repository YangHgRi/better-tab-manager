<script lang="ts">
  import type { TabItem, TrashEntry, TrashTabEntry } from '../core/types'
  import Icon from '../ui/Icon.svelte'
  import { errorText } from '../i18n/errors.svelte'
  import { t } from '../i18n/i18n.svelte'
  import { app } from '../ui/state.svelte'
  import { timeAgo } from '../ui/time'
  import { toast } from '../ui/toast.svelte'
  import { act } from './actions'
  import { canOpenFileUrls, isFileUrl } from '../core/file-urls'
  import { showFileAccessToast } from './file-access'

  type FeedEntry =
    | { kind: 'list'; entry: TrashEntry; deletedAt: number }
    | { kind: 'group'; listId: string; entries: TrashTabEntry[]; deletedAt: number }

  const feed = $derived.by(() => {
    const groups = new Map<string, TrashTabEntry[]>()
    for (const entry of app.tabTrash) {
      const entries = groups.get(entry.listId)
      if (entries) entries.push(entry)
      else groups.set(entry.listId, [entry])
    }
    const items: FeedEntry[] = app.trash
      // Guard against legacy empty-list entries slipping through.
      .filter(entry => entry.list.tabs.length > 0)
      .map(entry => ({ kind: 'list', entry, deletedAt: entry.deletedAt }))
    for (const [listId, entries] of groups) {
      entries.sort((a, b) => b.deletedAt - a.deletedAt)
      items.push({ kind: 'group', listId, entries, deletedAt: entries[0].deletedAt })
    }
    return items.sort((a, b) => b.deletedAt - a.deletedAt)
  })

  const CAP = 10
  let showAll = $state(false)
  const visible = $derived(showAll ? feed : feed.slice(0, CAP))

  const retentionNote = $derived(
    ({
      immediately: t('history.retention.immediately'),
      day: t('history.retention.day'),
      week: t('history.retention.week'),
      month: t('history.retention.month'),
    })[app.opts.trashRetention],
  )

  // lists start expanded; clicking collapses
  let collapsed = $state<Record<string, boolean>>({})
  const toggle = (key: string) => (collapsed[key] = !collapsed[key])

  const domain = (url: string) => {
    try {
      return new URL(url).hostname
    } catch {
      return url
    }
  }

  const openTab = async (url: string) => {
    if (isFileUrl(url) && !(await canOpenFileUrls())) return showFileAccessToast(1)
    chrome.tabs.create({ url, active: app.opts.focusOpenedTab }).catch(e => toast(errorText(e), 'error'))
  }

  const recover = async (entry: TrashEntry, index?: number) => {
    const { ok } = await act({ type: 'trash-restore', id: entry.list._id, deletedAt: entry.deletedAt, ...(index === undefined ? {} : { index }) })
    if (ok) toast(t(index === undefined ? 'history.toast.listRecovered' : 'history.toast.tabRecovered'))
  }

  const recoverTab = async (id: string) => {
    const { ok } = await act({ type: 'tab-trash-restore', id })
    if (ok) toast(t('history.toast.tabRecovered'))
  }

  const recoverGroup = async (listId: string) => {
    const { ok } = await act({ type: 'tab-trash-restore-group', listId })
    if (ok) toast(t('history.toast.listRecovered'))
  }

  const deleteListForever = async (entry: TrashEntry) => {
    const copy = $state.snapshot(entry) as TrashEntry
    const { ok } = await act({ type: 'trash-delete', id: entry.list._id, deletedAt: entry.deletedAt })
    if (ok)
      toast(t('history.toast.listDeleted'), 'info', {
        label: t('history.action.undo'),
        fn: () => act({ type: 'trash-put', entry: copy }),
      })
  }

  const deleteTabForever = async (entry: TrashTabEntry) => {
    const copy = $state.snapshot(entry) as TrashTabEntry
    const { ok } = await act({ type: 'tab-trash-delete', id: entry.id })
    if (ok)
      toast(t('history.toast.tabDeleted'), 'info', {
        label: t('history.action.undo'),
        fn: () => act({ type: 'tab-trash-put', entry: copy }),
      })
  }

  const clearAll = async () => {
    const trash = $state.snapshot(app.trash) as TrashEntry[]
    const tabTrash = $state.snapshot(app.tabTrash) as TrashTabEntry[]
    const { ok } = await act({ type: 'trash-clear' })
    if (ok)
      toast(t('history.toast.allDeleted'), 'info', {
        label: t('history.action.undo'),
        fn: () => act({ type: 'trash-put-all', trash, tabTrash }),
      })
  }
</script>

{#snippet favicon(tab: TabItem)}
  <span class="fav">
    {#if tab.favIconUrl}
      <img
        src={tab.favIconUrl}
        alt=""
        loading="lazy"
        onerror={e => {
          const img = e.currentTarget as HTMLImageElement
          if (img.parentElement) img.parentElement.textContent = (tab.title || tab.url).charAt(0).toUpperCase()
        }}
      />
    {:else}
      {(tab.title || tab.url).charAt(0).toUpperCase()}
    {/if}
  </span>
{/snippet}

{#snippet listActions(entry: TrashEntry)}
  <div class="actions slide">
    <button
      class="icon-btn"
      title={t('history.action.recoverList')}
      aria-label={t('history.action.recoverList')}
      onclick={e => (e.stopPropagation(), recover(entry))}
    >
      <Icon name="restore" size={15} />
    </button>
    <button
      class="icon-btn del"
      title={t('history.action.deletePermanently')}
      aria-label={t('history.action.deletePermanently')}
      onclick={e => (e.stopPropagation(), deleteListForever(entry))}
    >
      <Icon name="trash" size={15} />
    </button>
  </div>
{/snippet}

{#snippet snapshotTab(entry: TrashEntry, tab: TabItem, index: number)}
  <div class="tab-entry snapshot-tab">
    <button class="tab" title={tab.url} onclick={() => openTab(tab.url)}>
      {@render favicon(tab)}
      <span class="tab-title">{tab.title || tab.url}</span>
      <span class="tab-domain">{domain(tab.url)}</span>
    </button>
    <div class="actions slide">
      <button
        class="icon-btn"
        title={t('history.action.recoverTab')}
        aria-label={t('history.action.recoverTab')}
        onclick={() => recover(entry, index)}
      >
        <Icon name="restore" size={15} />
      </button>
    </div>
  </div>
{/snippet}

{#snippet tabsPreview(entry: TrashEntry)}
  <div class="tab-list">
    {#each entry.list.tabs as tab, i (i)}
      {@render snapshotTab(entry, tab, i)}
    {/each}
  </div>
{/snippet}

<div class="page">
  <div class="page-head">
    <h1>{t('history.heading')}</h1>
    {#if feed.length > 0}
      <button class="btn danger" onclick={clearAll}>
        <Icon name="trash" size={13} /> {t('history.action.deleteAll')}
      </button>
    {/if}
  </div>

  {#if feed.length === 0}
    {#if app.opts.trashRetention === 'immediately'}
      <p class="empty">{t('history.empty.immediately')}</p>
    {:else}
      <p class="empty">{t('history.empty.default')}</p>
    {/if}
  {:else}
    <div class="card">
      {#each visible as item (item.kind === 'list' ? `list:${item.entry.list._id}:${item.entry.deletedAt}` : `group:${item.listId}`)}
        {#if item.kind === 'list'}
          {@const entry = item.entry}
          {@const key = entry.list._id + entry.deletedAt}
          <div class="entry">
            {#if entry.list.title}
              <div
                class="row"
                role="button"
                tabindex="0"
                onclick={() => toggle(key)}
                onkeydown={e => e.key === 'Enter' && toggle(key)}
              >
                <span class="chevron" class:open={!collapsed[key]}><Icon name="chevron" size={14} /></span>
                <div class="label">{entry.list.title}</div>
                <span class="deleted-when">{timeAgo(entry.deletedAt)}</span>
                {@render listActions(entry)}
              </div>
              {#if !collapsed[key]}
                {@render tabsPreview(entry)}
              {/if}
            {:else}
              <!-- untitled: no header row — tabs start at the top, chevron in a
                   slim left column, timestamp anchored to the first line -->
              <div class="merged">
                <button
                  class="chev-col"
                  aria-label={t('history.action.expandCollapse')}
                  onclick={() => toggle(key)}
                >
                  <span class="chevron" class:open={!collapsed[key]}><Icon name="chevron" size={14} /></span>
                </button>
                <div class="merged-tabs">
                  {#if collapsed[key]}
                    <button class="tab summary" onclick={() => toggle(key)}>
                      {t('history.tabCount', { n: entry.list.tabs.length })}
                    </button>
                  {:else}
                    {#each entry.list.tabs as tab, i (i)}
                      {@render snapshotTab(entry, tab, i)}
                    {/each}
                  {/if}
                </div>
                <div class="merged-meta">
                  <span class="deleted-when">{timeAgo(entry.deletedAt)}</span>
                  {@render listActions(entry)}
                </div>
              </div>
            {/if}
          </div>
        {:else}
          {@const key = `group:${item.listId}`}
          {@const title = item.entries.find(entry => entry.listTitle)?.listTitle || t('history.untitled')}
          <div class="entry tab-group">
            <div
              class="row"
              role="button"
              tabindex="0"
              onclick={() => toggle(key)}
              onkeydown={e => e.key === 'Enter' && toggle(key)}
            >
              <span class="chevron" class:open={!collapsed[key]}><Icon name="chevron" size={14} /></span>
              <div class="label">{title}</div>
              <span class="deleted-when">{timeAgo(item.deletedAt)}</span>
              <div class="actions slide">
                <button
                  class="icon-btn"
                  title={t('history.action.recoverList')}
                  aria-label={t('history.action.recoverList')}
                  onclick={e => (e.stopPropagation(), recoverGroup(item.listId))}
                >
                  <Icon name="restore" size={15} />
                </button>
              </div>
            </div>
            {#if !collapsed[key]}
              <div class="tab-list">
                {#each item.entries as entry (entry.id)}
                  <div class="tab-entry">
                    <button
                      class="tab"
                      title={t('history.tabTooltip', {
                        url: entry.tab.url,
                        list: entry.listTitle || t('history.untitled'),
                        when: timeAgo(entry.deletedAt),
                      })}
                      onclick={() => openTab(entry.tab.url)}
                    >
                      {@render favicon(entry.tab)}
                      <span class="tab-title">{entry.tab.title || entry.tab.url}</span>
                      <span class="tab-domain">{domain(entry.tab.url)}</span>
                    </button>
                    <span class="deleted-when">{timeAgo(entry.deletedAt)}</span>
                    <div class="actions slide">
                      <button
                        class="icon-btn"
                        title={t('history.action.recoverTab')}
                        aria-label={t('history.action.recoverTab')}
                        onclick={() => recoverTab(entry.id)}
                      >
                        <Icon name="restore" size={15} />
                      </button>
                      <button
                        class="icon-btn del"
                        title={t('history.action.deletePermanently')}
                        aria-label={t('history.action.deletePermanently')}
                        onclick={() => deleteTabForever(entry)}
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    </div>
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      {/each}
    </div>
    {#if feed.length > CAP && !showAll}
      <button class="see-all" onclick={() => (showAll = true)}>{t('history.seeAll', { n: feed.length })}</button>
    {/if}
    <p class="note">{retentionNote}</p>
  {/if}
</div>

<style>
  .page {
    max-width: 640px;
    margin: 0 auto;
    padding: 18px 24px 80px;
  }

  .page-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 0 0 18px;
  }

  h1 {
    font-size: 20px;
    margin: 0;
    letter-spacing: -0.01em;
  }

  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 4px 16px;
  }

  .entry {
    border-bottom: 1px solid var(--border);
  }

  .entry:last-child {
    border-bottom: none;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 0;
    width: 100%;
    text-align: left;
    cursor: pointer;
  }

  .tab-entry {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 3px 0;
  }

  /* untitled deleted lists: chevron column + tabs + top-right meta, no header row */
  .merged {
    display: flex;
    align-items: flex-start;
    gap: 4px;
    padding: 5px 0;
  }

  .chev-col {
    flex-shrink: 0;
    width: 22px;
    height: 27px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }

  .merged-tabs {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .merged-tabs .tab {
    width: 100%;
  }

  .tab.summary {
    color: var(--text-2);
    font-weight: 500;
  }

  .merged-meta {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 4px;
    height: 27px;
  }

  .tab-entry .tab {
    flex: 1;
    min-width: 0;
  }

  .deleted-when {
    flex-shrink: 0;
    font-size: 12px;
    color: var(--text-3);
    white-space: nowrap;
  }

  /* actions slide in on hover; at rest the row text extends into their space */
  .actions.slide {
    max-width: 0;
    opacity: 0;
    overflow: hidden;
    transition: max-width 0.18s ease, opacity 0.15s ease;
  }

  .entry:hover .actions.slide,
  .actions.slide:focus-within {
    max-width: 64px;
    opacity: 1;
  }

  .chevron {
    display: inline-flex;
    color: var(--text-3);
    flex-shrink: 0;
  }

  .chevron :global(svg) {
    transition: transform 0.15s ease;
    transform: rotate(-90deg);
  }

  .chevron.open :global(svg) {
    transform: rotate(0deg);
  }

  .fav {
    width: 16px;
    height: 16px;
    border-radius: 3px;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--surface-2);
    color: var(--text-3);
    font-size: 10px;
    font-weight: 600;
    overflow: hidden;
  }

  .fav img {
    width: 16px;
    height: 16px;
    border-radius: 3px;
  }

  .label {
    flex: 1;
    min-width: 0;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }

  .actions .del:hover {
    color: var(--danger);
  }

  .tab-list {
    display: flex;
    flex-direction: column;
    padding: 0 0 10px 24px;
  }

  .tab {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 5px 8px;
    border-radius: 6px;
    text-align: left;
    min-width: 0;
    cursor: pointer;
  }

  .tab:hover {
    background: var(--surface-hover);
  }

  :global([data-theme='dark']) .tab:hover {
    background: var(--surface-2);
  }

  .tab-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tab-domain {
    flex-shrink: 1;
    min-width: 60px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    color: var(--text-3);
  }

  .see-all {
    display: block;
    margin: 8px auto 0;
    padding: 5px 14px;
    border-radius: var(--radius-sm);
    color: var(--accent);
    font-size: 12.5px;
    font-weight: 600;
  }

  .see-all:hover {
    background: var(--accent-soft);
  }

  .empty,
  .note {
    color: var(--text-3);
    font-size: 13px;
    margin: 4px 2px;
  }

  .note {
    margin-top: 10px;
    text-align: center;
  }

  @media (max-width: 600px) {
    .page {
      padding: 16px 14px 60px;
    }

    .page-head {
      flex-wrap: wrap;
      margin-bottom: 14px;
    }

    .page-head > .btn {
      margin-left: auto;
    }

    .card {
      padding: 4px 12px;
    }

    .row {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas:
        'chev label actions'
        'chev when actions';
      align-items: center;
      column-gap: 8px;
      row-gap: 1px;
      padding: 9px 0;
    }

    .row > .chevron {
      grid-area: chev;
    }

    .row > .label {
      grid-area: label;
      align-self: end;
    }

    .row > .deleted-when {
      grid-area: when;
      align-self: start;
      font-size: 11.5px;
    }

    .row > .actions {
      grid-area: actions;
    }

    .tab-list {
      padding-left: 12px;
    }

    .tab-domain {
      display: none;
    }

    .merged-meta {
      flex-direction: column-reverse;
      align-items: flex-end;
      justify-content: center;
      height: auto;
      gap: 2px;
    }
  }

  @media (hover: none), (pointer: coarse) {
    .actions.slide,
    .entry:hover .actions.slide {
      max-width: 88px;
      opacity: 1;
    }

    .icon-btn {
      width: 40px;
      height: 40px;
    }

    .chev-col {
      width: 36px;
      height: 40px;
    }

    .tab {
      min-height: 40px;
      padding: 6px 8px;
    }

    .row {
      min-height: 44px;
    }

    .see-all {
      min-height: 40px;
    }
  }
</style>
