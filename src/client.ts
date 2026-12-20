import { errorFromBody, isObject, request } from './http.js'
import type { BatchItemResult, BatchResult, ErrorInfo, EventInfo, EventResult, HeartbeatOptions, HeartbeatResult, LevelOptions, NotifyOptions, PushNoticeOptions, SendResult, V1LevelOptions, V1NotifyOptions } from './types.js'
import { buildNotifyBody } from './validate.js'
import { postV1, V1_URL } from './v1.js'

const DEFAULT_BASE_URL = 'https://api.pushnotice.chat'
const DEFAULT_TIMEOUT = 5000

const failure = (error: ErrorInfo): SendResult => ({ ok: false, status: 0, error })
const batchFailure = (error: ErrorInfo, items: BatchItemResult[] = []): BatchResult => ({
  ok: false,
  status: 0,
  accepted: 0,
  rejected: items.length,
  items,
  error,
})
const retryAfterOf = (headers?: Headers): { retryAfter?: number } => {
  const raw = headers?.get('retry-after')
  const n = Number(raw)
  return raw && Number.isFinite(n) ? { retryAfter: n } : {}
}

const MAX_BATCH_ITEMS = 50
const MAX_BATCH_BYTES = 1_000_000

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
  async send(input: string | NotifyOptions | V1NotifyOptions): Promise<SendResult> {
    try {
      const result = await this.sendInner(input)
      if (!result.ok && this.o.debug) console.error('PushNotice:', result.error?.message)
      return result
    } catch (error) {
      return failure({ code: 'internal_error', message: (error as Error)?.message || 'unexpected error' })
    }
  }

  debug(text: string | Error, options?: V1LevelOptions | LevelOptions) { return this.level('debug', text, options) }
  info(text: string | Error, options?: V1LevelOptions | LevelOptions) { return this.level('info', text, options) }
  success(text: string | Error, options?: V1LevelOptions | LevelOptions) { return this.level('success', text, options) }
  warn(text: string | Error, options?: V1LevelOptions | LevelOptions) { return this.level('warn', text, options) }
  /** Accepts text or an `Error` (name, message and top of the stack are formatted, sent as plain text). */
  error(textOrError: string | Error | unknown, options?: V1LevelOptions | LevelOptions) { return this.level('error', textOrError, options) }
  critical(textOrError: string | Error | unknown, options?: V1LevelOptions | LevelOptions) { return this.level('critical', textOrError, options) }

  /**
   * Send several independent notifications in one call (`POST /v2/notify/batch`, 1..50 items, internal beta).
   * Valid items are accepted, invalid ones are reported per item (also locally: invalid input is never sent).
   * Use `idempotency_key` per item to make resending the whole batch safe. Never throws.
   */
  async notifyBatch(items: Array<string | NotifyOptions>): Promise<BatchResult> {
    try {
      return await this.notifyBatchInner(items)
    } catch (error) {
      return batchFailure({ code: 'internal_error', message: (error as Error)?.message || 'unexpected error' })
    }
  }

  /** Look up an event (`GET /v2/events/:id`, internal beta): status, warnings and deliveries. Same project only. Never throws. */
  async getEvent(id: string): Promise<EventResult> {
    try {
      if (this.o.disabled) return failure({ code: 'disabled', message: 'disabled, not sending' })
      if (this.mode !== 'v2') return failure({ code: 'not_configured', message: 'getEvent needs a v2 `key`' })
      if (typeof id !== 'string' || id.length === 0 || id.length > 128) return failure({ code: 'invalid_input', field: 'id', message: 'id must be a non-empty event id like evt_…' })

      const response = await request(this.fetchImpl, `${this.baseUrl}/v2/events/${encodeURIComponent(id)}`, {
        method: 'GET',
        headers: { authorization: `Bearer ${this.o.key}` },
      }, this.timeout)
      if (response.error) return failure(response.error)
      if (response.status >= 200 && response.status < 300 && isObject(response.body)) {
        return { ok: true, status: response.status, event: response.body as EventInfo }
      }

      return {
        ok: false,
        status: response.status,
        error: response.status >= 200 && response.status < 300
          ? { code: 'invalid_response', message: 'unexpected response body' }
          : errorFromBody(response.status, response.body),
        ...retryAfterOf(response.headers),
      }
    } catch (error) {
      return failure({ code: 'internal_error', message: (error as Error)?.message || 'unexpected error' })
    }
  }

  /** Ping a heartbeat by token (`pn_hrtbt_…`) or full URL. v2 only. Never throws. */
  async heartbeat(tokenOrUrl: string, options: HeartbeatOptions = {}): Promise<HeartbeatResult> {
    try {
      if (this.o.disabled) return failure({ code: 'disabled', message: 'disabled, not sending' })
      if (typeof tokenOrUrl !== 'string' || tokenOrUrl.length === 0) return failure({ code: 'invalid_input', field: 'token', message: 'heartbeat token or URL is required' })
      if (options.status !== undefined && options.status !== 'ok' && options.status !== 'fail') return failure({ code: 'invalid_input', field: 'status', message: 'status must be ok or fail' })
      if (options.output !== undefined && typeof options.output !== 'string') return failure({ code: 'invalid_input', field: 'output', message: 'output must be a string' })

      let url: string
      if (/^https?:\/\//i.test(tokenOrUrl)) {
        url = tokenOrUrl
      } else if (/^pn_hrtbt_[A-Za-z0-9]+$/.test(tokenOrUrl)) {
        url = `${this.baseUrl}/v2/heartbeat/${tokenOrUrl}`
      } else {
        return failure({ code: 'invalid_input', field: 'token', message: 'heartbeat token must look like pn_hrtbt_… or be an http(s) URL' })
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

  private async notifyBatchInner(items: Array<string | NotifyOptions>): Promise<BatchResult> {
    if (this.o.disabled) return batchFailure({ code: 'disabled', message: 'disabled, not sending' })
    if (this.mode !== 'v2') return batchFailure({ code: 'not_configured', message: 'notifyBatch needs a v2 `key`' })
    if (!Array.isArray(items) || items.length === 0 || items.length > MAX_BATCH_ITEMS) {
      return batchFailure({ code: 'invalid_input', field: 'notifications', message: `a batch needs 1..${MAX_BATCH_ITEMS} items` })
    }

    const local: BatchItemResult[] = []
    const sent: Array<{ index: number; body: Record<string, unknown> }> = []
    for (const [index, input] of items.entries()) {
      const options: NotifyOptions = typeof input === 'string' ? { text: input } : isObject(input) ? input : {}
      const { idempotencyKey, ...rest } = options
      const built = buildNotifyBody({
        ...rest,
        // The Idempotency-Key header is not used on batch; the per-item body field replaces it.
        idempotency_key: options.idempotency_key ?? idempotencyKey,
        source: options.source ?? this.o.source,
        env: options.env ?? this.o.env,
      })
      if ('error' in built) local.push({ index, status: 'rejected', error: built.error })
      else sent.push({ index, body: built.body })
    }

    if (sent.length === 0) {
      return { ...batchFailure({ code: 'all_invalid', message: 'every item is invalid, nothing was sent' }, local) }
    }

    const payload = JSON.stringify({ notifications: sent.map(s => s.body) })
    if (new TextEncoder().encode(payload).length > MAX_BATCH_BYTES) {
      return batchFailure({ code: 'payload_too_large', field: 'notifications', message: 'a batch body must be at most 1 MB' }, local)
    }

    const response = await request(this.fetchImpl, `${this.baseUrl}/v2/notify/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.o.key}` },
      body: payload,
    }, this.timeout)

    if (response.error) return batchFailure(response.error, local)

    const ok2xx = response.status >= 200 && response.status < 300
    const body = isObject(response.body) ? response.body : undefined
    // The server lists per-item outcomes on 202 and also on a 400 where every sent item was rejected.
    const remote = body && Array.isArray(body.items) ? batchItemsFrom(body.items, sent, response.status) : undefined
    const merged = remote ? [...local, ...remote].sort((a, b) => a.index - b.index) : local
    const counts = {
      accepted: merged.filter(m => m.status === 'accepted').length,
      rejected: merged.filter(m => m.status === 'rejected').length,
    }

    if (ok2xx && body && remote) {
      return {
        ok: true,
        status: response.status,
        ...(typeof body.batch === 'string' ? { batch: body.batch } : {}),
        ...counts,
        items: merged,
      }
    }

    return {
      ...batchFailure(ok2xx ? { code: 'invalid_response', message: 'unexpected response body' } : errorFromBody(response.status, response.body), local),
      ...(remote ? { ...counts, items: merged } : {}),
      status: response.status,
      ...retryAfterOf(response.headers),
    }
  }

  private level(level: string, textOrError: unknown, options: V1LevelOptions | LevelOptions = {}): Promise<SendResult> {
    if (textOrError instanceof Error || (typeof textOrError !== 'string' && textOrError !== undefined)) {
      return this.send({ format: 'plain', ...options, text: formatError(textOrError), level })
    }

    return this.send({ ...options, text: textOrError as string, level })
  }

  private async sendInner(input: string | NotifyOptions | V1NotifyOptions): Promise<SendResult> {
    if (this.o.disabled) return failure({ code: 'disabled', message: 'disabled, not sending' })
    if (this.mode === 'none') return failure({ code: 'not_configured', message: 'pass a v2 `key` (or, deprecated, idChat + secret)' })

    const options: V1NotifyOptions = typeof input === 'string' ? { text: input } : isObject(input) ? input : {}
    const merged: V1NotifyOptions = {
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
        ...(body.replayed === true ? { replayed: true } : {}),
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
  private async sendV1(o: V1NotifyOptions): Promise<SendResult> {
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

/** Maps the server's per-item outcomes (indexes into the items sent) back to the caller's indexes. */
function batchItemsFrom(raws: unknown[], sent: Array<{ index: number }>, status: number): BatchItemResult[] {
  const out: BatchItemResult[] = []
  for (const [i, raw] of raws.entries()) {
    if (!isObject(raw)) continue
    const sentIndex = typeof raw.index === 'number' ? raw.index : i
    const index = sent[sentIndex]?.index ?? sentIndex
    if (raw.status === 'accepted') {
      out.push({ index, status: 'accepted', id: raw.id as string, ...(raw.replayed === true ? { replayed: true } : {}) })
    } else {
      out.push({ index, status: 'rejected', error: isObject(raw.error) ? errorFromBody(status, { error: raw.error }) : { code: 'rejected', message: 'item rejected' } })
    }
  }

  return out
}
