import { deserializeError } from './errors'
import type { SyncState, TabList, TrashEntry, TrashTabEntry } from './types'

export type StoreWhich = 'selected' | 'all' | 'all-windows' | 'left' | 'right' | 'twoside'

export interface RemovalUndo {
  lists: TabList[]
  trash: { listId: string; deletedAt: number }[]
  tabTrash: string[]
}

export interface TabSelector {
  listId: string
  index: number
  url: string
}

export type Message =
  | { type: 'store-tabs'; which: StoreWhich; listId?: string }
  | { type: 'store-picked'; windowId: number; ids: number[]; listId?: string }
  | { type: 'store-normal-windows'; windowId: number }
  /** store every tab in the sender's own window except the extension's pages (the empty lists page's button) */
  | { type: 'store-window' }
  | { type: 'store-current'; group: boolean }
  | { type: 'list-add'; list: Partial<TabList>; index?: number }
  | { type: 'list-update'; id: string; patch: Partial<TabList> }
  | { type: 'list-remove'; id: string }
  | { type: 'lists-set-order'; ids: string[] }
  | { type: 'lists-replace'; lists: TabList[] }
  | { type: 'favicons-fill'; icons: [string, string][] }
  | { type: 'restore-list'; id: string; newWindow?: boolean; remove?: boolean }
  | { type: 'trash-restore'; id: string; deletedAt: number; index?: number }
  | { type: 'tab-remove'; listId: string; index: number; url: string }
  | { type: 'tabs-remove'; tabs: TabSelector[] }
  | { type: 'removal-undo'; undo: RemovalUndo }
  | { type: 'tab-trash-restore'; id: string }
  | { type: 'tab-trash-restore-group'; listId: string }
  | { type: 'trash-delete'; id: string; deletedAt: number }
  | { type: 'trash-put'; entry: TrashEntry }
  | { type: 'tab-trash-delete'; id: string }
  | { type: 'tab-trash-put'; entry: TrashTabEntry }
  | { type: 'trash-clear' }
  | { type: 'trash-put-all'; trash: TrashEntry[]; tabTrash: TrashTabEntry[] }
  | { type: 'open-lists' }
  | { type: 'sync-setup'; token: string; gistId?: string }
  | { type: 'sync-push' }
  | { type: 'sync-pull' }
  | { type: 'device-sync-set'; enabled: boolean }
  | { type: 'mirror-set'; enabled: boolean }

export interface SyncSetupResult {
  gistId: string
}

/**
 * All list mutations and tab operations go through the service worker so there
 * is a single writer; pages read from storage and react to onChanged events.
 */
export const send = <T = unknown>(message: Message): Promise<T> =>
  chrome.runtime.sendMessage(message).then(response => {
    if (response && typeof response === 'object' && 'error' in response && response.error) {
      throw deserializeError(response.error)
    }
    return response?.result as T
  })

export type { SyncState }
