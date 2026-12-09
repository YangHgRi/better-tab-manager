import type { TabList } from './types'

export const websiteOrigin = (url: string): string | undefined => {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : undefined
  } catch {
    return undefined
  }
}

const usableFavicon = (url: string) => {
  if (websiteOrigin(url)) return true
  return url.startsWith('data:image/') && url.includes(',') && url.length <= 1024
}

export const collectFaviconPlan = (lists: TabList[]): {
  icons: Map<string, string>
  websites: string[]
  counts: Map<string, number>
  total: number
} => {
  const icons = new Map<string, string>()
  const counts = new Map<string, number>()
  let total = 0
  for (const list of lists) {
    for (const tab of list.tabs) {
      if (!tab.favIconUrl) total++
      const origin = websiteOrigin(tab.url)
      if (!origin) continue
      if (!tab.favIconUrl) counts.set(origin, (counts.get(origin) ?? 0) + 1)
      else if (!icons.has(origin) && usableFavicon(tab.favIconUrl)) icons.set(origin, tab.favIconUrl)
    }
  }
  return { icons, websites: [...counts.keys()].filter(origin => !icons.has(origin)), counts, total }
}
