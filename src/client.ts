import { errorFromBody, isObject, request } from './http.js'
import type { ErrorInfo, HeartbeatOptions, HeartbeatResult, LevelOptions, NotifyOptions, PushNoticeOptions, SendResult } from './types.js'
import { buildNotifyBody } from './validate.js'
import { postV1, V1_URL } from './v1.js'

const DEFAULT_BASE_URL = 'https://api.pushnotice.chat'
const DEFAULT_TIMEOUT = 5000

const failure = (error: ErrorInfo): SendResult => ({ ok: false, status: 0, error })

/**
 * Formats an error for a notification: `Name: message` plus the top of the stack.
 * Stays well below Telegram's 4096 character limit.
 */
export function formatError(error: unknown, maxStackLines = 6): string {
  if (error instanceof Error) {
    const message = error.message.length > 1500 ? `${error.message.slice(0, 1500)}…` : error.message
    const frames = (error.stack ?? '')
      .split('\n')
      .filter(line => /^\s*at\s/.test(line))
      .slice(0, maxStackLines)
      .map(line => `  ${line.trim().slice(0, 200)}`)
    return [`${error.name}: ${message}`, ...frames].join('\n')
  }

  let text: string
  try {
    text = typeof error === 'string' ? error : JSON.stringify(error) ?? String(error)
  } catch {
    text = String(error)
  }

  return text.length > 3000 ? `${text.slice(0, 3000)}…` : text
}

export class PushNotice {
  /** `v2` when a key is set, `v1` (deprecated) when idChat + secret are set, otherwise `none` (every call fails with `not_configured`). */
  readonly mode: 'v2' | 'v1' | 'none'
  private readonly o: PushNoticeOptions
  private readonly fetchImpl: typeof fetch
  private readonly baseUrl: string
  private readonly timeout: number

  constructor(options: PushNoticeOptions = {}) {
    this.o = { ...options }
    this.fetchImpl = options.fetch ?? globalThis.fetch
    this.timeout = Number.isFinite(options.timeout) && options.timeout! > 0 ? options.timeout! : DEFAULT_TIMEOUT
    if (typeof options.key === 'string' && options.key.length > 0) {
      this.mode = 'v2'
      this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    } else if (options.idChat !== undefined && options.secret !== undefined) {
      this.mode = 'v1'
      this.baseUrl = options.baseUrl ? `${options.baseUrl.replace(/\/+$/, '')}/api/v1/chatnotice` : V1_URL
    } else {
      this.mode = 'none'
      this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    }
  }

  /** Send a message. Never throws; resolves `{ ok, status, id?, error? }`. */
  async send(input: string | NotifyOptions): Promise<SendResult> {
    try {
      const result = await this.sendInner(input)
      if (!result.ok && this.o.debug) console.error('PushNotice:', result.error?.message)
      return result
    } catch (error) {
      return failure({ code: 'internal_error', message: (error as Error)?.message || 'unexpected error' })
    }
  }

  debug(text: string | Error, options?: LevelOptions) { return this.level('debug', text, options) }
  info(text: string | Error, options?: LevelOptions) { return this.level('info', text, options) }
  success(text: string | Error, options?: LevelOptions) { return this.level('success', text, options) }
  warn(text: string | Error, options?: LevelOptions) { return this.level('warn', text, options) }
  /** Accepts text or an `Error` (name, message and top of the stack are formatted, sent as plain text). */
  error(textOrError: string | Error | unknown, options?: LevelOptions) { return this.level('error', textOrError, options) }
  critical(textOrError: string | Error | unknown, options?: LevelOptions) { return this.level('critical', textOrError, options) }

