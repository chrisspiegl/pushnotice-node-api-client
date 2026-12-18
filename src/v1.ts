import { errorFromBody, isObject, request } from './http.js'
import type { SendResult } from './types.js'

export const V1_URL = 'https://pushnotice.chat/api/v1/chatnotice'

export interface V1Params {
  namespace: unknown
  text: unknown
  level: unknown
  idChat: unknown
  secret: unknown
  idThread?: number
  env?: string
  silent?: boolean
  clean?: boolean
  url: string
  timeout: number
  fetch: typeof fetch
  disabled?: boolean
}

const isString = (v: unknown): v is string => typeof v === 'string'

function validateV1(p: V1Params): { code: string; message: string } | undefined {
  if (p.disabled === true) return { code: 'Disabled', message: 'disabled not sending the notification' }
  if (p.idChat === undefined || p.idChat === null || p.idChat === '') return { code: 'MissingChatId', message: 'chat id has to be provided' }
  if (!p.secret) return { code: 'MissingChatSecret', message: 'chat secret has to be provided' }
  if (!isString(p.secret)) return { code: 'ChatSecretMustBeString', message: 'chat secret must be a String' }
  if (!Number.isInteger(Number(p.idChat))) return { code: 'ChatIdMustBeInteger', message: 'chat id must be an integer' }
  if (p.namespace === undefined || p.namespace === '') return { code: 'MissingNamespace', message: 'namespace has to be provided' }
  if (!isString(p.namespace)) return { code: 'NamespaceMustBeString', message: 'namespace must be a String' }
  if (p.text === undefined || p.text === null || p.text === '') return { code: 'MissingText', message: 'text has to be provided' }
  if (!isString(p.text)) return { code: 'TextMustBeString', message: 'text must be a String' }
  if (p.level === undefined) return { code: 'MissingLevel', message: 'level has to be provided' }
  if (!isString(p.level)) return { code: 'LevelMustBeString', message: 'level must be a String' }
  return undefined
}

/** v1 transport (deprecated API). Always validates first; never throws. `raw` is the parsed server body. */
export async function postV1(p: V1Params): Promise<{ result: SendResult; raw?: unknown }> {
  const invalid = validateV1(p)
  if (invalid) return { result: { ok: false, status: 0, error: invalid } }

  const response = await request(p.fetch, p.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      idChat: p.idChat,
      idThread: p.idThread || undefined,
      secret: p.secret,
      namespace: p.namespace,
      level: p.level,
      text: p.text,
      env: p.env || undefined,
      silent: p.silent || undefined,
      clean: p.clean || undefined,
    }),
  }, p.timeout)

  if (response.error) {
    return { result: { ok: false, status: 0, error: { code: 'ApiRequestFailed', message: response.error.message } } }
  }

  if (response.status >= 200 && response.status < 300 && isObject(response.body) && response.body.status === 'ok') {
    return { result: { ok: true, status: response.status }, raw: response.body }
  }

  const info = errorFromBody(response.status, response.body)
  return { result: { ok: false, status: response.status, error: { code: 'ApiRequestFailed', message: info.message } }, raw: response.body }
}

export interface LegacyOptions {
  chat?: { id?: number | string; secret?: string }
  idThread?: number
  env?: string
  silent?: boolean
  clean?: boolean
  level?: string
  url?: string
  /** Request timeout in ms. Default 5000. */
  timeout?: number
  /** Log validation errors with console.error. */
  debug?: boolean
  disabled?: boolean
  fetch?: typeof fetch
}

export interface LegacyError {
  error: { title: string; message: string; body?: unknown }
}

/**
 * @deprecated v1 API. Same signature as pushnotice 0.3.x. Use `new PushNotice({ key })` (API v2).
 *
 * Resolves to the server body (`{ status: 'ok', … }`) on success or `{ error: { title, message } }`.
 * Never throws and never sends invalid input.
 */
export function pnotice(namespace: string, options: LegacyOptions = {}) {
  return async (text: string, level: string | LegacyOptions = 'INFO', optionsInner: LegacyOptions = {}): Promise<Record<string, unknown> & Partial<LegacyError>> => {
    try {
      if (typeof level !== 'string') {
        optionsInner = { ...level }
        level = 'INFO'
      }

      const merged = { ...options, ...optionsInner }
      const lvl = merged.level ?? level
      const { result, raw } = await postV1({
        namespace,
        text,
        level: lvl,
        idChat: merged.chat?.id,
        secret: merged.chat?.secret,
        idThread: merged.idThread,
        env: merged.env,
        silent: merged.silent,
        clean: merged.clean,
        url: merged.url ?? V1_URL,
        timeout: merged.timeout ?? 5000,
        fetch: merged.fetch ?? globalThis.fetch,
        disabled: merged.disabled,
      })

      if (result.ok) return raw as Record<string, unknown>
      const error = { title: result.error!.code, message: result.error!.message, ...(raw === undefined ? {} : { body: raw }) }
      if (merged.debug) console.error('PushNotice:', error.message)
      return { error }
    } catch (error) {
      return { error: { title: 'ApiRequestFailed', message: (error as Error)?.message || 'Error sending Notification to PushNotice API' } }
    }
  }
}
