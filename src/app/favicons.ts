import { collectFaviconPlan } from '../core/favicons'
import { send } from '../core/messages'
import { getLists } from '../core/storage'
import type { TabList } from '../core/types'

const FAVICON_CONCURRENCY = 8
const FAVICON_TIMEOUT_MS = 8000
const FAVICON_BATCH_SIZE = 64

const loadFavicon = (origin: string, signal: AbortSignal): Promise<string | undefined> =>
  new Promise(resolve => {
    if (signal.aborted) {
      resolve(undefined)
      return
    }
    const image = new Image()
    const url = `${origin}/favicon.ico`
    const finish = (result?: string) => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      image.onload = null
      image.onerror = null
      image.removeAttribute('src')
      resolve(result)
    }
    const abort = () => finish()
    const timeout = setTimeout(abort, FAVICON_TIMEOUT_MS)
    signal.addEventListener('abort', abort, { once: true })
    image.onload = () => finish(image.naturalWidth > 0 ? url : undefined)
    image.onerror = () => finish()
    image.referrerPolicy = 'no-referrer'
    image.src = url
  })

/** Network work stays in the page; each batch is applied to fresh data by the worker. */
export const completeFavicons = async (
  lists: TabList[],
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<{ filled: number; remaining: number }> => {
  const { icons, websites, counts, total } = collectFaviconPlan(lists)
  let filled = 0
  let next = 0
  let done = 0
  let failure: unknown
  let stopped = false
  const pending: [string, string][] = []
  onProgress(0, total)

  const flush = async () => {
    if (signal.aborted || pending.length === 0) return
    const batch = pending.splice(0)
    filled += await send<number>({ type: 'favicons-fill', icons: batch })
  }

  if (signal.aborted) return { filled: 0, remaining: 0 }
  if (icons.size) filled += await send<number>({ type: 'favicons-fill', icons: [...icons] })
  done = total
  for (const origin of websites) done -= counts.get(origin)!
  onProgress(done, total)

  const work = async () => {
    try {
      while (!signal.aborted && !stopped && next < websites.length) {
        const origin = websites[next++]
        const icon = await loadFavicon(origin, signal)
        if (signal.aborted || stopped) return
        if (icon) {
          icons.set(origin, icon)
          pending.push([origin, icon])
        }
        done += counts.get(origin)!
        onProgress(done, total)
        if (pending.length >= FAVICON_BATCH_SIZE) await flush()
      }
    } catch (error) {
      stopped = true
      failure = error
    }
  }
  await Promise.all(Array.from({ length: Math.min(FAVICON_CONCURRENCY, websites.length) }, work))
  if (stopped) throw failure
  // Catch tabs added or moved to an already processed website during the run.
  if (!signal.aborted && icons.size) filled += await send<number>({ type: 'favicons-fill', icons: [...icons] })
  const current = await getLists()
  let remaining = 0
  for (const list of current) {
    for (const tab of list.tabs) {
      if (!tab.favIconUrl) remaining++
    }
  }
  return { filled, remaining }
}
