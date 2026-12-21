import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PushNotice, formatError } from '../src/index.js'
import { mockFetch } from './helpers.js'

const key = 'pn_live_test'

test('send(text) posts to /v2/notify with bearer key and defaults', async () => {
  const m = mockFetch({ status: 202, body: { id: 42, status: 'accepted' } })
  const pn = new PushNotice({ key, source: 'api', env: 'Production', fetch: m.fetch })
  const r = await pn.send('hello')
  assert.deepEqual(r, { ok: true, status: 202, id: 42, state: 'accepted' })
  assert.equal(m.calls[0].url, 'https://api.pushnotice.chat/v2/notify')
  assert.equal(m.calls[0].init.method, 'POST')
  assert.equal(m.calls[0].headers.authorization, `Bearer ${key}`)
  assert.deepEqual(m.calls[0].body, { text: 'hello', source: 'api', env: 'production' })
})

test('baseUrl is honoured, trailing slash trimmed', async () => {
  const m = mockFetch({})
  await new PushNotice({ key, baseUrl: 'https://staging.example.com/', fetch: m.fetch }).send('x')
  assert.equal(m.calls[0].url, 'https://staging.example.com/v2/notify')
})

test('level helpers set level; options pass through', async () => {
  const m = mockFetch({})
  const pn = new PushNotice({ key, fetch: m.fetch })
  for (const l of ['debug', 'info', 'success', 'warn', 'error', 'critical'] as const) {
    await pn[l]('t', { title: 'T', silent: true })
    assert.equal(m.calls.at(-1)!.body.level, l)
  }

  assert.equal(m.calls.at(-1)!.body.title, 'T')
  assert.equal(m.calls.at(-1)!.body.silent, true)
})

test('all documented fields are forwarded and idempotencyKey becomes a header', async () => {
  const m = mockFetch({})
  const pn = new PushNotice({ key, fetch: m.fetch })
  const r = await pn.send({
    text: 'deploy',
    title: 'Deploy',
    level: 'WARN',
    buttons: [[{ text: 'Ack', action: 'ack' }, { text: 'Copy', copy: 'abc' }, { text: 'Open', url: 'https://a.b' }]],
    link: { url: 'https://a.b/run', label: 'Run' },
    fingerprint: 'fp',
    dedupe: 60,
    clean: true,
    format: 'plain',
    expires_in: '2h',
    meta: { a: 1 },
    sentAt: new Date('2026-01-01T00:00:00Z'),
    idempotencyKey: 'abc-123',
  })
  assert.equal(r.ok, true)
  const { body, headers } = m.calls[0]
  assert.equal(headers['idempotency-key'], 'abc-123')
  assert.equal(body.level, 'warn')
  assert.equal(body.sentAt, '2026-01-01T00:00:00.000Z')
  assert.equal(body.expires_in, '2h')
  assert.equal(body.idempotencyKey, undefined)
  assert.deepEqual(body.meta, { a: 1 })
})

test('invalid input is never sent (no debug flag needed)', async () => {
  const m = mockFetch({})
  const pn = new PushNotice({ key, fetch: m.fetch })
  const bad: Array<[any, string]> = [
    ['', 'text'],
    [{ text: undefined }, 'text'],
    [{ text: 'x'.repeat(32_769) }, 'text'],
    [{ text: 'x', level: 'not valid!' }, 'level'],
    [{ text: 'x', source: 'a b' }, 'source'],
    [{ text: 'x', dedupe: 100_000 }, 'dedupe'],
    [{ text: 'x', expires_in: '48h' }, 'expires_in'],
    [{ text: 'x', buttons: [[{ text: 'a' }]] }, 'buttons[0][0]'],
    [{ text: 'x', buttons: [[{ text: 'a', action: 'nope' }]] }, 'buttons[0][0]'],
    [{ text: 'x', meta: { big: 'y'.repeat(5000) } }, 'meta'],
    [{ text: 'x', link: { url: 'javascript:alert(1)' } }, 'link[0]'],
    [{ text: 'x', silent: 'yes' }, 'silent'],
    [undefined, 'text'],
  ]
  for (const [input, field] of bad) {
    const r = await pn.send(input)
    assert.equal(r.ok, false, JSON.stringify(input)?.slice(0, 60))
    assert.equal(r.status, 0)
    assert.equal(r.error?.code, 'invalid_input')
    assert.equal(r.error?.field, field)
  }

  assert.equal(m.calls.length, 0)
})

test('error(err) formats name, message and top of stack; supports plain text too', async () => {
  const m = mockFetch({})
  const pn = new PushNotice({ key, fetch: m.fetch })
  function boom() { return new TypeError('x is not a function') }
  await pn.error(boom(), { title: 'API' })
  const { body } = m.calls[0]
  assert.equal(body.level, 'error')
  assert.equal(body.format, 'plain')
  assert.equal(body.title, 'API')
  assert.match(body.text, /^TypeError: x is not a function\n {2}at /)
  assert.ok(body.text.split('\n').length <= 7)

  const big = new Error('m'.repeat(10_000))
  assert.ok(formatError(big).length < 3500)
  assert.equal(formatError('plain string'), 'plain string')
  assert.equal(formatError({ a: 1 }), '{"a":1}')

  await pn.error('just text')
  assert.equal(m.calls[1].body.text, 'just text')
  assert.equal(m.calls[1].body.format, undefined)
})

test('server errors resolve (never throw) with code, message, field', async () => {
  const m = mockFetch({ status: 400, body: { error: { code: 'invalid_field', message: 'bad', field: 'text' } } })
  const r = await new PushNotice({ key, fetch: m.fetch }).send('x')
  assert.deepEqual(r, { ok: false, status: 400, error: { code: 'invalid_field', message: 'bad', field: 'text' } })
})

