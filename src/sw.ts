import { handleMenuClick, rebuildMenus } from './background/menus'
import { migrateFromV1 } from './background/migrate'
import {
  addList,
  clearAllTrash,
  deleteTabTrashEntry,
  deleteTrashEntry,
  fillMissingFavicons,
  putAllTrash,
  putTabTrashEntry,
  putTrashEntry,
  removeList,
  removeTabFromList,
  removeOpenedTabs,
  removeTabsFromLists,
  replaceLists,
  setListsOrder,
  restoreFromTrash,
  restoreTabFromTrash,
  restoreTabTrashGroup,
  undoRemoval,
  updateList,
} from './background/mutations'
import {
  DEVICE_ALARM,
  DEVICE_PULL_ALARM,
  GIST_PULL_ALARM,
  MIRROR_ALARM,
  SYNC_ALARM,
  autoSyncStartup,
  mirrorNow,
  onBookmarkPermissionRemoved,
  onDeviceRemoteChange,
  pullMerge,
  pushDeviceNow,
  pushNow,
  reconcileGistPullAlarm,
  scheduleSync,
  setDeviceSync,
  setMirror,
  setupSync,
} from './background/sync'
import { isDeviceSyncChange } from './core/sync/device'
import {
  openTabLists,
  restoreLatestList,
  restoreList,
  storeAllTabs,
  storeAllTabsInAllWindows,
  storeLeftTabs,
  storePicked,
  storeTabGroup,
  storeRightTabs,
  storeSelectedTabs,
  storeTabs,
  storeTwoSideTabs,
} from './background/tabs'
import { LocalizedError, serializeError } from './core/errors'
import type { Message } from './core/messages'
import { isMobile } from './core/platform'
import { getLists, getOptions } from './core/storage'

/**
 * With a popup set, clicks open it and never reach onClicked — so for the
 * other browserAction modes the popup is cleared and we handle the click here.
 */
const applyBrowserAction = async () => {
  const popup = isMobile || (await getOptions()).browserAction === 'popup'
  await chrome.action.setPopup({ popup: popup ? 'popup.html' : '' })
}

chrome.action.onClicked.addListener(async () => {
  const opts = await getOptions()
  if (opts.browserAction === 'store-selected') storeSelectedTabs()
  else if (opts.browserAction === 'store-all') storeAllTabs()
  else openTabLists()
})

chrome.runtime.onInstalled.addListener(details => {
  if (details.reason === 'install' || details.reason === 'update') {
    migrateFromV1().then(() => Promise.all([applyBrowserAction(), rebuildMenus()]))
  }
  // First run: the empty list page explains how to store the first tabs.
  if (details.reason === 'install') {
    openTabLists().catch(() => {})
  }
})

chrome.runtime.onStartup.addListener(() => {
  rebuildMenus()
  applyBrowserAction()
  autoSyncStartup()
})

// A revoked bookmarks permission means the mirror can no longer write — disable it.
chrome.permissions.onRemoved.addListener(permissions => {
  if (permissions.permissions?.includes('bookmarks')) onBookmarkPermissionRemoved()
})

chrome.contextMenus?.onClicked?.addListener((info, tab) => {
  handleMenuClick(info, tab)
})

const commands: Record<string, () => Promise<unknown>> = {
  'store-selected-tabs': storeSelectedTabs,
  'store-all-tabs': storeAllTabs,
  'store-all-in-all-windows': storeAllTabsInAllWindows,
  'restore-latest-list': restoreLatestList,
  'open-lists': openTabLists,
}

chrome.commands?.onCommand?.addListener(command => {
  commands[command]?.()
})

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === SYNC_ALARM) pushNow().catch(() => {})
  else if (alarm.name === DEVICE_ALARM) pushDeviceNow().catch(() => {})
  else if (alarm.name === DEVICE_PULL_ALARM) onDeviceRemoteChange().catch(() => {})
  else if (alarm.name === GIST_PULL_ALARM) pullMerge(true).catch(() => {})
  else if (alarm.name === MIRROR_ALARM) mirrorNow().catch(() => {})
})

