export type Level = 'debug' | 'info' | 'success' | 'warn' | 'error' | 'critical' | (string & {})

export type ButtonAction = 'ack' | 'mute:1h' | 'mute:24h'

export type Button =
  | { text: string; url: string }
  | { text: string; copy: string }
  | { text: string; action: ButtonAction }

export interface LinkButton {
  url: string
  label?: string
}

export interface NotifyOptions {
  /** Message body (required for `send(options)`, or pass the text as first argument). */
  text?: string
  title?: string
  /** debug, info, success, warn, error, critical, or any `[a-z0-9]{1,10}` string. Default `info`. */
  level?: Level
  /** Overrides the client default `source`. */
  source?: string
  /** Overrides the client default `env`. */
  env?: string
  format?: 'markdown' | 'html' | 'plain'
  /**
   * Telegram rich message (headings, tables, lists, `<details>`, code blocks). `'auto'` (server default): rich only when
   * the text is too long for one classic message (over 4096) or `images` are given. `true`: always. `false`: never.
   */
  rich?: boolean | 'auto'
  /** 1..10 https image URLs. Links only: Telegram fetches them, Push Notice never downloads them. Makes `auto` go rich. */
  images?: string[]
  /** Rows (max 3) of buttons (max 3 per row). */
  buttons?: Button[][]
  /** Shorthand for one row of url buttons (max 3). */
  link?: LinkButton | LinkButton[]
  /** Grouping key for dedupe and mute. Default is derived by the server. */
  fingerprint?: string
  /** Seconds (0..86400) during which identical fingerprints collapse into one message. */
  dedupe?: number
  silent?: boolean
  /** No header line. */
  clean?: boolean
  /** When the event happened (Date, ISO string or epoch seconds/ms). */
  sentAt?: Date | string | number
  /** Auto-delete after this time: `"30m"`, `"2h"` or integer seconds (60..169200). */
  expires_in?: string | number
  /** Stored for the dashboard only (JSON, max 4 KB). */
  meta?: Record<string, unknown>
  /** Sent as `Idempotency-Key` header: retries with the same key never send twice. (In `notifyBatch` items it is sent as `idempotency_key` instead.) */
  idempotencyKey?: string
  /**
   * Client-chosen id, sent in the request body (v2 routing). The same key sent twice creates one
   * event; the repeat answers with the original id and `replayed: true`. Works per item in `notifyBatch`.
   */
  idempotency_key?: string
  /**
   * Event type, e.g. `billing.invoice_paid` (v2 routing). Max 64 chars of `[a-z0-9._:-]`, lowercased.
   * Matched by project routes and shown in the header after `source`.
   */
  type?: string
  /**
   * Destination handle or 1..5 handles (v2 routing). A wish, not an order:
   * unknown or not-allowed handles are dropped by the server with a warning on the event.
   */
  to?: string | string[]
}

/**
 * Deprecated v1 mode only: v1 clients additionally accept a per-call Telegram forum `topic`
 * (overrides the client `idThread`). Never sent by the v2 transport.
 */
export interface V1NotifyOptions extends NotifyOptions {
  topic?: number
}

/** Options accepted by `pn.info()` etc. (the level is fixed by the method). */
export type LevelOptions = Omit<NotifyOptions, 'text' | 'level'>
export type V1LevelOptions = Omit<V1NotifyOptions, 'text' | 'level'>

export interface ErrorInfo {
  code: string
  message: string
  field?: string
}

/** Public event id (`evt_` + 16 `[a-z0-9]`). Treat ids as opaque strings. */
export type EventId = `evt_${string}`
/** Public delivery id (`dlv_` + 16 `[a-z0-9]`). Treat ids as opaque strings. */
export type NotificationId = `dlv_${string}`
/** Public batch id (`bch_…`). */
export type BatchId = `bch_${string}`

export interface SendResult {
  ok: boolean
  /** HTTP status, or 0 when nothing was sent (invalid input, disabled, network error, timeout). */
  status: number
  /** Event id, a string like `evt_…`. Opaque. */
  id?: EventId | NotificationId | number | string
  /** True when the server recognised the `idempotency_key` and answered with the original id without sending again. */
  replayed?: boolean
  /** What the server did with it: `POST /v2/notify` answers 202 with status `accepted`. */
  state?: 'accepted'
  error?: ErrorInfo
  /** Seconds, set on HTTP 429 when the server sent `Retry-After`. */
  retryAfter?: number
}

/** One entry of `notifyBatch().items`, in the order the items were passed in. */
export type BatchItemResult =
  | { index: number; status: 'accepted'; id: EventId | NotificationId | string; replayed?: boolean }
  | { index: number; status: 'rejected'; error: ErrorInfo }

export interface BatchResult {
  /** True when the server accepted the batch (HTTP 202) with at least one accepted item. */
  ok: boolean
  /** HTTP status, or 0 when nothing was sent (all items invalid, disabled, network error, timeout). */
  status: number
  /** Batch id (`bch_…`). */
  batch?: BatchId | string
  accepted: number
  rejected: number
  /**
   * Per-item outcome with the index into the array you passed. Items rejected locally (invalid input) are
   * included as `rejected` and were never sent. If the request itself failed (`ok: false` with a network or
   * HTTP error) only locally rejected items are listed, unless the server answered with per-item errors
   * (HTTP 400 `batch_rejected`), which are then listed too.
   */
  items: BatchItemResult[]
  /** Set when the request as a whole failed (envelope error, all items invalid, 401, 429, network). */
  error?: ErrorInfo
  retryAfter?: number
}

export interface EventDelivery {
  id: NotificationId | string
  to?: string
  status: string
  route?: string | null
  forced?: boolean
  escalated?: boolean
  /** What went out to Telegram: `text`, `document` or `rich`; null until sent. */
  telegram_kind?: 'text' | 'document' | 'rich' | null
  [key: string]: unknown
}

export interface EventInfo {
  id: EventId | string
  status: string
  routed_at?: string | number | null
  warnings?: unknown[]
  deliveries?: EventDelivery[]
  [key: string]: unknown
}

export interface EventResult {
  ok: boolean
  status: number
  event?: EventInfo
  error?: ErrorInfo
  retryAfter?: number
}

export interface HeartbeatOptions {
  status?: 'ok' | 'fail'
  /** Last 4 KB are kept. */
  output?: string
}

export interface HeartbeatResult {
  ok: boolean
  status: number
  error?: ErrorInfo
}

export interface PushNoticeOptions {
  /** v2 key (`pn_live_…`). Enables v2 mode. */
  key?: string
  /** Default `source` (namespace) for every message. */
  source?: string
  /** Default environment, for example `production`. */
  env?: string
  /** Default `https://api.pushnotice.chat`. */
  baseUrl?: string
  /** Request timeout in ms. Default 5000. */
  timeout?: number
  /** When true nothing is sent; calls resolve `{ ok: false, status: 0, error: { code: 'disabled' } }`. */
  disabled?: boolean
  /** Log failed sends with `console.error`. */
  debug?: boolean
  /** Custom fetch (tests, proxies). Default global `fetch`. */
  fetch?: typeof fetch

  /** @deprecated v1 mode: chat id. Use a v2 `key`. */
  idChat?: number | string
  /** @deprecated v1 mode: chat secret. Use a v2 `key`. */
  secret?: string
  /** @deprecated v1 mode: forum topic id. */
  idThread?: number
}
