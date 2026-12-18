import type { ErrorInfo } from './types.js'

export interface HttpResult {
  status: number
  body: unknown
  headers?: Headers
  error?: ErrorInfo
}

/** One fetch with timeout. Never throws. `status` 0 means no HTTP response. */
export async function request(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeout: number,
): Promise<HttpResult> {
  try {
    const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeout) })
    const raw = await response.text().catch(() => '')
    let body: unknown
    try {
      body = raw ? JSON.parse(raw) : undefined
    } catch {
      body = raw
    }

    return { status: response.status, body, headers: response.headers }
  } catch (error) {
    const name = (error as { name?: string })?.name
    if (name === 'TimeoutError' || name === 'AbortError') {
      return { status: 0, body: undefined, error: { code: 'timeout', message: `request timed out after ${timeout} ms` } }
    }

    return { status: 0, body: undefined, error: { code: 'network_error', message: (error as Error)?.message || 'network error' } }
  }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Pull `{ error: { code, message, field } }` out of a v2 error body, or fall back to the status. */
export function errorFromBody(status: number, body: unknown): ErrorInfo {
  if (isObject(body) && isObject(body.error)) {
    const e = body.error
    return {
      code: typeof e.code === 'string' ? e.code : `http_${status}`,
      message: typeof e.message === 'string' ? e.message : `request failed with status ${status}`,
      ...(typeof e.field === 'string' ? { field: e.field } : {}),
    }
  }

  if (isObject(body) && typeof body.message === 'string') {
    return { code: `http_${status}`, message: body.message }
  }

  return { code: `http_${status}`, message: `request failed with status ${status}` }
}
