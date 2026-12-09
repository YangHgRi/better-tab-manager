import { LocalizedError } from '../core/errors'
import { websiteOrigin } from '../core/favicons'
import { createNewTabList, normalizeList, normalizeTab } from '../core/lists'
import {
  addToTabTrash,
  addToTrash,
  addTombstones,
  getLists,
  getOptions,
  getTabTrash,
  getTrash,
  removeTombstones,
  setLists,
  setTabTrash,
  setTrash,
} from '../core/storage'
import type { RemovalUndo, TabSelector } from '../core/messages'
import type { TabItem, TabList, TrashEntry, TrashTabEntry } from '../core/types'
import { scheduleSync } from './sync'

// All list writes are funneled through this queue so concurrent messages from
// the popup, app page, and tab events can't clobber each other's read-modify-write.
let queue: Promise<unknown> = Promise.resolve()

export const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = queue.then(fn, fn)
  queue = next.catch(() => {})
  return next
}

const touch = (list: TabList) => {
  list.updatedAt = Date.now()
  return list
}

export const mutateLists = (fn: (lists: TabList[]) => TabList[] | void, sync = true) =>
  enqueue(async () => {
    const lists = await getLists()
    const before = new Set(lists.map(l => l._id))
    const result = fn(lists) ?? lists
    const presentIds = new Set(result.map(l => l._id))
    // Write tombstones only after the lists, so a failed write can't propagate a false deletion.
    await setLists(result)
    await addTombstones([...before].filter(id => !presentIds.has(id)))
    if (sync) scheduleSync()
  })

export const fillMissingFavicons = (icons: [string, string][]): Promise<number> =>
  enqueue(async () => {
    const byOrigin = new Map(icons)
    const lists = await getLists()
    let filled = 0
    for (const list of lists) {
      let changed = false
      for (const tab of list.tabs) {
        if (tab.favIconUrl) continue
        const origin = websiteOrigin(tab.url)
        const icon = origin && byOrigin.get(origin)
        if (!icon) continue
        tab.favIconUrl = icon
        changed = true
        filled++
      }
      if (changed) touch(list)
    }
    if (filled) {
      // Updating icons must not remove existing tabs when deduplication is enabled.
      await setLists(lists, { ...await getOptions(), removeDuplicate: false })
      scheduleSync()
    }
    return filled
  })

export const addList = (partial: Partial<TabList>, index?: number) =>
  enqueue(async () => {
    const list = createNewTabList(partial)
    const lists = await getLists()
    lists.splice(Math.max(0, Math.min(index ?? 0, lists.length)), 0, list)
    await setLists(lists)
    // A resurrected id must not be re-deleted by the next sync merge.
    await removeTombstones([list._id])
    scheduleSync()
    return list
  })

const emptyUndo = (): RemovalUndo => ({ lists: [], trash: [], tabTrash: [] })

const mergeRestored = (lists: TabList[], restored: TabList[]) => {
  for (const source of restored) {
    const existing = lists.find(list => list._id === source._id)
    if (existing) {
      existing.tabs.push(...source.tabs)
      touch(existing)
    } else {
      lists.unshift(touch(normalizeList(source)))
    }
  }
}

const persistRestored = async (lists: TabList[], restored: TabList[]) => {
  // Bump updatedAt and clear old tombstones so the next sync keeps restored content.
  mergeRestored(lists, restored)
  await setLists(lists)
  await removeTombstones(restored.map(list => list._id))
  scheduleSync()
}

/** Recovers a whole snapshot or one of its tabs, consuming only the successfully restored content. */
export const restoreFromTrash = (listId: string, deletedAt: number, index?: number) =>
  enqueue(async () => {
    const trash = await getTrash()
    const entry = trash.find(t => t.list._id === listId && t.deletedAt === deletedAt)
    if (!entry) throw new LocalizedError('error.historyListMissing')
    if (index != null && (index < 0 || index >= entry.list.tabs.length || !Number.isInteger(index))) {
      throw new LocalizedError('error.historyTabMissing')
    }
    const tabs = index == null ? entry.list.tabs : [entry.list.tabs[index]]
    await persistRestored(await getLists(), [{ ...entry.list, tabs }])
    if (index == null || entry.list.tabs.length === 1) {
      await setTrash(trash.filter(t => t !== entry))
    } else {
      await setTrash(trash.map(t => t === entry
        ? { ...t, list: { ...t.list, tabs: t.list.tabs.filter((_, i) => i !== index) } }
        : t))
    }
  })