test('401, 409, 413 and non-JSON error bodies', async () => {
  for (const status of [401, 409, 413, 502]) {
    const m = mockFetch({ status, body: status === 502 ? '<html>bad gateway</html>' : { error: { code: `c${status}`, message: 'm' } } })
    const r = await new PushNotice({ key, fetch: m.fetch }).send('x')
    assert.equal(r.ok, false)
    assert.equal(r.status, status)
    assert.equal(r.error?.code, status === 502 ? 'http_502' : `c${status}`)
  }
})

test('429 exposes retryAfter', async () => {
  const m = mockFetch({ status: 429, body: { error: { code: 'rate_limited', message: 'slow' } }, headers: { 'retry-after': '12' } })
  const r = await new PushNotice({ key, fetch: m.fetch }).send('x')
  assert.equal(r.status, 429)
  assert.equal(r.retryAfter, 12)
})

test('network error and timeout resolve instead of throwing', async () => {
  const net = await new PushNotice({ key, fetch: mockFetch({ throws: new Error('ECONNRESET') }).fetch }).send('x')
  assert.deepEqual(net, { ok: false, status: 0, error: { code: 'network_error', message: 'ECONNRESET' } })

  const t0 = Date.now()
  const slow = await new PushNotice({ key, timeout: 50, fetch: mockFetch({ hang: true }).fetch }).send('x')
  assert.equal(slow.error?.code, 'timeout')
  assert.ok(Date.now() - t0 < 2000)
})

test('default timeout is 5 s (AbortSignal.timeout passed to fetch)', async () => {
  const m = mockFetch({})
  await new PushNotice({ key, fetch: m.fetch }).send('x')
  assert.ok(m.calls[0].init.signal instanceof AbortSignal)
})

test('disabled and missing config never call fetch', async () => {
  const m = mockFetch({})
  assert.equal((await new PushNotice({ key, disabled: true, fetch: m.fetch }).send('x')).error?.code, 'disabled')
  assert.equal((await new PushNotice({ fetch: m.fetch }).send('x')).error?.code, 'not_configured')
  assert.equal(m.calls.length, 0)
})

test('heartbeat by token and by URL, with status and output', async () => {
  const m = mockFetch({ status: 200, body: { ok: true } })
  const pn = new PushNotice({ key, fetch: m.fetch })
  assert.deepEqual(await pn.heartbeat('pn_hrtbt_Xq3v9KpL2mN8rT4wY6zB1cD5fG7hJ0kM2nP4qR6s0EWy3k', { status: 'fail', output: 'boom' }), { ok: true, status: 200 })
  assert.equal(m.calls[0].url, 'https://api.pushnotice.chat/v2/heartbeat/pn_hrtbt_Xq3v9KpL2mN8rT4wY6zB1cD5fG7hJ0kM2nP4qR6s0EWy3k')
  assert.deepEqual(m.calls[0].body, { status: 'fail', output: 'boom' })
  assert.equal(m.calls[0].headers.authorization, undefined)

  await pn.heartbeat('https://api.pushnotice.chat/v2/heartbeat/pn_hrtbt_xy')
  assert.equal(m.calls[1].url, 'https://api.pushnotice.chat/v2/heartbeat/pn_hrtbt_xy')

  const tail = await pn.heartbeat('pn_hrtbt_ab', { output: `${'a'.repeat(5000)}END` })
  assert.equal(tail.ok, true)
  assert.equal(m.calls[2].body.output.length, 4096)
  assert.ok(m.calls[2].body.output.endsWith('END'))

  assert.equal((await pn.heartbeat('nonsense')).error?.code, 'invalid_input')
  assert.equal((await pn.heartbeat('pn_hb_ab')).error?.code, 'invalid_input') // old prefix
  assert.equal((await pn.heartbeat('pn_hrtbt_a_b')).error?.code, 'invalid_input')
  assert.equal((await pn.heartbeat('pn_hrtbt_ab', { status: 'weird' as any })).error?.code, 'invalid_input')
  assert.equal(m.calls.length, 3)

  const down = await new PushNotice({ key, fetch: mockFetch({ status: 404, body: { error: { code: 'not_found', message: 'nope' } } }).fetch }).heartbeat('pn_hrtbt_ab')
  assert.deepEqual(down, { ok: false, status: 404, error: { code: 'not_found', message: 'nope' } })
})

test('chat and topic are no longer options and are never sent', async () => {
  const m = mockFetch({})
  const pn = new PushNotice({ key, fetch: m.fetch })
  await pn.send({ text: 'x', to: 'chris', topic: 5, chat: 1 } as any)
  const body = m.calls[0].body
  assert.equal(body.to, 'chris')
  assert.equal('topic' in body, false)
  assert.equal('chat' in body, false)
})

test('rich and images are forwarded and validated locally', async () => {
  const m = mockFetch({})
  const pn = new PushNotice({ key, fetch: m.fetch })
  await pn.send({ text: '## Report', rich: true, images: ['https://example.com/a.png'] })
  assert.equal(m.calls[0].body.rich, true)
  assert.deepEqual(m.calls[0].body.images, ['https://example.com/a.png'])
  await pn.send({ text: 'x', rich: 'auto' })
  assert.equal(m.calls[1].body.rich, 'auto')

  for (const bad of [{ rich: 'yes' }, { images: [] }, { images: ['http://example.com/a.png'] }, { images: Array(11).fill('https://e.com/a.png') }, { images: ['not a url'] }]) {
    const r = await pn.send({ text: 'x', ...(bad as object) })
    assert.equal(r.ok, false)
    assert.equal(r.error?.code, 'invalid_input')
  }

  assert.equal(m.calls.length, 2)
})
