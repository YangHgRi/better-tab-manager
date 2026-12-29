<script lang="ts">
  import { cubicOut } from 'svelte/easing'
  import { dndzone, type DndEvent } from 'svelte-dnd-action'
  import { t } from '../i18n/i18n.svelte'
  import { isMobile } from '../core/platform'
  import type { TabList } from '../core/types'
  import Icon from '../ui/Icon.svelte'
  import { app } from '../ui/state.svelte'
  import { toast } from '../ui/toast.svelte'
  import { announceDrag } from '../ui/dnd'
  import { act } from './actions'
  import { startAutoScroll, stopAutoScroll } from './dnd-autoscroll'
  import { filters, filtersActive } from './filters.svelte'
  import ListCard from './ListCard.svelte'

  // keep the FLIP reflow in step with the dnd library's own flip timing
  const flipMs = 150

  /**
   * Like svelte's flip, but position only. flip also scales an item whose height
   * changed (scale(1, 5) on a collapsing card), which squashed and slid the card's
   * header; a card's own size change should never animate here.
   */
  const moveOnly = (_node: Element, { from, to }: { from: DOMRect; to: DOMRect }, params: { duration?: number } = {}) => {
    const dx = from.left - to.left
    const dy = from.top - to.top
    if (!dx && !dy) return { duration: 0 }
    return { duration: params.duration ?? flipMs, easing: cubicOut, css: (_t: number, u: number) => `transform: translate(${u * dx}px, ${u * dy}px);` }
  }

  interface ListItem {
    id: string
    list: TabList
  }
  const listLabel = (item: ListItem) => item.list.title || t('card.untitled')

  const matches = (list: TabList) => {
    if (filters.tag && !list.tags.includes(filters.tag)) return false
    const q = filters.query.trim().toLowerCase()
    if (!q) return true
    if (list.title.toLowerCase().includes(q)) return true
    return list.tabs.some(t => t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q))
  }

  let dndItems = $state<ListItem[]>([])
  let dragging = $state(false)

  $effect(() => {
    const filtered = app.lists.filter(matches)
    const pinned = filtered.filter(l => l.pinned)
    const rest = filtered.filter(l => !l.pinned)
    const ordered = [...pinned, ...rest]
    if (!dragging) dndItems = ordered.map(list => ({ id: list._id, list }))
  })

  const canReorder = $derived(!filtersActive())

  const onConsider = (e: CustomEvent<DndEvent<ListItem>>) => {
    announceDrag(e.detail, listLabel, t('dnd.lists'))
    dragging = true
    startAutoScroll()
    dndItems = e.detail.items
  }

  // ── empty state ──
  let storing = $state(false)
  const storeThisWindow = async () => {
    storing = true
    try {
      const res = await act<{ stored: number }>({ type: 'store-window' })
      if (res.ok && !res.result?.stored) toast(t('lists.empty.nothingToStore'), 'info')
    } finally {
      storing = false
    }
  }
  const openShortcuts = () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })
  // just an illustration of a shortcut, in the platform's own key names
  const shortcutKeys = /Mac/i.test(navigator.platform) ? ['⌥', '⇧', 'S'] : ['Alt', 'Shift', 'S']

  const onFinalize = (e: CustomEvent<DndEvent<ListItem>>) => {
    announceDrag(e.detail, listLabel, t('dnd.lists'))
    dndItems = e.detail.items
    dragging = false
    stopAutoScroll()
    // the dropped arrangement becomes the stored order; the pinned group
    // re-floats on top of it, so within-group order is what the drag decides
    act({ type: 'lists-set-order', ids: dndItems.map(i => i.id) })
  }
</script>

