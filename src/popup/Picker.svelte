<script lang="ts">
  import { onMount } from 'svelte'
  import { send } from '../core/messages'
  import { canStore, normalWindows } from '../core/store-targets'
  import type { TabList } from '../core/types'
  import { errorText } from '../i18n/errors.svelte'
  import { t } from '../i18n/i18n.svelte'
  import { colorOf, GROUP_COLORS } from '../ui/colors'
  import Icon from '../ui/Icon.svelte'
  import { app } from '../ui/state.svelte'

  let { mode, back, listLabel }: {
    mode: 'tabs' | 'lists'
    back: () => void
    listLabel: (list: TabList) => string
  } = $props()

  type Tab = chrome.tabs.Tab & { id: number; url: string }
  let tabs = $state.raw<chrome.tabs.Tab[]>([])
  let groups = $state.raw(new Map<number, chrome.tabGroups.TabGroup>())
  let multiWindow = $state(false)
  let busy = $state(true)
  let error = $state('')
  let search = $state('')
  let expanded = $state(false)
  let destination = $state('')
  let selection = $state.raw<Set<number> | null>(null)
  const active = $derived(tabs.find(tab => tab.active))
  const available = $derived(tabs.filter((tab): tab is Tab => tab.id != null && canStore(tab, app.opts)))
  const query = $derived(search.trim().toLowerCase())
  const results = $derived(query ? available.filter(tab =>
    tab.title?.toLowerCase().includes(query) || tab.url.toLowerCase().includes(query)) : available)
  const chosen = $derived(selection ? results.filter(tab => selection?.has(tab.id)) : results)
  const allSelected = $derived(selection && results.length && chosen.length === results.length)
  const lists = $derived(query ? app.lists.filter(list => listLabel(list).toLowerCase().includes(query)) : app.lists)
  const ranges = $derived.by(() => {
    const index = active?.index
    if (!expanded || index == null) return []
    const left = results.filter(tab => tab.index < index)
    const right = results.filter(tab => tab.index > index)
    return [
      { label: 'menu.left', tabs: left },
      { label: 'menu.right', tabs: right },
      { label: 'menu.bothSides', tabs: [...left, ...right] },
    ]
  })

  const refresh = async () => {
    tabs = await chrome.tabs.query({ currentWindow: true })
    if (mode !== 'tabs' || !active) return
    const windowId = active.windowId
    if (typeof chrome.windows?.getAll === 'function') {
      const windows = await normalWindows().catch(() => [])
      multiWindow = windows.length > 1 && windows.some(win => win.id === windowId)
    }
    if (chrome.tabGroups?.query && tabs.some(tab => tab.groupId >= 0)) {
      const info = await chrome.tabGroups.query({ windowId }).catch(() => [])
      groups = new Map(info.map(group => [group.id, group]))
    }
  }

  const store = async (targets: Tab[], listId?: string, allWindows = false) => {
    if (busy || !active) return
    busy = true
    error = ''
    try {
      const windowId = active.windowId
      const count = await send<number>(allWindows ? { type: 'store-normal-windows', windowId }
        : { type: 'store-picked', windowId, ids: targets.map(tab => tab.id), listId })
      if (!count) error = t('lists.empty.nothingToStore')
      else if (listId) return window.close()
      else {
        selection = null
        expanded = false
      }
      await refresh()
      if (!available.length && count) back()
    } catch (e) {
      error = errorText(e)
    } finally {
      busy = false
    }
  }

  const toggle = (tab: Tab) => {
    if (!selection) return store([tab])
    const next = new Set(selection)
    if (!next.delete(tab.id)) next.add(tab.id)
    selection = next
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let startX = 0
  let startY = 0
  let suppressClick = false
  const cancelPress = () => clearTimeout(timer)
  const press = (e: PointerEvent, id: number) => {
    cancelPress()
    suppressClick = false
    if (!e.isPrimary || e.button !== 0) return
    startX = e.clientX
    startY = e.clientY
    timer = setTimeout(() => {
      suppressClick = true
      expanded = false
      selection ??= new Set([id])
    }, 300)
  }
  const move = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 8) cancelPress()
  }
  onMount(() => {
    refresh().catch(e => error = errorText(e)).finally(() => busy = false)
    return cancelPress
  })
</script>

