<script lang="ts">
  import { untrack } from 'svelte'
  import { flip } from 'svelte/animate'
  import { cubicOut } from 'svelte/easing'
  import { dndzone, type DndEvent } from 'svelte-dnd-action'
  import { placeTabsInGroup } from '../core/grouping'
  import type { TabItem, TabList } from '../core/types'
  import type { RemovalUndo } from '../core/messages'
  import { COLOR_NAMES, LIST_COLORS, colorOf } from '../ui/colors'
  import Icon from '../ui/Icon.svelte'
  import { app } from '../ui/state.svelte'
  import { timeAgo } from '../ui/time'
  import { toast } from '../ui/toast.svelte'
  import { act } from './actions'
  import { startAutoScroll, stopAutoScroll } from './dnd-autoscroll'
  import TabRow from './TabRow.svelte'
  import HighlightedText from '../ui/HighlightedText.svelte'
  import { filters } from './filters.svelte'
  import { canOpenFileUrls, isFileUrl } from '../core/file-urls'
  import { showFileAccessToast } from './file-access'
  import { t } from '../i18n/i18n.svelte'
  import { errorText } from '../i18n/errors.svelte'
  import { announceDrag } from '../ui/dnd'
  import { isMobile } from '../core/platform'
  import {
    type DragItem,
    beginMultiDrag,
    carriedGroup,
    clearSelection,
    drag,
    dragSourceListId,
    endMultiDrag,
    isSelected,
    remapListSelection,
    selectListIndices,
    selection,
    selectionCount,
    selectedIndices,
    snapshotSelected,
    tabDnd,
    trackDragSelection,
  } from '../ui/selection.svelte'

  let { list, canDrag = false }: { list: TabList; canDrag?: boolean } = $props()
  const searchQuery = $derived(filters.query.trim().toLowerCase())

  interface TabDndItem {
    id: string
    tab: TabItem
  }
  const tabLabel = (item: TabDndItem) => item.tab.title || item.tab.url

  let tabItems = $state<TabDndItem[]>([])
  let draggingTabs = $state(false)
  let tabsEl: HTMLElement | undefined = $state()

  /**
   * Expand/collapse: the wrapper's height grows or shrinks while the rows stay
   * pinned to its bottom edge (flex-end, overflow hidden), so they slide up
   * under the header on collapse and down out from under it on expand. The
   * header itself never moves or resizes; cards below just reflow.
   */
  const tuck = (node: HTMLElement, { duration = 180 }: { duration?: number } = {}) => {
    const h = node.offsetHeight
    return {
      duration,
      easing: cubicOut,
      css: (t: number) =>
        `height: ${t * h}px; overflow: hidden; display: flex; flex-direction: column; justify-content: flex-end; opacity: ${0.2 + 0.8 * t};`,
    }
  }

  $effect(() => {
    const items = list.tabs.map((tab, i) => ({ id: `${list._id}:${i}:${tab.url}`, tab }))
    // Not reactive on draggingTabs: finishing a drag must keep the library's
    // final order (and the selection remapped onto it) until storage catches up.
    if (!untrack(() => draggingTabs)) tabItems = items
  })

  /** Build the dnd item id the same way the render effect does. */
  const dndId = (listId: string, index: number, url: string) => `${listId}:${index}:${url}`
  /** Parse the tab index out of a dnd item id (`${listId}:${index}:${url}`). */
  const idIndex = (id: string) => parseInt(id.slice(list._id.length + 1), 10)

  // Only the list the dragged tab is over gets the dashed drop outline. The
  // library's own dropTargetStyle outlines every tab zone at once, and with the
  // bridged (44px-taller) zones those outlines overlapped into dotted boxes
  // running down the whole page.
  let dropHere = $state(false)

  // A drag can legitimately change a list's size (rows dropped into or out of
  // it). Remember the commit so the stale-index guard below doesn't clear the
  // selection we just remapped onto the final row positions.
  let dragLenGuard: { from: number; to: number } | null = null
  const guardDragLength = (to: number) => {
    const from = list.tabs.length
    if (to !== from) dragLenGuard = { from, to }
  }

  const onConsider = (e: CustomEvent<DndEvent<TabDndItem>>) => {
    announceDrag(e.detail, tabLabel, list.title || t('dnd.tabs'))
    const info = e.detail.info
    let items = e.detail.items
    const trigger = info?.trigger
    if (trigger === 'dragStarted' || trigger === 'draggedEntered' || trigger === 'draggedOverIndex') dropHere = true
    else if (trigger === 'draggedLeft' || trigger === 'dragEnteredAnother' || trigger === 'draggedLeftAll') dropHere = false
    // A drag starting on a selected row (with >1 selected) becomes a group move:
    // the *other* selected rows collapse out of the drag now and ride along as a
    // buffer, so the drag stays as smooth as a single item (svelte-dnd-action's
    // documented multi-drag approach).
    if (info?.trigger === 'dragStarted' && info.id.startsWith(list._id + ':')) {
      if (tabDnd.touch) trackDragSelection((listId, index, tab) => dndId(listId, index, tab.url))
      const grabbed = idIndex(info.id)
      if (isSelected(list._id, grabbed) && selectionCount() > 1) {
        // The whole selection, in final order: this list's selected rows by their
        // original position (including the grabbed one), then any selected rows in
        // other lists. On drop this group replaces the grabbed row.
        const group: DragItem[] = []
        for (const i of selectedIndices(list._id)) {
          const tab = $state.snapshot(list.tabs[i]) as TabItem
          group.push({ id: dndId(list._id, i, tab.url), tab, listId: list._id, index: i })
        }
        for (const l of app.lists) {
          if (l._id === list._id) continue
          for (const i of selectedIndices(l._id)) {
            const tab = $state.snapshot(l.tabs[i]) as TabItem
            group.push({ id: dndId(l._id, i, tab.url), tab, listId: l._id, index: i })
          }
        }
        // collapse this list's *other* selected rows out of the drag (the grabbed
        // one stays as the thing being dragged); they resize away instantly
        const collapse = new Set(group.filter(g => g.listId === list._id && g.index !== grabbed).map(g => g.id))
        items = items.filter(it => !collapse.has(it.id))
        beginMultiDrag(group, list._id, info.id)
      } else {
        endMultiDrag()
      }
      // svelte-dnd-action locks the source zone's height at drag start (inline
      // min-height) so it can't shrink. Clear it once here so the list resizes to
      // its rows as they move out; the CSS min-height keeps a one-row floor. With
      // instant reordering (flipDurationMs 0) the live drop detection re-reads the
      // new positions immediately, so this no longer makes detection sticky.
      if (tabsEl) tabsEl.style.minHeight = ''
    }
    draggingTabs = true
    tabDnd.dragging = true
    startAutoScroll()
    tabItems = items
  }

  const onFinalize = (e: CustomEvent<DndEvent<TabDndItem>>) => {
    announceDrag(e.detail, tabLabel, list.title || t('dnd.tabs'))
    const items = e.detail.items
    dropHere = false
    draggingTabs = false
    tabDnd.dragging = false
    stopAutoScroll()

    if (drag.active) {
      const grabbedId = e.detail.info?.id
      const gotDragged = !!grabbedId && items.some(it => it.id === grabbedId)
      if (gotDragged) finishMultiDrag(items, grabbedId!)
      else {
        // the source list the group left: persist what remains (its other selected
        // rows were already collapsed out during the drag)
        tabItems = items
        if (tabDnd.touch) {
          guardDragLength(items.length)
          remapListSelection(list._id, items)
        }
        act({ type: 'list-update', id: list._id, patch: { tabs: items.map(i => i.tab) } })
      }
      return
    }

    tabItems = items
    if (tabDnd.touch) {
      guardDragLength(items.length)
      remapListSelection(list._id, items)
    } else clearSelection()
    act({ type: 'list-update', id: list._id, patch: { tabs: items.map(i => i.tab) } })
  }

  /** Drop target of a group move: drop the whole selection in at the release point, in order. */
  const finishMultiDrag = (items: TabDndItem[], grabbedId: string) => {
    const group = carriedGroup()
    const srcId = dragSourceListId()
    // Replace the grabbed row with the full ordered group at the drop position.
    // The destination may itself hold selected rows that are already part of the
    // group, so take every group row out of `items` before inserting the group
    // once (otherwise those rows would be duplicated).
    const p = items.findIndex(it => it.id === grabbedId)
    const groupIds = new Set(group.map(g => g.id))
    const removedBefore = items.slice(0, p).filter(it => groupIds.has(it.id)).length
    const base = items.filter(it => !groupIds.has(it.id))
    const insertAt = Math.max(0, p - removedBefore)
    const merged = [
      ...base.slice(0, insertAt),
      ...group.map(g => ({ id: g.id, tab: g.tab })),
      ...base.slice(insertAt),
    ]
    tabItems = merged
    if (tabDnd.touch) {
      guardDragLength(merged.length)
      selectListIndices(list._id, group.map((_, i) => insertAt + i))
    } else clearSelection()
    act({ type: 'list-update', id: list._id, patch: { tabs: merged.map(i => i.tab) } })

    // Group rows from the grabbed item's own source list are removed by that
    // card's own finalize (they were collapsed there). Rows from *other* lists
    // still need pulling out of those lists here.
    const bySource = new Map<string, number[]>()
    for (const g of group) {
      if (g.listId === srcId || g.listId === list._id) continue
      const arr = bySource.get(g.listId) ?? []
      arr.push(g.index)
      bySource.set(g.listId, arr)
    }
    for (const [lid, idxs] of bySource) {
      const src = app.lists.find(l => l._id === lid)
      if (!src) continue
      const rm = new Set(idxs)
      const newTabs = src.tabs.filter((_, i) => !rm.has(i)).map(tb => $state.snapshot(tb))
      act({ type: 'list-update', id: lid, patch: { tabs: newTabs } })
    }

    endMultiDrag()
  }

  /**
   * svelte-dnd-action hook: badge the dragged row with the count when moving a
   * group. The library positions the drag clone itself (position: fixed), so we
   * must NOT touch its `position` — the badge is absolute against that clone.
   */
  const addDragBadge = (el?: HTMLElement) => {
    if (!el) return
    const existing = el.querySelector('.drag-badge')
    if (drag.active && drag.count > 1) {
      if (!existing) {
        const b = document.createElement('span')
        b.className = 'drag-badge'
        b.textContent = String(drag.count)
        el.appendChild(b)
      }
    } else {
      existing?.remove()
    }
  }

  // --- title editing ---
  let editingTitle = $state(false)
  let titleDraft = $state('')

  const startTitleEdit = () => {
    titleDraft = list.title
    editingTitle = true
  }

  const commitTitle = () => {
    if (!editingTitle) return
    editingTitle = false
    if (titleDraft !== list.title) act({ type: 'list-update', id: list._id, patch: { title: titleDraft.trim() } })
  }

  // --- tags editing ---
  let editingTags = $state(false)
  let tagsDraft = $state('')

  const startTagsEdit = () => {
    tagsDraft = list.tags.join(', ')
    editingTags = true
    closeMenu()
  }

  const commitTags = () => {
    if (!editingTags) return
    editingTags = false
    const tags = [...new Set(tagsDraft.split(',').map(t => t.trim()).filter(Boolean))]
    act({ type: 'list-update', id: list._id, patch: { tags } })
  }

  // --- menu ---
  // hover shows the menu transiently; a click pins it open until an outside click
  let menuOpen = $state(false)
  let menuHover = $state(false)
  let menuEl: HTMLElement | undefined = $state()
  let hoverTimer: ReturnType<typeof setTimeout> | undefined

  const menuEnter = () => {
    clearTimeout(hoverTimer)
    hoverTimer = setTimeout(() => (menuHover = true), 120)
  }

  const menuLeave = () => {
    clearTimeout(hoverTimer)
    hoverTimer = setTimeout(() => (menuHover = false), 220)
  }

  const closeMenu = () => {
    menuOpen = false
    menuHover = false
    clearTimeout(hoverTimer)
  }

  const onWindowClick = (e: MouseEvent) => {
    if (menuOpen && menuEl && !menuEl.contains(e.target as Node)) menuOpen = false
  }

  const toggleExpand = () => act({ type: 'list-update', id: list._id, patch: { expand: !list.expand } })

  /** Clicking the header's empty space toggles expansion; interactive children keep their jobs. */
  const onHeaderClick = (e: MouseEvent) => {
    if ((e.target as Element).closest('button, input, .dropdown, .grip')) return
    toggleExpand()
  }
  const togglePin = () => {
    closeMenu()
    act({ type: 'list-update', id: list._id, patch: { pinned: !list.pinned } })
  }

  const setColor = (color: string) => {
    closeMenu()
    act({ type: 'list-update', id: list._id, patch: { color } })
  }

  /** Undo restores only the removed content and clears this operation's matching history entries. */
  const undoAction = (undo: RemovalUndo) => ({
    label: t('card.undo'),
    fn: () => act({ type: 'removal-undo', undo }),
  })

  const restore = async (newWindow = false, removeArg?: boolean) => {
    closeMenu()
    // explicit menu choice wins; otherwise the "Opening a list" option decides
    // (pinned lists are never auto-removed)
    const remove = removeArg ?? (app.opts.openListAction === 'open-and-remove' && !list.pinned)
    const { ok, result } = await act<{ blockedFiles: number; undo?: RemovalUndo }>({
      type: 'restore-list', id: list._id, newWindow, remove,
    })
    if (!ok) return
    // file:// tabs that couldn't open were kept in the list — explain how to fix it
    if (result?.blockedFiles) showFileAccessToast(result.blockedFiles)
    if (result?.undo) toast(t('card.toastOpenedRemoved'), 'info', undoAction(result.undo))
  }

  const removeListNow = async () => {
    closeMenu()
    // No confirm dialog: deletion shows an Undo toast and stays recoverable in History.
    // fade the card out first, then mutate — the dnd flip then closes the gap.
    // (a Svelte out: transition here would fight svelte-dnd-action's DOM)
    leaving = true
    await new Promise(r => setTimeout(r, 150))
    const { ok, result } = await act<{ undo: RemovalUndo }>({ type: 'list-remove', id: list._id })
    if (ok && result) toast(t('card.toastDeleted'), 'info', undoAction(result.undo))
    else leaving = false
  }

  const copyMarkdown = async () => {
    closeMenu()
    const escapeTitle = (s: string) => s.replace(/[\[\]]/g, m => '\\' + m)
    const lines = list.tabs.map(t => `- [${escapeTitle(t.title || t.url)}](${t.url})`)
    const text = (list.title ? `## ${list.title}\n\n` : '') + lines.join('\n') + '\n'
    await navigator.clipboard.writeText(text)
    toast(t('card.toastCopiedMarkdown'))
  }

  // the local-file row whose "can't open" explanation is showing
  let blockedId = $state<string | null>(null)
  let wobble = $state(0)

  // once the user has turned file access on (and come back), the note has done its job
  $effect(() => {
    if (!blockedId) return
    const recheck = async () => {
      if (document.visibilityState === 'visible' && (await canOpenFileUrls())) blockedId = null
    }
    window.addEventListener('focus', recheck)
    document.addEventListener('visibilitychange', recheck)
    return () => {
      window.removeEventListener('focus', recheck)
      document.removeEventListener('visibilitychange', recheck)
    }
  })

  const openTab = async (index: number, keep = false) => {
    const tab = list.tabs[index]
    if (!tab) return
    // local files need "Allow access to file URLs"; say so instead of failing silently
    // (shake the row and explain underneath it, rather than a toast far away)
    if (isFileUrl(tab.url) && !(await canOpenFileUrls())) {
      blockedId = tabItems[index]?.id ?? null
      wobble++
      return
    }
    blockedId = null
    // single tabs follow the same "Open tabs in" setting as list restores
    let createdId: number | undefined
    let createdWindowId: number | undefined
    try {
      if (app.opts.restorePosition === 'new-window') {
        const win = await chrome.windows.create({ url: tab.url, focused: app.opts.focusOpenedTab })
        createdId = win.tabs?.[0]?.id
        createdWindowId = win.id
      } else {
        const created = await chrome.tabs.create({
          url: tab.url,
          active: app.opts.focusOpenedTab,
          ...(app.opts.restorePosition === 'start' ? { index: 0 } : {}),
        })
        createdId = created.id
        createdWindowId = created.windowId
      }
    } catch (e) {
      // it didn't open, so it must not be removed from the list either
      toast(errorText(e), 'error')
      return
    }
    // a tab stored from a group goes back into that group (join it if open)
    if (tab.group && createdId != null) {
      await placeTabsInGroup([createdId], $state.snapshot(tab.group), createdWindowId)
    }
    // holding cmd/ctrl keeps the tab in the list regardless of the setting.
    // pinned lists never lose items (matches whole-list restore, which also
    // leaves pinned lists intact) — opening a single tab from one keeps it.
    if (!keep && !list.pinned && app.opts.itemClickAction === 'open-and-remove') {
      const { ok, result } = await act<{ undo: RemovalUndo }>({
        type: 'tab-remove', listId: list._id, index, url: tab.url,
      })
      if (ok && result) toast(t('card.toastOpenedRemoved'), 'info', undoAction(result.undo))
    }
  }

  const editTab = (index: number, title: string) => {
    const tabs = list.tabs.map((tb, i) =>
      i === index ? { ...$state.snapshot(tb), title } : $state.snapshot(tb),
    )
    act({ type: 'list-update', id: list._id, patch: { tabs } })
  }

  // index-based selection would go stale if this list changes size out from under
  // it, so drop the whole selection when that happens — except for the size
  // change a drag just committed after remapping its selection.
  let prevLen = -1
  $effect(() => {
    const len = list.tabs.length
    if (prevLen === -1) {
      prevLen = len
      return
    }
    if (len === prevLen) return
    const prev = prevLen
    prevLen = len
    if (dragLenGuard && dragLenGuard.from === prev && dragLenGuard.to === len) {
      dragLenGuard = null
      return
    }
    dragLenGuard = null
    if (selectedIndices(list._id).length) clearSelection()
  })

  /** Removes every selected tab (× on a selected row), with a single undo toast. */
  const removeSelected = async () => {
    const carried = snapshotSelected()
    if (!carried.length) return
    const { ok, result } = await act<{ undo: RemovalUndo }>({
      type: 'tabs-remove',
      tabs: carried.map(c => ({ listId: c.listId, index: c.index, url: c.tab.url })),
    })
    if (!ok || !result) return
    clearSelection()
    toast(t('card.removedTabs', { n: carried.length }), 'info', undoAction(result.undo))
  }

  const removeTab = async (index: number) => {
    const tab = list.tabs[index]
    if (!tab) return
    // fade the row first (same reasoning as list delete), then remove
    const id = tabItems[index]?.id
    if (id) {
      leavingTabs.add(id)
      leavingTabs = new Set(leavingTabs)
      await new Promise(r => setTimeout(r, 130))
    }
    // explicit deletion goes through the SW so the tab lands in History's tab trash
    const { ok, result } = await act<{ undo: RemovalUndo }>({
      type: 'tab-remove', listId: list._id, index, url: tab.url,
    })
    if (ok && result) toast(t('card.removedTabs', { n: 1 }), 'info', undoAction(result.undo))
    else if (id) {
      leavingTabs.delete(id)
      leavingTabs = new Set(leavingTabs)
    }
  }

  const accent = $derived(colorOf(list.color))
  let leaving = $state(false)
  let leavingTabs = $state(new Set<string>())

  /**
   * The list dndzone stays enabled, but only the grip may start a list drag:
   * this native bubble-phase listener sits between the tab rows (deeper) and
   * the zone's item element (higher), so non-grip presses never reach the
   * library's drag initiator. Tab-row drags have already been handled deeper.
   */
  const gateDragToHandle = (node: HTMLElement) => {
    const gate = (e: Event) => {
      if (!(e.target as Element).closest('.grip')) e.stopPropagation()
    }
    node.addEventListener('mousedown', gate)
    node.addEventListener('touchstart', gate)
    return {
      destroy() {
        node.removeEventListener('mousedown', gate)
        node.removeEventListener('touchstart', gate)
      },
    }
  }