const removeSelected = async (lists: TabList[], selections: Map<string, Set<number>>, wholeList: boolean) => {
  const undo = emptyUndo()
  const removedTabs: { tab: TabItem; listId: string; listTitle: string; list: Omit<TabList, 'tabs'> }[] = []
  for (const list of lists) {
    const indices = selections.get(list._id)
    if (!indices?.size) continue
    const tabs = list.tabs.filter((_, index) => indices.has(index))
    if (!tabs.length) continue
    undo.lists.push({ ...list, tabs })
    const { tabs: _tabs, ...metadata } = list
    if (!wholeList) {
      removedTabs.push(...tabs.map(tab => ({ tab, listId: list._id, listTitle: list.title, list: metadata })))
    }
    list.tabs = list.tabs.filter((_, index) => !indices.has(index))
    if (list.tabs.length) touch(list)
  }
  if (!undo.lists.length) return { undo }
  // Recover-first ordering: save history before removing content, then write
  // tombstones only after setLists succeeds. A failed list write must never
  // leave a tombstone for a still-present list that sync could treat as deleted.
  const trash = wholeList ? await addToTrash(undo.lists) : []
  const tabTrash = wholeList ? [] : await addToTabTrash(removedTabs)
  undo.trash = trash.map(entry => ({ listId: entry.list._id, deletedAt: entry.deletedAt }))
  undo.tabTrash = tabTrash.map(entry => entry.id)
  const removedIds = lists.filter(list => !list.tabs.length && selections.has(list._id)).map(list => list._id)
  await setLists(lists.filter(list => !removedIds.includes(list._id)))
  await addTombstones(removedIds)
  scheduleSync()
  return { undo }
}

/**
 * The gesture decides the recovery unit: single and multi-tab removals record
 * deleted tabs, even when they empty a list; whole-list actions keep a snapshot.
 */
export const removeTabsFromLists = (selectors: TabSelector[]) =>
  enqueue(async () => {
    const lists = await getLists()
    const selections = new Map<string, Set<number>>()
    for (const selector of selectors) {
      const list = lists.find(l => l._id === selector.listId)
      if (!list) continue
      const indices = selections.get(list._id) ?? new Set<number>()
      let index = selector.index
      if (indices.has(index) || list.tabs[index]?.url !== selector.url) {
        index = list.tabs.findIndex((tab, i) => tab.url === selector.url && !indices.has(i))
      }
      if (index < 0) continue
      indices.add(index)
      selections.set(list._id, indices)
    }
    return removeSelected(lists, selections, false)
  })

export const removeTabFromList = (listId: string, index: number, url: string) =>
  removeTabsFromLists([{ listId, index, url }])

export const removeOpenedTabs = (listId: string, openedTabs: TabItem[], wholeList: boolean) =>
  enqueue(async () => {
    const lists = await getLists()
    const list = lists.find(l => l._id === listId)
    const indices = new Set<number>()
    if (list) {
      const available = new Map<string, number[]>()
      for (let i = list.tabs.length - 1; i >= 0; i--) {
        const key = JSON.stringify(list.tabs[i])
        const matches = available.get(key)
        if (matches) matches.push(i)
        else available.set(key, [i])
      }
      for (const opened of openedTabs) {
        const index = available.get(JSON.stringify(normalizeTab(opened)))?.pop()
        if (index !== undefined) indices.add(index)
      }
    }
    return removeSelected(lists, new Map([[listId, indices]]), wholeList)
  })

export const undoRemoval = (undo: RemovalUndo) =>
  enqueue(async () => {
    if (!undo.lists.length) return
    await persistRestored(await getLists(), undo.lists)
    if (undo.trash.length) {
      const trash = await getTrash()
      await setTrash(trash.filter(entry => !undo.trash.some(key => key.listId === entry.list._id && key.deletedAt === entry.deletedAt)))
    }
    if (undo.tabTrash.length) {
      const tabTrash = await getTabTrash()
      await setTabTrash(tabTrash.filter(entry => !undo.tabTrash.includes(entry.id)))
    }
  })

/** Permanently drops a deleted-list entry from History. */
export const deleteTrashEntry = (listId: string, deletedAt: number) =>
  enqueue(async () => {
    const trash = await getTrash()
    await setTrash(trash.filter(t => !(t.list._id === listId && t.deletedAt === deletedAt)))
  })

/** Reinserts a deleted-list entry (undo of permanent delete). */
export const putTrashEntry = (entry: TrashEntry) =>
  enqueue(async () => {
    const trash = await getTrash()
    await setTrash([entry, ...trash])
  })

/** Permanently drops a deleted-tab entry from History. */
export const deleteTabTrashEntry = (id: string) =>
  enqueue(async () => {
    const trash = await getTabTrash()
    await setTabTrash(trash.filter(t => t.id !== id))
  })

/** Reinserts a deleted-tab entry (undo of permanent delete). */
export const putTabTrashEntry = (entry: TrashTabEntry) =>
  enqueue(async () => {
    const trash = await getTabTrash()
    await setTabTrash([entry, ...trash])
  })

