import { translate } from '../i18n/translate'
import type { Vars } from '../i18n/types'

export type ErrorPayload = { key: string; vars?: Vars } | string

export class LocalizedError extends Error {
  readonly translation: { key: string; vars?: Vars }

  constructor(key: string, vars?: Vars) {
    super(translate('en', key, vars))
    this.name = 'LocalizedError'
    this.translation = vars ? { key, vars } : { key }
  }
}

export const serializeError = (error: unknown): ErrorPayload =>
  error instanceof LocalizedError ? error.translation : error instanceof Error ? error.message : String(error)

export const deserializeError = (payload: ErrorPayload): Error =>
  typeof payload === 'string' ? new Error(payload) : new LocalizedError(payload.key, payload.vars)
