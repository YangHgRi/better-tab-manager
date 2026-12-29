<script lang="ts">
  import { openFileAccessSettings } from '../core/file-urls'
  import { send } from '../core/messages'
  import { isMobile } from '../core/platform'
  import { errorText } from '../i18n/errors.svelte'
  import Picker from './Picker.svelte'
  import { applyLocale, t } from '../i18n/i18n.svelte'
  import Icon from '../ui/Icon.svelte'
  import { app, applyTheme, initState } from '../ui/state.svelte'

  initState()

  $effect(() => {
    if (app.loaded) {
      applyTheme(app.opts.theme)
      applyLocale(app.opts.locale)
    }
  })

  const recent = $derived(app.lists.slice(0, 6))
  let page = $state<'home' | 'tabs' | 'lists'>('home')
  let grouped = $state(false)
  let error = $state('')
  let busy = $state(false)
  let height = $state(0)

  const sizeSheet = () => {
    // Reserve the host's native header. Don't base the requested height on the
    // popup viewport itself: the browser sizes that viewport from our content.
    height = Math.round(screen.availHeight * 0.85) - 56
  }
  if (isMobile) sizeSheet()

  $effect(() => {
    if (isMobile && page === 'home') {
      chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
        grouped = tab?.groupId >= 0
      }).catch(e => error = errorText(e))
    }
  })

  const run = async (action: () => Promise<void>) => {
    if (busy) return
    error = ''
    busy = true
    try {
      await action()
    } catch (e) {
      error = errorText(e)
    } finally {
      busy = false
    }
  }

  const quickStore = (group: boolean) => run(async () => {
    if (await send<number>({ type: 'store-current', group })) window.close()
    else error = t('lists.empty.nothingToStore')
  })

  const store = async (which: 'all' | 'selected') => {
    await send({ type: 'store-tabs', which })
    window.close()
  }

  // file:// tabs held back for lack of file-URL access; the popup stays open to explain
  let blockedFiles = $state(0)

  const restore = async (id: string) => {
    const result = await send<{ blockedFiles?: number }>({ type: 'restore-list', id })
    if (result?.blockedFiles) {
      blockedFiles = result.blockedFiles
      return
    }
    window.close()
  }

  const fixFileAccess = async () => {
    await openFileAccessSettings()
    window.close()
  }

  const openLists = async () => {
    await send({ type: 'open-lists' })
    window.close()
  }

  const hostOf = (url: string) => {
    try {
      return new URL(url).hostname.replace(/^www\./, '')
    } catch {
      return url
    }
  }

  /**
   * What to show as a recent list's main label. Titled lists show their title;
   * untitled ones (the common "save selected" case) preview the actual sites
   * instead of a bare "N tabs" — the single-tab title, or the deduped hosts.
   */
  const listLabel = (list: (typeof recent)[number]) => {
    if (list.title) return list.title
    const tabs = list.tabs
    if (tabs.length === 0) return t('popup.tabCount', { n: 0 })
    if (tabs.length === 1) return tabs[0].title?.trim() || hostOf(tabs[0].url)
    return [...new Set(tabs.map(x => hostOf(x.url)))].join(', ')
  }

  /** Full tab list for the hover tooltip. */
  const listTooltip = (list: (typeof recent)[number]) =>
    list.tabs.map(tb => tb.title?.trim() || tb.url).join('\n')
</script>

<svelte:window onresize={isMobile ? sizeSheet : undefined} />