// Rebuild the "Store to list…" submenu when titled lists change.
let menuRebuildTimer: ReturnType<typeof setTimeout> | undefined
chrome.storage.onChanged.addListener((changes, area) => {
  // another device wrote to storage.sync → debounce a pull+merge
  if (area === 'sync') {
    if (isDeviceSyncChange(changes)) chrome.alarms.create(DEVICE_PULL_ALARM, { delayInMinutes: 0.25 })
    return
  }
  if (area !== 'local') return
  if (changes.syncConfig) reconcileGistPullAlarm().catch(() => {})
  if (changes.lists || changes.opts) {
    clearTimeout(menuRebuildTimer)
    menuRebuildTimer = setTimeout(rebuildMenus, 2000)
  }
  if (changes.opts) {
    applyBrowserAction()
    // settings sync: option edits ride the same debounced upload as list edits
    scheduleSync()
  }
})

const storeHandlers = {
  selected: storeSelectedTabs,
  all: storeAllTabs,
  'all-windows': () => storeAllTabsInAllWindows(),
  left: storeLeftTabs,
  right: storeRightTabs,
  twoside: storeTwoSideTabs,
}

const handleMessage = async (message: Message, sender: chrome.runtime.MessageSender): Promise<unknown> => {
  switch (message.type) {
    case 'store-picked':
      return storePicked(message.windowId, message.ids, message.listId)
    case 'store-normal-windows':
      return storeAllTabsInAllWindows(message.windowId, true)
    case 'store-current': {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
      if (!tab) return 0
      return message.group ? storeTabGroup(tab, tab.windowId)
        : storePicked(tab.windowId, [tab.id!], undefined, true)
    }
    case 'store-tabs':
      return storeHandlers[message.which](message.listId)
    case 'store-window': {
      // from the lists page itself: no openListPage handling, the page is already open
      // and stays (storeTabs skips the extension's own pages)
      const windowId = sender.tab?.windowId
      if (windowId == null) return { stored: 0 }
      return { stored: await storeTabs(await chrome.tabs.query({ windowId })) }
    }
    case 'list-add':
      return addList(message.list, message.index)
    case 'list-update':
      return updateList(message.id, message.patch)
    case 'list-remove':
      return removeList(message.id)
    case 'lists-set-order':
      return setListsOrder(message.ids)
    case 'lists-replace':
      return replaceLists(message.lists)
    case 'favicons-fill':
      return fillMissingFavicons(message.icons)
    case 'restore-list': {
      const lists = await getLists()
      const list = lists.find(l => l._id === message.id)
      if (!list) throw new LocalizedError('error.listMissing')
      const { blocked, opened } = await restoreList(list, { windowId: sender.tab?.windowId, newWindow: message.newWindow })
      // callers that don't decide (e.g. the popup) fall back to the option
      const opts = await getOptions()
      const remove = message.remove ?? (opts.openListAction === 'open-and-remove' && !list.pinned)
      // Keep blocked file:// tabs and other failed opens saved; only successful opens enter History.
      const result = remove && opened.length ? await removeOpenedTabs(message.id, opened, true) : undefined
      return { blockedFiles: blocked.length, ...(result?.undo.lists.length ? { undo: result.undo } : {}) }
    }
    case 'trash-restore':
      return restoreFromTrash(message.id, message.deletedAt, message.index)
    case 'tab-remove':
      return removeTabFromList(message.listId, message.index, message.url)
    case 'tabs-remove':
      return removeTabsFromLists(message.tabs)
    case 'removal-undo':
      return undoRemoval(message.undo)
    case 'tab-trash-restore':
      return restoreTabFromTrash(message.id)
    case 'tab-trash-restore-group':
      return restoreTabTrashGroup(message.listId)
    case 'trash-delete':
      return deleteTrashEntry(message.id, message.deletedAt)
    case 'trash-put':
      return putTrashEntry(message.entry)
    case 'tab-trash-delete':
      return deleteTabTrashEntry(message.id)
    case 'tab-trash-put':
      return putTabTrashEntry(message.entry)
    case 'trash-clear':
      return clearAllTrash()
    case 'trash-put-all':
      return putAllTrash(message.trash, message.tabTrash)
    case 'open-lists':
      return openTabLists()
    case 'sync-setup':
      return setupSync(message.token, message.gistId)
    case 'sync-push':
      return pushNow()
    case 'sync-pull':
      return pullMerge()
    case 'device-sync-set':
      return setDeviceSync(message.enabled)
    case 'mirror-set':
      return setMirror(message.enabled)
  }
}

chrome.runtime.onMessage.addListener((message: Message, sender, sendResponse) => {
  handleMessage(message, sender).then(
    result => sendResponse({ result }),
    error => sendResponse({ error: serializeError(error) }),
  )
  return true
})

// Worker wakeups preserve an existing interval, recreating it only if missing.
reconcileGistPullAlarm().catch(() => {})