  /** Ping a heartbeat by token (`pn_hb_…`) or full URL. v2 only. Never throws. */
  async heartbeat(tokenOrUrl: string, options: HeartbeatOptions = {}): Promise<HeartbeatResult> {
    try {
      if (this.o.disabled) return failure({ code: 'disabled', message: 'disabled, not sending' })
      if (typeof tokenOrUrl !== 'string' || tokenOrUrl.length === 0) return failure({ code: 'invalid_input', field: 'token', message: 'heartbeat token or URL is required' })
      if (options.status !== undefined && options.status !== 'ok' && options.status !== 'fail') return failure({ code: 'invalid_input', field: 'status', message: 'status must be ok or fail' })
      if (options.output !== undefined && typeof options.output !== 'string') return failure({ code: 'invalid_input', field: 'output', message: 'output must be a string' })

      let url: string
      if (/^https?:\/\//i.test(tokenOrUrl)) {
        url = tokenOrUrl
      } else if (/^pn_hb_[\w-]+$/.test(tokenOrUrl)) {
        url = `${this.baseUrl}/v2/heartbeat/${tokenOrUrl}`
      } else {
        return failure({ code: 'invalid_input', field: 'token', message: 'heartbeat token must look like pn_hb_… or be an http(s) URL' })
      }

      const output = options.output && options.output.length > 4096 ? options.output.slice(-4096) : options.output
      const response = await request(this.fetchImpl, url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: options.status, output }),
      }, this.timeout)
      if (response.error) return failure(response.error)
      if (response.status >= 200 && response.status < 300) return { ok: true, status: response.status }
      return { ok: false, status: response.status, error: errorFromBody(response.status, response.body) }
    } catch (error) {
      return failure({ code: 'internal_error', message: (error as Error)?.message || 'unexpected error' })
    }
  }

  private level(level: string, textOrError: unknown, options: LevelOptions = {}): Promise<SendResult> {
    if (textOrError instanceof Error || (typeof textOrError !== 'string' && textOrError !== undefined)) {
      return this.send({ format: 'plain', ...options, text: formatError(textOrError), level })
    }

    return this.send({ ...options, text: textOrError as string, level })
  }

  private async sendInner(input: string | NotifyOptions): Promise<SendResult> {
    if (this.o.disabled) return failure({ code: 'disabled', message: 'disabled, not sending' })
    if (this.mode === 'none') return failure({ code: 'not_configured', message: 'pass a v2 `key` (or, deprecated, idChat + secret)' })

    const options: NotifyOptions = typeof input === 'string' ? { text: input } : isObject(input) ? input : {}
    const merged: NotifyOptions = {
      ...options,
      source: options.source ?? this.o.source,
      env: options.env ?? this.o.env,
    }

    if (this.mode === 'v1') return this.sendV1(merged)

    const built = buildNotifyBody(merged)
    if ('error' in built) return failure(built.error)

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${this.o.key}`,
    }
    if (merged.idempotencyKey) headers['idempotency-key'] = merged.idempotencyKey

    const response = await request(this.fetchImpl, `${this.baseUrl}/v2/notify`, {
      method: 'POST',
      headers,
      body: JSON.stringify(built.body),
    }, this.timeout)

    if (response.error) return failure(response.error)

    if (response.status >= 200 && response.status < 300) {
      const body = isObject(response.body) ? response.body : {}
      return {
        ok: true,
        status: response.status,
        ...(body.id === undefined ? {} : { id: body.id as number | string }),
        ...(typeof body.status === 'string' ? { state: body.status as SendResult['state'] } : {}),
      }
    }

    const retryAfter = Number(response.headers?.get('retry-after'))
    return {
      ok: false,
      status: response.status,
      error: errorFromBody(response.status, response.body),
      ...(Number.isFinite(retryAfter) && response.headers?.get('retry-after') ? { retryAfter } : {}),
    }
  }

  /** Deprecated v1 transport: title/buttons/link/etc. are v2-only and ignored. */
  private async sendV1(o: NotifyOptions): Promise<SendResult> {
    const { result } = await postV1({
      namespace: o.source,
      text: o.text,
      level: (o.level ?? 'info'),
      idChat: this.o.idChat,
      secret: this.o.secret,
      idThread: o.topic ?? this.o.idThread,
      env: o.env,
      silent: o.silent,
      clean: o.clean,
      url: this.baseUrl,
      timeout: this.timeout,
      fetch: this.fetchImpl,
    })
    return result
  }
}