/** Empties the whole deleted history (both lists and tabs). */
export const clearAllTrash = () =>
  enqueue(async () => {
    await setTrash([])
    await setTabTrash([])
  })

/** Restores the whole deleted history (undo of Clear all). */
export const putAllTrash = (trash: TrashEntry[], tabTrash: TrashTabEntry[]) =>
  enqueue(async () => {
    await setTrash(trash)
    await setTabTrash(tabTrash)
  })

const restoreTabEntries = async (entries: TrashTabEntry[]) => {
  const restored: TabList[] = []
  for (const entry of entries) {
    let list = restored.find(item => item._id === entry.listId)
    if (!list) {
      list = createNewTabList({ ...entry.list, _id: entry.listId, title: entry.list?.title ?? entry.listTitle, tabs: [] })
      restored.push(list)
    }
    list.tabs.push(entry.tab)
  }
  await persistRestored(await getLists(), restored)
}

/** Recovers a deleted tab into its original list, or recreates that list with its original id. */
export const restoreTabFromTrash = (entryId: string) =>
  enqueue(async () => {
    const trash = await getTabTrash()
    const entry = trash.find(t => t.id === entryId)
    if (!entry) throw new LocalizedError('error.historyTabMissing')
    await restoreTabEntries([entry])
    await setTabTrash(trash.filter(t => t.id !== entryId))
  })

export const restoreTabTrashGroup = (listId: string) =>
  enqueue(async () => {
    const trash = await getTabTrash()
    const entries = trash.filter(t => t.listId === listId)
    if (!entries.length) throw new LocalizedError('error.historyTabMissing')
    await restoreTabEntries(entries)
    const ids = new Set(entries.map(entry => entry.id))
    await setTabTrash(trash.filter(entry => !ids.has(entry.id)))
  })

export const updateList = (id: string, patch: Partial<TabList>) =>
  mutateLists(lists => {
    const list = lists.find(l => l._id === id)
    if (!list) return
    Object.assign(list, normalizeList({ ...list, ...patch, _id: id }))
    touch(list)
    // Removing the last tab removes the list, matching v1 behavior.
    if (list.tabs.length === 0) return lists.filter(l => l._id !== id)
  })

export const removeList = (id: string) =>
  enqueue(async () => {
    const lists = await getLists()
    const list = lists.find(l => l._id === id)
    if (!list) return { undo: emptyUndo() }
    if (!list.tabs.length) {
      await setLists(lists.filter(item => item._id !== id))
      await addTombstones([id])
      scheduleSync()
      return { undo: { ...emptyUndo(), lists: [list] } }
    }
    return removeSelected(lists, new Map([[id, new Set(list.tabs.map((_, index) => index))]]), true)
  })

/** Applies a full display order (drag reorder); unknown/missing ids keep their place at the end. */
export const setListsOrder = (ids: string[]) =>
  mutateLists(lists => {
    const byId = new Map(lists.map(l => [l._id, l]))
    const ordered = ids.map(id => byId.get(id)).filter((l): l is TabList => Boolean(l))
    const orderedIds = new Set(ordered.map(l => l._id))
    return [...ordered, ...lists.filter(l => !orderedIds.has(l._id))]
  })

export const replaceLists = (replacement: TabList[], sync = true) =>
  enqueue(async () => {
    const lists = await getLists()
    const result = replacement.map(normalizeList)
    const ids = new Set(result.map(list => list._id))
    const removed = lists.filter(list => !ids.has(list._id))
    // Preserve removed lists before replacement; publish tombstones only after it succeeds.
    await addToTrash(removed)
    await setLists(result)
    await addTombstones(removed.map(list => list._id))
    if (sync) scheduleSync()
  })

export const appendTabsToList = async (listId: string | undefined, tabs: TabList['tabs']) => {
  if (listId == null) {
    return addList({ tabs })
  }
  return mutateLists(lists => {
    const list = lists.find(l => l._id === listId)
    if (!list) {
      lists.unshift(createNewTabList({ tabs }))
      return
    }
    list.tabs.push(...tabs)
    touch(list)
  })
}

/**
 * Stores tabs from a named tab group into "its" list: the list whose title
 * matches the group name (case-insensitive). Appends and moves the list to the
 * top; creates the list (titled and colored after the group) if it's missing.
 */
export const appendTabsToGroupList = async (title: string, listColor: string, tabs: TabList['tabs']) => {
  const opts = await getOptions()
  return mutateLists(lists => {
    const needle = title.trim().toLowerCase()
    const index = lists.findIndex(l => l.title.trim().toLowerCase() === needle)
    if (index < 0) {
      lists.unshift(createNewTabList({ title, color: listColor, tabs, pinned: opts.pinGroupList }))
      return
    }
    const [list] = lists.splice(index, 1)
    list.tabs.push(...tabs)
    touch(list)
    lists.unshift(list)
  })
}