<div class="page">
  <span id="dnd-instructions" hidden>{t('dnd.instructions')}</span>
  <span id="dnd-disabled" hidden>{t('dnd.disabled')}</span>
  {#if app.loaded && app.lists.length === 0}
    <div class="welcome">
      <section class="hello">
        <h1>{t('lists.empty.title')}</h1>
        <p>{t('lists.empty.lead')}</p>
        <div class="cta-row">
          <button class="cta" onclick={storeThisWindow} disabled={storing}>
            <Icon name="layers" size={16} />
            {t('lists.empty.storeNow')}
          </button>
          <span class="cta-note">{t('lists.empty.storeNowNote')}</span>
        </div>
      </section>

      <section>
        <h2 class="section-label">{t('lists.empty.waysHeading')}</h2>
        <div class="ways" class:single={isMobile}>
          <article class="way">
            <div class="scene" aria-hidden="true">
              <div class="tb">
                <span class="dot"></span><span class="omni"></span>
                <span class="ext"><img src="/icons/icon_48.png" alt="" /></span><span class="dot"></span>
              </div>
              <div class="pop">
                <span class="pb">{t('popup.storeAll')}</span><span class="pl"></span><span class="pl short"></span>
              </div>
            </div>
            <div class="way-text">
              <h3>{t('lists.empty.toolbarLabel')}</h3>
              <p>{t('lists.empty.toolbar')}</p>
            </div>
          </article>
          {#if !isMobile}
            <article class="way">
              <div class="scene" aria-hidden="true">
                <div class="pg"><i style="width: 60%"></i><i></i><i style="width: 85%"></i><i style="width: 40%"></i></div>
                <div class="menu">
                  <i></i><i class="w2"></i>
                  <div class="hl"><span>Better Tab Manager</span><span>›</span></div>
                  <i class="w3"></i>
                </div>
              </div>
              <div class="way-text">
                <h3>{t('lists.empty.rightClickLabel')}</h3>
                <p>{t('lists.empty.rightClick')}</p>
              </div>
            </article>
            <article class="way">
              <div class="scene" aria-hidden="true">
                <div class="keys">
                  {#each shortcutKeys as key, i}
                    {#if i > 0}<span class="plus">+</span>{/if}<span class="key">{key}</span>
                  {/each}
                </div>
              </div>
              <div class="way-text">
                <h3>{t('lists.empty.keyboardLabel')}</h3>
                <p>{t('lists.empty.keyboard')}</p>
              </div>
              <button class="link" onclick={openShortcuts}>{t('lists.empty.setShortcut')} →</button>
            </article>
          {/if}
        </div>
      </section>

      <section class="moving">
        <div class="moving-icon" aria-hidden="true"><Icon name="refresh" size={18} /></div>
        <div class="moving-text">
          <strong>{t('lists.empty.newComputerTitle')}</strong>
          <span>{t('lists.empty.newComputer')}</span>
        </div>
        <div class="moving-actions">
          <a class="quiet" href="#/settings/sync">{t('lists.empty.turnOnSync')}</a>
          <a class="quiet" href="#/settings/backup">{t('lists.empty.importBackup')}</a>
        </div>
      </section>
    </div>
  {:else if app.loaded && dndItems.length === 0}
    <div class="empty">
      <p>{t('lists.noMatch')}</p>
    </div>
  {:else}
    <div
      class="lists"
      role="list"
      aria-label={t('dnd.lists')}
      aria-describedby={canReorder ? 'dnd-instructions' : 'dnd-disabled'}
      use:dndzone={{ items: dndItems, type: 'list', flipDurationMs: 150, dragDisabled: !canReorder, dropTargetStyle: {}, autoAriaDisabled: true }}
      onconsider={onConsider}
      onfinalize={onFinalize}
    >
      {#each dndItems as item (item.id)}
        <div class="list-wrap" role="listitem" aria-label={listLabel(item)} animate:moveOnly={{ duration: flipMs }}>
          <ListCard list={item.list} canDrag={canReorder} />
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .page {
    max-width: 820px;
    margin: 0 auto;
    padding: 16px 24px 60px;
  }

  .lists {
    display: flex;
    flex-direction: column;
    gap: 12px;
    outline: none;
  }

  :global(.comfortable) .lists {
    gap: 18px;
  }

  .list-wrap {
    outline: none;
    /* the dnd library inline-styles cursor: grab on every item; only the
       grip should advertise dragging (!important beats the inline style) */
    cursor: auto !important;
  }

  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 80px 0;
    color: var(--text-3);
    text-align: center;
  }

  .empty p {
    margin: 0;
    max-width: 360px;
  }

  /* ── welcome (no lists yet) ── */
  .welcome {
    display: flex;
    flex-direction: column;
    gap: 28px;
    padding: 28px 0 40px;
  }

  .hello {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }

  .hello h1 {
    margin: 0;
    font-size: 24px;
    letter-spacing: -0.01em;
    text-wrap: balance;
  }

  .hello p {
    margin: 0;
    max-width: 58ch;
    font-size: 15px;
    color: var(--text-2);
  }

  .cta-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    margin-top: 6px;
  }

  .cta {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 38px;
    padding: 0 16px;
    border-radius: 8px;
    background: var(--accent);
    color: #fff;
    font-weight: 600;
    box-shadow: var(--shadow);
  }

  .cta:hover {
    filter: brightness(1.06);
  }

  .cta:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .cta-note {
    font-size: 13px;
    color: var(--text-3);
  }

  .section-label {
    margin: 0 0 10px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-3);
  }

  .ways {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }

  .ways.single {
    grid-template-columns: minmax(0, 1fr);
  }

  @media (max-width: 680px) {
    .ways {
      grid-template-columns: 1fr;
    }
  }

  .way {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
    padding: 14px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }

  .way-text {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .way h3 {
    margin: 0;
    font-size: 14px;
  }

  .way p {
    margin: 0;
    font-size: 13px;
    color: var(--text-2);
  }

  .link {
    align-self: flex-start;
    font-size: 13px;
    font-weight: 600;
    color: var(--accent);
  }

  .link:hover {
    text-decoration: underline;
  }

  /* little pictures of the browser's own UI */
  .scene {
    position: relative;
    height: 92px;
    overflow: hidden;
    border-radius: var(--radius-sm);
    background: var(--surface-2);
  }

  .tb {
    position: absolute;
    inset: 10px 10px auto 10px;
    height: 24px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 6px;
    border-radius: 6px;
    background: var(--surface);
    box-shadow: var(--shadow);
  }

  .tb .omni {
    flex: 1;
    height: 10px;
    border-radius: 5px;
    background: var(--surface-2);
  }

  .tb .dot {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--surface-2);
  }

  .tb .ext {
    width: 18px;
    height: 18px;
    display: grid;
    place-items: center;
    border-radius: 5px;
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .tb .ext img {
    width: 14px;
    height: 14px;
  }

  .pop {
    position: absolute;
    right: 12px;
    top: 42px;
    width: 128px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px;
    border-radius: 6px;
    background: var(--surface);
    box-shadow: var(--shadow-lg);
  }

  .pop .pb {
    height: 20px;
    padding: 0 4px;
    display: grid;
    place-items: center;
    overflow: hidden;
    white-space: nowrap;
    border-radius: 5px;
    background: var(--accent);
    color: #fff;
    font-size: 10px;
    font-weight: 600;
  }

  .pop .pl,
  .menu i {
    display: block;
    height: 8px;
    border-radius: 4px;
    background: var(--surface-2);
  }

  .pop .pl.short {
    width: 70%;
  }

  .pg {
    position: absolute;
    inset: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px;
    border-radius: 6px;
    background: var(--surface);
    box-shadow: var(--shadow);
  }

  .pg i {
    display: block;
    height: 6px;
    border-radius: 3px;
    background: var(--surface-2);
  }

  .menu {
    position: absolute;
    left: 34%;
    top: 18px;
    width: 140px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 6px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    box-shadow: var(--shadow-lg);
  }

  .menu i {
    width: 55%;
    margin: 0 4px;
  }

  .menu i.w2 {
    width: 40%;
  }

  .menu i.w3 {
    width: 48%;
  }

  .menu .hl {
    display: flex;
    justify-content: space-between;
    gap: 4px;
    padding: 3px 6px;
    border-radius: 4px;
    background: var(--accent);
    color: #fff;
    font-size: 10px;
    font-weight: 600;
    white-space: nowrap;
  }

  .keys {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }

  .key {
    min-width: 34px;
    height: 34px;
    padding: 0 8px;
    display: grid;
    place-items: center;
    border: 1px solid var(--border);
    border-bottom-width: 3px;
    border-radius: 7px;
    background: var(--surface);
    font-size: 14px;
    font-weight: 500;
    color: var(--text);
  }

  .plus {
    font-size: 13px;
    color: var(--text-3);
  }

  .moving {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 16px;
    padding: 14px 16px;
    border: 1px dashed var(--border);
    border-radius: var(--radius);
  }

  .moving-icon {
    flex: none;
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
    border-radius: 8px;
    background: var(--accent-soft);
    color: var(--accent);
  }

  .moving-text {
    flex: 1 1 260px;
    min-width: 0;
  }

  .moving-text strong {
    display: block;
    font-size: 14px;
  }

  .moving-text span {
    font-size: 13px;
    color: var(--text-2);
  }

  .moving-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .quiet {
    display: inline-flex;
    align-items: center;
    height: 34px;
    padding: 0 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
    font-size: 13px;
    font-weight: 600;
    text-decoration: none;
  }

  .quiet:hover {
    background: var(--surface-hover);
  }

  @media (pointer: coarse) {
    .cta {
      min-height: 44px;
    }

    .quiet {
      height: 40px;
    }

    .link {
      display: inline-flex;
      align-items: center;
      min-height: 40px;
      padding: 8px 0;
    }
  }

  @media (max-width: 640px) {
    .page {
      padding: 12px 14px 48px;
    }

    .lists {
      gap: 10px;
    }

    :global(.comfortable) .lists {
      gap: 14px;
    }

    .welcome {
      gap: 22px;
      padding: 16px 0 24px;
    }

    .hello h1 {
      font-size: 22px;
    }

    .hello p {
      font-size: 14.5px;
    }

    .cta {
      min-height: 44px;
    }

    .way {
      padding: 12px;
    }

    .link {
      display: inline-flex;
      align-items: center;
      min-height: 40px;
      padding: 8px 0;
    }

    .moving {
      padding: 12px;
    }

    .moving-actions {
      width: 100%;
    }

    .quiet {
      height: 40px;
      padding: 0 14px;
    }
  }
</style>
