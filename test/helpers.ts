export interface Call { url: string; init: RequestInit; body: any; headers: Record<string, string> }

/** Mock fetch that records calls and answers with the queued responses (last one repeats). */
export function mockFetch(...responses: Array<{ status?: number; body?: unknown; headers?: Record<string, string>; throws?: Error; hang?: boolean }>) {
  const calls: Call[] = []
  const fn = (async (url: string, init: RequestInit) => {
    const r = responses[Math.min(calls.length, responses.length - 1)] ?? { status: 202, body: { id: 1, status: 'accepted' } }
    calls.push({
      url: String(url),
      init,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      headers: Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])),
    })
    if (r.throws) throw r.throws
    if (r.hang) {
      // AbortSignal.timeout() timers are unref'd on Node 22, so keep the loop alive until the signal fires.
      const keepAlive = setInterval(() => {}, 1000)
      try {
        await new Promise((_, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal!.reason))
        })
      } finally {
        clearInterval(keepAlive)
      }
    }

    return new Response(r.body === undefined ? '' : typeof r.body === 'string' ? r.body : JSON.stringify(r.body), {
      status: r.status ?? 202,
      headers: r.headers,
    })
  }) as unknown as typeof fetch
  return { fetch: fn, calls }
}
