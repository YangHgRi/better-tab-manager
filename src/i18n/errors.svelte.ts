import { LocalizedError, type ErrorPayload } from '../core/errors'
import { t } from './i18n.svelte'

export const errorText = (error: unknown): string => {
  const payload: ErrorPayload = error instanceof LocalizedError
    ? error.translation
    : error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'key' in error && typeof error.key === 'string'
        ? error as Exclude<ErrorPayload, string>
        : String(error)
  return typeof payload === 'string' ? t('error.unexpected', { detail: payload }) : t(payload.key, payload.vars)
}