</script>

<svelte:window onclick={onWindowClick} />

<section class="card" class:leaving class:touch={isMobile} style:--list-accent={accent ?? 'transparent'} use:gateDragToHandle>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <header onclick={onHeaderClick}>
    {#if canDrag}
      <!-- not a <button>: the dnd library refuses to start drags from elements
           with a .value property, which buttons have -->
      <div class="icon-btn grip" role="button" aria-label={t('card.dragToReorder')}>
        <Icon name="grip" size={14} />
      </div>
    {/if}

    <button class="icon-btn chevron" class:collapsed={!list.expand} aria-label={t('card.expandCollapse')} onclick={toggleExpand}>
      <Icon name="chevron" size={16} />
    </button>

    {#if editingTitle}
      <!-- svelte-ignore a11y_autofocus -->
      <input
        class="title-input"
        type="text"
        placeholder={t('card.titlePlaceholder')}
        autofocus
        bind:value={titleDraft}
        onblur={commitTitle}
        onkeydown={e => {
          if (e.key === 'Enter') commitTitle()
          if (e.key === 'Escape') (titleDraft = list.title), commitTitle()
        }}
      />
    {:else}
      <button class="title" class:untitled={!list.title} onclick={startTitleEdit} title={t('card.clickToRename')}>
        <span class="title-text"><HighlightedText text={list.title || t('card.untitled')} query={list.title ? searchQuery : ''} /></span>
      </button>
    {/if}

    {#if list.pinned}
      <span class="pin-badge" title={t('card.pinned')}><Icon name="pin" size={13} /></span>
    {/if}

    <span class="meta">{t('card.tabCount', { n: list.tabs.length })} · {timeAgo(list.time)}</span>

    <div class="actions" class:always={isMobile || app.opts.listActions === 'always'}>
      <button class="open-btn" title={t('card.openAllTitle')} onclick={() => restore()}>{t('card.open')}</button>
      <button
        class="icon-btn pin-btn"
        class:pinned={list.pinned}
        title={list.pinned ? t('card.unpinList') : t('card.pinList')}
        aria-label={list.pinned ? t('card.unpinList') : t('card.pinList')}
        onclick={togglePin}
      >
        <Icon name="pin" size={15} />
      </button>
      <button class="icon-btn delete-btn" title={t('card.deleteList')} aria-label={t('card.deleteList')} onclick={removeListNow}>
        <Icon name="trash" size={15} />
      </button>
      <div class="dropdown" bind:this={menuEl} onmouseenter={menuEnter} onmouseleave={menuLeave}>
        <button class="icon-btn" title={t('card.more')} onclick={() => (menuOpen = true)}>
          <Icon name="more" size={15} />
        </button>
        {#if menuOpen || menuHover}
          <div class="menu">
            <button class="menu-item" onclick={() => restore(true)}>
              <Icon name="external" size={14} /> {t('card.openInNewWindow')}
            </button>
            <button class="menu-item" onclick={() => restore(false, true)}>
              <Icon name="restore" size={14} /> {t('card.openAndRemove')}
            </button>
            <div class="menu-sep"></div>
            <button class="menu-item" onclick={togglePin}>
              <Icon name="pin" size={14} />
              {list.pinned ? t('card.unpin') : t('card.pin')}
            </button>
            <button class="menu-item" onclick={startTagsEdit}>
              <Icon name="tag" size={14} /> {t('card.editTags')}
            </button>
            <button class="menu-item" onclick={copyMarkdown}>
              <Icon name="copy" size={14} /> {t('card.copyAsMarkdown')}
            </button>
            <div class="menu-sep"></div>
            <div class="swatches">
              {#each COLOR_NAMES as name (name)}
                <button
                  class="swatch"
                  class:active={list.color === name}
                  style:background={name ? LIST_COLORS[name] : 'var(--surface-2)'}
                  title={name ? t(`color.${name}`) : t('card.noColor')}
                  aria-label={name ? t(`color.${name}`) : t('card.noColor')}
                  onclick={() => setColor(name)}
                ></button>
              {/each}
            </div>
            <div class="menu-sep"></div>
            <button class="menu-item danger" onclick={removeListNow}>
              <Icon name="trash" size={14} /> {t('card.deleteList')}
            </button>
          </div>
        {/if}
      </div>
    </div>
  </header>

  {#if editingTags}
    <div class="tags-editor">
      <Icon name="tag" size={13} />
      <!-- svelte-ignore a11y_autofocus -->
      <input
        class="tags-input"
        type="text"
        placeholder={t('card.tagsPlaceholder')}
        autofocus
        bind:value={tagsDraft}
        onblur={commitTags}
        onkeydown={e => {
          if (e.key === 'Enter') commitTags()
          if (e.key === 'Escape') (tagsDraft = list.tags.join(', ')), commitTags()
        }}
      />
    </div>
  {:else if list.tags.length > 0}
    <div class="tags">
      {#each list.tags as tag (tag)}
        <button class="tag" onclick={startTagsEdit}>{tag}</button>
      {/each}
    </div>
  {/if}

  {#if list.expand}
    <!-- rows tuck under / slide out from a header that never moves (see tuck) -->
    <div transition:tuck>
    <div
      class="tabs"
      class:bridged={tabDnd.dragging}
      class:drop-here={dropHere}
      bind:this={tabsEl}
      role="list"
      aria-label={list.title || t('dnd.tabs')}
      aria-describedby={selection.shift ? 'dnd-disabled' : 'dnd-instructions'}
      use:dndzone={{
        items: tabItems,
        type: 'tab',
        // deliberately 0 (not matched to the visual flip): keeps the library's
        // drop detection running at its fast 20ms interval instead of the ~100ms
        // one a nonzero value forces, so fast dragging doesn't clump. The library
        // strips the flip transform when it measures, so detection stays correct
        // even while the rows below animate.
        flipDurationMs: 0,
        dragDisabled: selection.shift,
        transformDraggedElement: addDragBadge,
        dropTargetStyle: {},
        autoAriaDisabled: true,
      }}
      onconsider={onConsider}
      onfinalize={onFinalize}
    >
      {#each tabItems as item, index (item.id)}
        <div class="tab-wrap" role="listitem" aria-label={tabLabel(item)} class:leaving={leavingTabs.has(item.id)} animate:flip={{ duration: 120 }}>
          <TabRow
            tab={item.tab}
            listId={list._id}
            {index}
            display={app.opts.itemDisplay}
            hideFavicon={app.opts.hideFavicon}
            removeVisible={app.opts.tabRemove}
            {searchQuery}
            onOpen={keep => openTab(index, keep)}
            onRemove={() => removeTab(index)}
            onRemoveSelection={removeSelected}
            onEdit={title => editTab(index, title)}
            blocked={blockedId === item.id}
            wobble={blockedId === item.id ? wobble : 0}
            onDismissBlocked={() => (blockedId = null)}
          />
        </div>
      {/each}
    </div>
    </div>
  {/if}
</section>

<style>
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 3px solid var(--list-accent);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 6px 10px 8px;
    transition: opacity 0.15s ease, transform 0.15s ease;
  }

  .card.leaving {
    opacity: 0;
    transform: scale(0.98);
    pointer-events: none;
  }

  /* no CSS transition on the dnd items — it corrupts svelte-dnd-action's
     position measurements during the flip animation (drop detection goes sticky) */
  .tab-wrap.leaving {
    opacity: 0;
    pointer-events: none;
  }

  header {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 36px;
    cursor: pointer;
  }

  .grip {
    cursor: grab;
    color: var(--text-3);
  }

  .chevron :global(svg) {
    transition: transform 0.15s ease;
  }

  .chevron.collapsed :global(svg) {
    transform: rotate(-90deg);
  }

  .title {
    font-weight: 600;
    font-size: 14px;
    padding: 4px 6px;
    border-radius: 6px;
    overflow: hidden;
    white-space: nowrap;
    max-width: 40%;
  }

  .title-text {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .title:hover {
    background: var(--surface-2);
  }

  /* untitled: collapsed to nothing so the meta sits where a name would be;
     hovering the card slides a ghost "Untitled" in smoothly */
  .title.untitled {
    color: var(--text-3);
    font-weight: 500;
    max-width: 0;
    padding-left: 0;
    padding-right: 0;
    opacity: 0;
    transition: max-width 0.22s ease, opacity 0.18s ease, padding 0.22s ease;
  }

  .card:hover .title.untitled,
  .title.untitled:focus-visible {
    max-width: 90px;
    padding-left: 6px;
    padding-right: 6px;
    opacity: 1;
  }

  .title-input {
    font-weight: 600;
    font-size: 14px;
    padding: 4px 6px;
    border: 1px solid var(--accent);
    border-radius: 6px;
    background: var(--surface);
    outline: none;
    width: 40%;
  }

  .pin-badge {
    display: inline-flex;
    color: var(--accent);
  }

  .meta {
    font-size: 12px;
    color: var(--text-3);
    white-space: nowrap;
  }

  .actions {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 2px;
    opacity: 0;
    transition: opacity 0.12s ease;
  }

  .card:hover .actions,
  .actions.always,
  .dropdown:has(.menu) {
    opacity: 1;
  }

  .open-btn {
    padding: 3px 10px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--accent);
  }

  .open-btn:hover {
    background: var(--accent-soft);
  }

  .delete-btn:hover {
    color: var(--danger);
  }

  .pin-btn.pinned {
    color: var(--accent);
  }

  .pin-btn:hover {
    color: var(--accent);
  }

  /* comfortable density */
  :global(.comfortable) .card {
    padding: 10px 14px 12px;
  }

  :global(.comfortable) header {
    min-height: 42px;
  }

  .dropdown {
    position: relative;
  }

  .menu {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 20;
    min-width: 210px;
    padding: 5px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
  }

  .menu-item {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 7px 10px;
    border-radius: 6px;
    text-align: left;
    color: var(--text);
  }

  .menu-item:hover {
    background: var(--surface-2);
  }

  .menu-item.danger {
    color: var(--danger);
  }

  .menu-sep {
    height: 1px;
    margin: 4px 6px;
    background: var(--border);
  }

  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 6px 10px;
  }

  .swatch {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 2px solid transparent;
    flex-shrink: 0;
  }

  .swatch.active {
    border-color: var(--text);
  }

  .swatch:hover {
    transform: scale(1.15);
  }

  .tags,
  .tags-editor {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    padding: 2px 8px 6px 34px;
  }

  .tag {
    padding: 2px 9px;
    border-radius: 999px;
    background: var(--surface-2);
    color: var(--text-2);
    font-size: 12px;
    font-weight: 500;
  }

  .tag:hover {
    background: var(--border);
  }

  .tags-editor {
    color: var(--text-3);
  }

  .tags-input {
    flex: 1;
    padding: 4px 8px;
    border: 1px solid var(--accent);
    border-radius: 6px;
    background: var(--surface);
    outline: none;
    font-size: 13px;
  }

  .tabs {
    display: flex;
    flex-direction: column;
    /* keep full height inside tuck's shrinking flex wrapper so rows slide, not squash */
    flex-shrink: 0;
    position: relative;
    padding: 2px 0;
    /* one-row floor so a list whose rows are all dragged out stays droppable */
    min-height: 34px;
    outline: none;
  }

  /*
   * While a tab is being dragged, grow each zone's hit area up and down (padding)
   * and pull it back visually (negative margin) so adjacent lists' drop zones
   * meet — no dead vertical gap where the item snaps back to its source list.
   * Left/right stays the card width, so beyond the sides still reads as "no list".
   * Only during a drag, so the header's buttons aren't covered the rest of the time.
   */
  .tabs.bridged {
    padding-top: 44px;
    padding-bottom: 44px;
    margin-top: -44px;
    margin-bottom: -44px;
  }

  /* drop outline around the visible rows only, never the bridged padding */
  .tabs.drop-here::after {
    content: '';
    position: absolute;
    inset: 0;
    border: 2px dashed var(--border);
    border-radius: 8px;
    pointer-events: none;
  }

  .tabs.bridged.drop-here::after {
    inset: 44px 0;
  }

  /* count badge on a multi-tab drag (element is created imperatively, so :global) */
  :global(.drag-badge) {
    position: absolute;
    top: -8px;
    right: -8px;
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--accent);
    color: #fff;
    font-size: 12px;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-shadow: var(--shadow);
  }

  /* Touch / hoverless: there is no hover to reveal the header actions, and an
     untitled list must still show its name. */
  .card.touch .actions {
    opacity: 1;
  }

  .card.touch .title.untitled {
    max-width: 90px;
    padding-left: 6px;
    padding-right: 6px;
    opacity: 1;
  }

  @media (hover: none), (pointer: coarse) {
    .actions {
      opacity: 1;
    }

    .title.untitled {
      max-width: 90px;
      padding-left: 6px;
      padding-right: 6px;
      opacity: 1;
    }

    .title:hover,
    .open-btn:hover,
    .menu-item:hover,
    .tag:hover,
    .icon-btn:hover {
      background: none;
    }

    .icon-btn,
    .grip,
    .chevron {
      width: 32px;
      height: 32px;
    }

    .open-btn {
      min-height: 32px;
      padding: 4px 10px;
    }

    .title {
      min-height: 32px;
    }

    .title-input,
    .tags-input {
      min-height: 40px;
      font-size: 16px;
    }

    .menu {
      max-width: calc(100vw - 24px);
    }

    .menu-item {
      min-height: 40px;
      padding: 9px 10px;
    }

    .swatch {
      width: 24px;
      height: 24px;
    }

    .tag {
      min-height: 32px;
      padding: 4px 10px;
    }
  }

  @media (max-width: 640px) {
    .card {
      padding: 6px 8px 8px;
    }

    header {
      flex-wrap: wrap;
      gap: 2px 4px;
      min-height: 40px;
    }

    .title,
    .title-input {
      order: 2;
      flex: 1 1 0;
      width: auto;
      min-width: 0;
      max-width: none;
      text-align: left;
    }

    .title.untitled {
      max-width: none;
      padding-left: 4px;
      padding-right: 4px;
      opacity: 1;
    }

    .pin-badge {
      order: 3;
    }

    .actions {
      order: 4;
      gap: 0;
      flex-shrink: 0;
    }

    .actions .icon-btn {
      width: 32px;
      height: 32px;
    }

    .open-btn {
      padding: 4px 8px;
    }

    .meta {
      order: 5;
      flex: 0 0 100%;
      padding-left: 2px;
      font-size: 11.5px;
    }

    .menu {
      min-width: 200px;
    }

    .tags,
    .tags-editor {
      padding-left: 12px;
    }

    .tags-editor {
      padding-right: 2px;
    }
  }
</style>
