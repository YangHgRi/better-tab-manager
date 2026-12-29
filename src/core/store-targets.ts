import { isStorableUrl } from './lists'
import type { Options } from './options'

const extensionRoot = chrome.runtime.getURL('')

export const canStore = (tab: chrome.tabs.Tab, opts: Options) =>
  !!tab.url && !tab.url.startsWith(extensionRoot) && !(opts.ignorePinned && tab.pinned) &&
  (!opts.excludeIllegalURL || isStorableUrl(tab.url))

export const normalWindows = () => chrome.windows.getAll({ windowTypes: ['normal'] })