<header>
  {#if selection}
    <button onclick={() => selection = null}>{t('popup.cancel')}</button>
    <strong>{t('card.selectedCount', { n: chosen.length })}</strong>
  {:else}
    <button class="back" aria-label={t('popup.back')} onclick={back}><Icon name="chevron" /></button>
    <strong>{t(mode === 'tabs' ? 'menu.storeTabs' : 'menu.toList')}</strong>
  {/if}
  {#if mode === 'tabs'}
    <button disabled={busy || !results.length} onclick={() => {
      expanded = false
      selection = new Set(allSelected ? [] : results.map(tab => tab.id))
    }}>{t(allSelected ? 'popup.clearSelection' : 'popup.selectAll')}</button>
  {/if}
</header>
<label class="search">
  <Icon name="search" />
  <input type="search" bind:value={search} oninput={() => { expanded = false; destination = '' }}
    placeholder={t(mode === 'tabs' ? 'nav.searchPlaceholder' : 'popup.searchLists')} />
</label>
{#if error}<div role="alert">{error}</div>{/if}
<div class="rows" aria-busy={busy} inert={busy}>
  {#if mode === 'lists'}
    {#each lists as list (list._id)}
      <button class="row" aria-expanded={destination === list._id}
        onclick={() => destination = destination === list._id ? '' : list._id}>
        {#if list.color}<i style:background={colorOf(list.color)}></i>{/if}
        <span class="title">{listLabel(list)}</span>
        <small>{t('popup.tabCount', { n: list.tabs.length })}</small>
        <Icon name="chevron" />
      </button>
      {#if destination === list._id}
        <div class="append">
          <button disabled={!available.some(tab => tab.active)} onclick={() => store(available.filter(tab => tab.active), list._id)}>{t('popup.storeCurrent')}</button>
          <button disabled={!available.length} onclick={() => store(available, list._id)}>{t('popup.storeAll')}</button>
        </div>
      {/if}
    {:else}
      <p>{t('popup.noMatches')}</p>
    {/each}
  {:else}
    {#each results as tab (tab.id)}
      {@const group = groups.get(tab.groupId)}
      {@const checked = selection?.has(tab.id)}
      <button class="row tab" aria-pressed={checked} class:selected={checked}
        onpointerdown={e => press(e, tab.id)} onpointermove={move} onpointercancel={cancelPress}
        onpointerleave={cancelPress} onpointerup={cancelPress} oncontextmenu={e => e.preventDefault()}
        onclick={e => { if (!suppressClick || !e.detail) toggle(tab) }}>
        {#if selection}<span class="box">{#if checked}<Icon name="check" size={14} />{/if}</span>{/if}
        {#if !app.opts.hideFavicon}
          <span class="favicon">{(tab.title || tab.url)[0].toUpperCase()}
            {#if tab.favIconUrl}
              <img src={tab.favIconUrl} alt="" draggable="false" onerror={e => e.currentTarget.setAttribute('hidden', '')} />
            {/if}
          </span>
        {/if}
        {#if group}<i title={group.title} style:background={GROUP_COLORS[group.color]}></i>{/if}
        <span class="title">
          {app.opts.itemDisplay === 'url' ? tab.url : tab.title || tab.url}
          {#if app.opts.itemDisplay === 'title-and-url'}
            <small>{query && tab.url.toLowerCase().includes(query) ? tab.url : new URL(tab.url).hostname || tab.url}</small>
          {/if}
        </span>
        {#if tab.active}<small class="current">{t('popup.current')}</small>{/if}
      </button>
    {:else}
      {#if !busy && !error}<p>{t(query ? 'popup.noMatches' : 'lists.empty.nothingToStore')}</p>{/if}
    {/each}
  {/if}
</div>
{#if mode === 'tabs'}
  {#if expanded}
    <div class="ranges">
      {#if multiWindow && !query}
        <button class="row" disabled={busy} onclick={() => store([], undefined, true)}>{t('menu.allInAllWindows')}</button>
      {/if}
      {#each ranges as range}
        <button class="row" disabled={busy || !range.tabs.length} onclick={() => store(range.tabs)}>
          {t(range.label)}<small>{t('popup.tabCount', { n: range.tabs.length })}</small>
        </button>
      {/each}
    </div>
  {/if}
  <footer>
    <button disabled={busy || !chosen.length} onclick={() => store(chosen)}>
      {selection ? t('popup.storeSelected') : query ? t('popup.matches', { n: chosen.length }) : t('popup.storeAll')}
    </button>
    {#if !selection}
      <button class="arrow" aria-label={t('popup.ranges')} aria-expanded={expanded} disabled={busy}
        onclick={() => expanded = !expanded}><Icon name="chevron" /></button>
    {/if}
  </footer>
{/if}

<style>
  header, .search, .row, footer, .append { display: flex; align-items: center; gap: 10px; }
  header { justify-content: space-between; }
  header strong { flex: 1; }
  button { min-height: 44px; color: var(--accent); padding: 0 8px; }
  button:disabled { opacity: .45; }
  .back, .arrow { display: grid; place-items: center; width: 44px; }
  .back { color: var(--text); transform: rotate(90deg); }
  .search { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 0 12px; color: var(--text-3); }
  input { flex: 1; width: 0; background: transparent; color: var(--text); border: none; min-height: 42px; }
  .rows { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
  .row { width: 100%; color: var(--text); text-align: left; border-radius: var(--radius-sm); min-height: 48px; }
  .tab { min-height: 54px; user-select: none; touch-action: pan-y; }
  .row:active, .row.selected, .row[aria-expanded=true], footer { background: var(--accent-soft); }
  .title, small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .title { flex: 1; }
  small, p { color: var(--text-3); font-size: 12px; }
  .current { color: var(--accent); }
  .favicon, .box { display: grid; place-items: center; width: 18px; height: 18px; border-radius: 4px; }
  .favicon { position: relative; background: var(--surface-2); font-size: 11px; }
  img { position: absolute; width: 100%; height: 100%; background: var(--surface); }
  i { width: 4px; height: 20px; border-radius: 3px; }
  .box { border: 1px solid var(--text-3); }
  .selected .box { background: var(--accent); border-color: var(--accent); color: white; }
  .ranges { overflow-y: auto; max-height: 45%; border-top: 1px solid var(--border); }
  .ranges button { justify-content: space-between; }
  .append { flex-wrap: wrap; justify-content: space-around; }
  footer { border-radius: var(--radius-sm); font-weight: 500; }
  footer button:first-child { flex: 1; min-height: 48px; }
  .arrow { border-left: 1px solid var(--border); }
  .arrow[aria-expanded=false] :global(svg) { transform: rotate(180deg); }
  [role=alert] { color: var(--danger); overflow-wrap: anywhere; }
</style>
