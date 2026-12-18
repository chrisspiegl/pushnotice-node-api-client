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
  /** Telegram forum topic id. */
  topic?: number
  /** Chat id; must equal the key's chat. Normally not needed. */
  chat?: number
  format?: 'markdown' | 'html' | 'plain'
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
  /** Sent as `Idempotency-Key` header: retries with the same key never send twice. */
  idempotencyKey?: string
}

/** Options accepted by `pn.info()` etc. (the level is fixed by the method). */
export type LevelOptions = Omit<NotifyOptions, 'text' | 'level'>

export interface ErrorInfo {
  code: string
  message: string
  field?: string
}

export interface SendResult {
  ok: boolean
  /** HTTP status, or 0 when nothing was sent (invalid input, disabled, network error, timeout). */
  status: number
  /** Notification id (v2). */
  id?: number | string
  /** v2 only: what the server did with it. */
  state?: 'queued' | 'collapsed' | 'muted'
  error?: ErrorInfo
  /** Seconds, set on HTTP 429 when the server sent `Retry-After`. */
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