{#snippet home()}
  <div class="actions">
    {#if isMobile}
      <button class="action" onclick={() => quickStore(false)}>
        <Icon name="download" size={17} />{t('popup.storeCurrent')}
      </button>
      {#if grouped}
        <button class="action" onclick={() => quickStore(true)}>
          <Icon name="layers" size={17} />{t('menu.storeGroup')}
        </button>
      {/if}
      <button class="action" onclick={() => page = 'tabs'}>
        <Icon name="archive" size={17} />{t('menu.storeTabs')}
        <span class="next"><Icon name="chevron" /></span>
      </button>
      {#if app.lists.length}
        <button class="action" onclick={() => page = 'lists'}>
          <Icon name="copy" size={17} />{t('menu.toList')}
          <span class="next"><Icon name="chevron" /></span>
        </button>
      {/if}
    {:else}
      <button class="action" onclick={() => store('all')}>
        <Icon name="archive" size={17} />
        <span>{t('popup.storeAll')}</span>
      </button>
      <button class="action" onclick={() => store('selected')}>
        <Icon name="download" size={17} />
        <span>{t('popup.storeSelected')}</span>
      </button>
    {/if}
  </div>

  {#if blockedFiles}
    <div class="notice">
      <span>{t('files.blocked', { n: blockedFiles })}</span>
      <button class="notice-btn" onclick={fixFileAccess}>{t('files.openSettings')}</button>
    </div>
  {/if}

  {#if recent.length > 0}
    <div class="section-label">{t('popup.recentLists')}</div>
    <div class="recent">
      {#each recent as list (list._id)}
        <button class="recent-item" title={isMobile ? undefined : listTooltip(list)} onclick={() => run(() => restore(list._id))}>
          <span class="recent-title">{listLabel(list)}</span>
          <span class="slot">
            <span class="recent-count">{t('popup.tabCount', { n: list.tabs.length })}</span>
            <span class="restore-icon"><Icon name="restore" size={14} /></span>
          </span>
        </button>
      {/each}
    </div>
  {:else if app.loaded}
    <div class="empty">{t('popup.empty')}</div>
  {/if}

{/snippet}

<main class:mobile={isMobile} style:height={isMobile ? `${height}px` : undefined} aria-busy={busy}>
  {#if page !== 'home'}
    <Picker mode={page} {listLabel} back={() => page = 'home'} />
  {:else}
    <div class="home" inert={busy}>{@render home()}</div>
    {#if error}<div class="error" role="alert">{error}</div>{/if}
    <button class="footer" disabled={busy} onclick={() => run(openLists)}>
      <Icon name="layers" size={15} />
      <span>{t('popup.openApp')}</span>
    </button>
  {/if}
</main>

<style>
  main {
    width: 300px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .home { display: contents; }
  main.mobile {
    width: 100%;
    max-height: 100dvh;
    overflow: hidden;
  }
  .mobile .home {
    display: flex;
    flex-direction: column;
    gap: 6px;
    overflow-y: auto;
    flex: 1;
  }
  .mobile .action, .mobile .recent-item, .mobile .footer {
    min-height: 48px;
    flex-shrink: 0;
  }
  .next { margin-left: auto; display: flex; transform: rotate(-90deg); }
  .mobile .slot { display: flex; gap: 8px; }
  .mobile .slot .restore-icon, .mobile .recent-item:hover .recent-count { visibility: visible; }
  .error { color: var(--danger); overflow-wrap: anywhere; }
  .actions {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .action {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 10px;
    border-radius: var(--radius-sm);
    font-weight: 500;
    text-align: left;
  }

  .action:hover {
    background: var(--accent-soft);
    color: var(--accent);
  }

  .section-label {
    margin: 8px 10px 2px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-3);
  }

  .recent {
    display: flex;
    flex-direction: column;
  }

  .recent-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    text-align: left;
    min-width: 0;
  }

  .recent-item:hover {
    background: var(--surface-hover);
  }

  :global([data-theme='dark']) .recent-item:hover {
    background: var(--surface-2);
  }

  .recent-title {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .recent-count {
    flex-shrink: 0;
    font-size: 12px;
    color: var(--text-3);
    white-space: nowrap;
  }

  /* time and restore icon share one grid cell so swapping them on hover can't shift layout */
  .slot {
    display: grid;
    justify-items: end;
    align-items: center;
    flex-shrink: 0;
  }

  .slot > * {
    grid-area: 1 / 1;
  }

  .restore-icon {
    display: inline-flex;
    visibility: hidden;
    color: var(--accent);
  }

  .recent-item:hover .restore-icon {
    visibility: visible;
  }

  .recent-item:hover .recent-count {
    visibility: hidden;
  }

  .notice {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 4px 2px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--accent-soft);
    color: var(--text);
    font-size: 12.5px;
    line-height: 1.4;
  }

  .notice-btn {
    align-self: flex-start;
    padding: 4px 10px;
    border-radius: 6px;
    background: var(--accent);
    color: #fff;
    font-weight: 600;
    font-size: 12px;
  }

  .empty {
    padding: 14px 10px;
    color: var(--text-3);
    text-align: center;
  }

  .footer {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    margin-top: 4px;
    padding: 9px;
    border-top: 1px solid var(--border);
    color: var(--text-2);
    font-weight: 500;
  }

  .footer:hover {
    color: var(--accent);
  }
</style>
