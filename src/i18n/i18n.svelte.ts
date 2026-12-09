/**
 * The translation engine. `t(key, vars)` is reactive: it reads the resolved
 * locale from Svelte state, so every component that calls it re-renders when the
 * language changes — no reload needed.
 *
 * Resolution order for a message: current locale → English → the key itself
 * (so a missing translation degrades to English, and a missing key is visible in
 * dev rather than blank).
 */
import { DEFAULT_LOCALE } from './locales'
import { resolveLocale, translate } from './translate'
import type { Vars } from './types'

let resolved = $state(DEFAULT_LOCALE)

/** The active locale code, reactive. */
export const currentLocale = () => resolved

/** Point the UI at a language. Pass the stored preference ('auto' or a code). */
export const applyLocale = (pref: string) => {
  resolved = resolveLocale(pref, navigator.languages ?? [navigator.language])
  document.documentElement.lang = resolved
}

export const t = (key: string, vars?: Vars): string => translate(resolved, key, vars)
