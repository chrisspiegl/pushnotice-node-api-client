import type { Button, ErrorInfo, LinkButton, NotifyOptions } from './types.js'
import { isObject } from './http.js'

const fail = (field: string, message: string): ErrorInfo => ({ code: 'invalid_input', message, field })

const isString = (v: unknown): v is string => typeof v === 'string'
const BUTTON_ACTIONS = new Set(['ack', 'mute:1h', 'mute:24h'])

function validateButton(b: unknown, field: string): ErrorInfo | undefined {
  if (!isObject(b)) return fail(field, `${field} must be an object`)
  if (!isString(b.text) || b.text.length === 0 || b.text.length > 64) return fail(field, `${field}.text must be 1..64 characters`)
  const kinds = ['url', 'copy', 'action'].filter(k => b[k] !== undefined)
  if (kinds.length !== 1) return fail(field, `${field} needs exactly one of url, copy, action`)
  if (kinds[0] === 'url' && (!isString(b.url) || !/^(https?|tg):\/\//i.test(b.url))) return fail(field, `${field}.url must be an http(s) URL`)
  if (kinds[0] === 'copy' && (!isString(b.copy) || b.copy.length === 0 || b.copy.length > 256)) return fail(field, `${field}.copy must be 1..256 characters`)
  if (kinds[0] === 'action' && (!isString(b.action) || !BUTTON_ACTIONS.has(b.action))) return fail(field, `${field}.action must be ack, mute:1h or mute:24h`)
  return undefined
}

function validateLink(l: unknown, field: string): ErrorInfo | undefined {
  if (!isObject(l) || !isString(l.url) || !/^https?:\/\//i.test(l.url)) return fail(field, `${field}.url must be an http(s) URL`)
  if (l.label !== undefined && (!isString(l.label) || l.label.length > 64)) return fail(field, `${field}.label must be at most 64 characters`)
  return undefined
}

const TO_HANDLE = /^[a-z0-9_-]{1,32}$/
const TO_MESSAGE = 'to handles are 1 to 32 characters a-z, 0-9, _ and -'

export function toEpochOrIso(value: Date | string | number): string | number | undefined {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString()
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string' && value.length > 0) return value
  return undefined
}

/**
 * Validates merged options and returns the JSON body for POST /v2/notify, or an error.
 * Mirrors the server rules so invalid input is never sent.
 */
export function buildNotifyBody(o: NotifyOptions): { body: Record<string, unknown> } | { error: ErrorInfo } {
  if (!isString(o.text) || o.text.length === 0) return { error: fail('text', 'text must be a non-empty string') }
  if (o.text.length > 32_768) return { error: fail('text', 'text must be at most 32768 characters') }

  const body: Record<string, unknown> = { text: o.text }

  if (o.title !== undefined) {
    if (!isString(o.title) || o.title.length > 256) return { error: fail('title', 'title must be a string of at most 256 characters') }
    body.title = o.title
  }

  if (o.level !== undefined) {
    if (!isString(o.level) || o.level.length === 0 || o.level.length > 10 || /[^a-z\d]/i.test(o.level)) {
      return { error: fail('level', 'level must be 1..10 alphanumeric characters') }
    }

    body.level = o.level.toLowerCase()
  }

  if (o.source !== undefined) {
    if (!isString(o.source) || o.source.length === 0 || o.source.length > 40 || /[^\w.:-]/.test(o.source)) {
      return { error: fail('source', 'source must be 1..40 characters of letters, digits and _ . : -') }
    }

    body.source = o.source
  }

  if (o.env !== undefined) {
    if (!isString(o.env) || o.env.length === 0 || o.env.length > 20 || /[^a-z\d]/i.test(o.env)) {
      return { error: fail('env', 'env must be 1..20 alphanumeric characters') }
    }

    body.env = o.env.toLowerCase()
  }

  if (o.type !== undefined) {
    if (!isString(o.type) || o.type.length === 0 || o.type.length > 64 || /[^a-z\d._:-]/i.test(o.type)) {
      return { error: fail('type', 'type must be 1..64 characters of letters, digits and . _ : -') }
    }

    body.type = o.type.toLowerCase()
  }

  if (o.to !== undefined) {
    // Same rule as the server: a string may hold comma separated handles; 1..5 handles of 1..32 [a-z0-9_-].
    const raw: unknown[] = Array.isArray(o.to) ? o.to : isString(o.to) ? o.to.split(',') : [o.to]
    if (!raw.every(isString)) return { error: fail('to', TO_MESSAGE) }
    const handles = (raw as string[]).map(h => h.trim().toLowerCase())
    if (handles.length === 0 || handles.length > 5) return { error: fail('to', 'to must be one handle or 1..5 handles') }
    if (!handles.every(h => TO_HANDLE.test(h))) return { error: fail('to', TO_MESSAGE) }

    body.to = o.to
  }

  if (o.format !== undefined) {
    if (!['markdown', 'html', 'plain'].includes(o.format)) return { error: fail('format', 'format must be markdown, html or plain') }
    body.format = o.format
  }

  if (o.rich !== undefined) {
    if (o.rich !== true && o.rich !== false && o.rich !== 'auto') return { error: fail('rich', 'rich must be true, false or auto') }
    body.rich = o.rich
  }

  if (o.images !== undefined) {
    if (!Array.isArray(o.images) || o.images.length === 0 || o.images.length > 10) return { error: fail('images', 'images must be an array of 1..10 https URLs') }
    for (const [i, url] of (o.images as unknown[]).entries()) {
      if (!isString(url) || url.length > 2048 || !isHttpsUrl(url)) return { error: fail(`images[${i}]`, `images[${i}] must be an https URL of at most 2048 characters`) }
    }

    body.images = o.images
  }

  if (o.buttons !== undefined) {
    if (!Array.isArray(o.buttons) || o.buttons.length > 3) return { error: fail('buttons', 'buttons must be an array of at most 3 rows') }
    for (const [r, row] of (o.buttons as Button[][]).entries()) {
      if (!Array.isArray(row) || row.length === 0 || row.length > 3) return { error: fail('buttons', `buttons[${r}] must be 1..3 buttons`) }
      for (const [i, button] of row.entries()) {
        const error = validateButton(button, `buttons[${r}][${i}]`)
        if (error) return { error }
      }
    }

    body.buttons = o.buttons
  }

  if (o.link !== undefined) {
    const links: unknown[] = Array.isArray(o.link) ? o.link : [o.link]
    if (links.length === 0 || links.length > 3) return { error: fail('link', 'link must be one link or an array of at most 3') }
    for (const [i, link] of links.entries()) {
      const error = validateLink(link, `link[${i}]`)
      if (error) return { error }
    }

    body.link = o.link as LinkButton | LinkButton[]
  }

  if (o.fingerprint !== undefined) {
    if (!isString(o.fingerprint) || o.fingerprint.length === 0 || o.fingerprint.length > 128) {
      return { error: fail('fingerprint', 'fingerprint must be 1..128 characters') }
    }

    body.fingerprint = o.fingerprint
  }

  if (o.dedupe !== undefined) {
    if (!Number.isInteger(o.dedupe) || o.dedupe < 0 || o.dedupe > 86_400) return { error: fail('dedupe', 'dedupe must be an integer from 0 to 86400') }
    body.dedupe = o.dedupe
  }

  for (const key of ['silent', 'clean'] as const) {
    if (o[key] !== undefined) {
      if (typeof o[key] !== 'boolean') return { error: fail(key, `${key} must be a boolean`) }
      body[key] = o[key]
    }
  }

  if (o.sentAt !== undefined) {
    const sentAt = toEpochOrIso(o.sentAt)
    if (sentAt === undefined) return { error: fail('sentAt', 'sentAt must be a valid Date, ISO string or epoch number') }
    body.sentAt = sentAt
  }

  if (o.expires_in !== undefined) {
    const e = o.expires_in
    const ok = typeof e === 'number'
      ? Number.isInteger(e) && e >= 60 && e <= 169_200
      : isString(e) && /^(\d+)([mh])$/.exec(e) !== null && (() => {
        const m = /^(\d+)([mh])$/.exec(e)!
        const minutes = Number(m[1]) * (m[2] === 'h' ? 60 : 1)
        return minutes >= 1 && minutes <= 47 * 60
      })()
    if (!ok) return { error: fail('expires_in', 'expires_in must be "<n>m" / "<n>h" (1m..47h) or integer seconds 60..169200') }
    body.expires_in = e
  }

  if (o.meta !== undefined) {
    let size = Number.POSITIVE_INFINITY
    try {
      size = isObject(o.meta) ? new TextEncoder().encode(JSON.stringify(o.meta)).length : size
    } catch { /* not serialisable */ }
    if (size > 4096) return { error: fail('meta', 'meta must be a JSON object of at most 4 KB') }
    body.meta = o.meta
  }

  if (o.idempotencyKey !== undefined && (!isString(o.idempotencyKey) || o.idempotencyKey.length === 0 || o.idempotencyKey.length > 255 || /[^\x20-\x7E]/.test(o.idempotencyKey))) {
    return { error: fail('idempotencyKey', 'idempotencyKey must be 1..255 printable ASCII characters') }
  }

  if (o.idempotency_key !== undefined) {
    if (!isString(o.idempotency_key) || o.idempotency_key.length === 0 || o.idempotency_key.length > 255 || /[^\x20-\x7E]/.test(o.idempotency_key)) {
      return { error: fail('idempotency_key', 'idempotency_key must be 1..255 printable ASCII characters') }
    }

    body.idempotency_key = o.idempotency_key
  }

  return { body }
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}
