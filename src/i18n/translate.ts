import { en } from './catalog/en'
import { es } from './catalog/es'
import { fr } from './catalog/fr'
import { ru } from './catalog/ru'
import { zhCN } from './catalog/zh-CN'
import { zhTW } from './catalog/zh-TW'
import { DEFAULT_LOCALE, matchLocale } from './locales'
import type { Catalog, Vars } from './types'

const catalogs: Record<string, Catalog> = { en, es, fr, ru, 'zh-CN': zhCN, 'zh-TW': zhTW }
const localeCodes = Object.keys(catalogs)
const available = new Set(localeCodes)

export const registeredLocales = (): readonly string[] => localeCodes

/** Resolve the saved preference without depending on a page or reactive state. */
export const resolveLocale = (pref: string, languages: readonly string[]): string => {
  if (available.has(pref)) return pref
  for (const tag of languages) {
    const hit = matchLocale(available, tag)
    if (hit) return hit
  }
  return DEFAULT_LOCALE
}

const interpolate = (text: string, vars?: Vars) =>
  vars ? text.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`)) : text

/** Explicit-locale lookup shared by pages and the service worker. */
export const translate = (locale: string, key: string, vars?: Vars): string => {
  const message = catalogs[locale]?.[key] ?? catalogs.en[key]
  if (message == null) return key
  if (typeof message === 'string') return interpolate(message, vars)
  const n = Number(vars?.n ?? vars?.count ?? 0)
  const rule = new Intl.PluralRules(locale).select(n)
  const form = message[rule] ?? message.other ?? Object.values(message)[0] ?? key
  return interpolate(form, vars)
}
