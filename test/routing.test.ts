import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PushNotice } from '../src/index.js'
import { mockFetch } from './helpers.js'

const key = 'pn_live_test'

test('type is lowercased and to accepts a string or an array', async () => {
  const m = mockFetch({ status: 202, body: { id: 'evt_abc', status: 'accepted' } })
  const pn = new PushNotice({ key, fetch: m.fetch })
  const r = await pn.send({ text: 'x', type: 'Billing.Invoice_Paid', to: 'chris' })
  assert.deepEqual(r, { ok: true, status: 202, id: 'evt_abc', state: 'accepted' as any })
  assert.equal(m.calls[0].body.type, 'billing.invoice_paid')
  assert.equal(m.calls[0].body.to, 'chris')
  await pn.send({ text: 'x', to: ['a', 'b'] })
  assert.deepEqual(m.calls[1].body.to, ['a', 'b'])
})

test('type and to are validated locally and never sent when invalid', async () => {
  const m = mockFetch({})
  const pn = new PushNotice({ key, fetch: m.fetch })
  for (const [o, field] of [
    [{ type: 'bad type' }, 'type'],
    [{ type: 'a'.repeat(65) }, 'type'],
    [{ type: '' }, 'type'],
    [{ to: [] }, 'to'],
    [{ to: ['a', 'b', 'c', 'd', 'e', 'f'] }, 'to'],
    [{ to: ['ok', ''] }, 'to'],
    [{ to: 'has space' }, 'to'],
    [{ to: 'a.b' }, 'to'],
    [{ to: 'a'.repeat(33) }, 'to'],
    [{ to: 'a,b,c,d,e,f' }, 'to'],
    [{ to: 'ok,' }, 'to'],
    [{ to: [1] as any }, 'to'],
    [{ idempotency_key: '' }, 'idempotency_key'],
    [{ idempotency_key: 'é' }, 'idempotency_key'],
  ] as const) {
    const r = await pn.send({ text: 'x', ...(o as object) })
    assert.equal(r.ok, false)
    assert.equal(r.status, 0)
    assert.equal(r.error?.code, 'invalid_input')
    assert.equal(r.error?.field, field)
  }

  assert.equal(m.calls.length, 0)
})

test('body idempotency_key is sent in the body; replayed is surfaced', async () => {
  const m = mockFetch({ status: 202, body: { id: 'evt_1', status: 'accepted', replayed: true } })
  const r = await new PushNotice({ key, fetch: m.fetch }).send({ text: 'x', idempotency_key: 'invoice-2041-paid' })
  assert.equal(m.calls[0].body.idempotency_key, 'invoice-2041-paid')
  assert.equal(m.calls[0].headers['idempotency-key'], undefined)
  assert.equal(r.replayed, true)
  assert.equal(r.id, 'evt_1')
})

test('without type/to the body is unchanged (backwards compatible)', async () => {
  const m = mockFetch({})
  await new PushNotice({ key, source: 's', fetch: m.fetch }).send('hello')
  assert.deepEqual(m.calls[0].body, { text: 'hello', source: 's' })
})

test('v1 mode ignores type and to', async () => {
  const m = mockFetch({ status: 200, body: { status: 'ok' } })
  const pn = new PushNotice({ idChat: 1, secret: 's', source: 'ns', fetch: m.fetch })
  const r = await pn.send({ text: 'x', type: 'a.b', to: 'chris' })
  assert.equal(r.ok, true)
  assert.equal(JSON.stringify(m.calls[0].body).includes('chris'), false)
})

test('notifyBatch posts to /v2/notify/batch and maps accepted and rejected items', async () => {
  const m = mockFetch({
    status: 202,
    body: {
      batch: 'bch_1', accepted: 2, rejected: 1,
      items: [
        { index: 0, id: 'evt_a', status: 'accepted' },
        { index: 1, status: 'rejected', error: { code: 'invalid_field', field: 'level', message: 'bad level' } },
        { index: 2, id: 'evt_c', status: 'accepted', replayed: true },
      ],
    },
  })
  const pn = new PushNotice({ key, source: 'api', env: 'Prod', fetch: m.fetch })
  const r = await pn.notifyBatch([
    { type: 'billing.invoice_paid', text: 'Invoice 2041 paid', idempotency_key: 'inv-2041' },
    { text: 'x', level: 'error' },
    'plain string',
  ])
  assert.equal(m.calls[0].url, 'https://api.pushnotice.chat/v2/notify/batch')
  assert.equal(m.calls[0].headers.authorization, `Bearer ${key}`)
  assert.equal(m.calls[0].headers['idempotency-key'], undefined)
  assert.deepEqual(m.calls[0].body.notifications[0], { text: 'Invoice 2041 paid', type: 'billing.invoice_paid', idempotency_key: 'inv-2041', source: 'api', env: 'prod' })
  assert.equal(m.calls[0].body.notifications[2].text, 'plain string')
  assert.equal(r.ok, true)
  assert.equal(r.status, 202)
  assert.equal(r.batch, 'bch_1')
  assert.equal(r.accepted, 2)
  assert.equal(r.rejected, 1)
  assert.deepEqual(r.items[0], { index: 0, status: 'accepted', id: 'evt_a' })
  assert.deepEqual(r.items[1], { index: 1, status: 'rejected', error: { code: 'invalid_field', message: 'bad level', field: 'level' } })
  assert.deepEqual(r.items[2], { index: 2, status: 'accepted', id: 'evt_c', replayed: true })
})

test('notifyBatch: camelCase idempotencyKey becomes the body field, no header', async () => {
  const m = mockFetch({ status: 202, body: { batch: 'bch_1', accepted: 1, rejected: 0, items: [{ index: 0, id: 'evt_a', status: 'accepted' }] } })
  await new PushNotice({ key, fetch: m.fetch }).notifyBatch([{ text: 'x', idempotencyKey: 'k1' }])
  assert.equal(m.calls[0].body.notifications[0].idempotency_key, 'k1')
  assert.equal(m.calls[0].body.notifications[0].idempotencyKey, undefined)
  assert.equal(m.calls[0].headers['idempotency-key'], undefined)
})

test('notifyBatch: locally invalid items are reported and not sent, indexes stay the caller\'s', async () => {
  const m = mockFetch({
    status: 202,
    body: { batch: 'bch_1', accepted: 2, rejected: 0, items: [{ index: 0, id: 'evt_a', status: 'accepted' }, { index: 1, id: 'evt_b', status: 'accepted' }] },
  })
  const r = await new PushNotice({ key, fetch: m.fetch }).notifyBatch([{ text: 'a' }, { text: '' }, { text: 'b' }])
  assert.equal(m.calls[0].body.notifications.length, 2)
  assert.equal(r.ok, true)
  assert.equal(r.accepted, 2)
  assert.equal(r.rejected, 1)
  assert.deepEqual(r.items.map(i => [i.index, i.status]), [[0, 'accepted'], [1, 'rejected'], [2, 'accepted']])
  const bad = r.items[1] as { error: { field: string } }
  assert.equal(bad.error.field, 'text')
  assert.equal((r.items[2] as { id: string }).id, 'evt_b')
})

test('notifyBatch: all items invalid sends nothing', async () => {
  const m = mockFetch({})
  const r = await new PushNotice({ key, fetch: m.fetch }).notifyBatch([{ text: '' }, { type: 'bad type', text: 'x' }])
  assert.equal(m.calls.length, 0)
  assert.equal(r.ok, false)
  assert.equal(r.status, 0)
  assert.equal(r.error?.code, 'all_invalid')
  assert.equal(r.rejected, 2)
  assert.equal(r.items.length, 2)
})

test('notifyBatch: size limits, empty batch, not configured, disabled', async () => {
  const m = mockFetch({})
  const pn = new PushNotice({ key, fetch: m.fetch })
  assert.equal((await pn.notifyBatch([])).error?.code, 'invalid_input')
  assert.equal((await pn.notifyBatch(Array.from({ length: 51 }, () => 'x'))).error?.code, 'invalid_input')
  const big = Array.from({ length: 40 }, () => ({ text: 'x'.repeat(32_000) }))
  assert.equal((await pn.notifyBatch(big)).error?.code, 'payload_too_large')
  assert.equal((await new PushNotice({ fetch: m.fetch }).notifyBatch(['x'])).error?.code, 'not_configured')
  assert.equal((await new PushNotice({ key, disabled: true, fetch: m.fetch }).notifyBatch(['x'])).error?.code, 'disabled')
  assert.equal((await new PushNotice({ idChat: 1, secret: 's', fetch: m.fetch }).notifyBatch(['x'])).error?.code, 'not_configured')
  assert.equal(m.calls.length, 0)
})

test('notifyBatch: envelope errors, 401, 429 and network failures never throw', async () => {
  const pn = (r: Parameters<typeof mockFetch>[0]) => new PushNotice({ key, fetch: mockFetch(r).fetch })
  const a = await pn({ status: 400, body: { error: { code: 'batch_too_large', message: 'too many' } } }).notifyBatch(['x', { text: '' }])
  assert.equal(a.ok, false)
  assert.equal(a.status, 400)
  assert.equal(a.error?.code, 'batch_too_large')
  assert.deepEqual(a.items.map(i => i.index), [1]) // only the local rejection is listed
  const b = await pn({ status: 429, body: { error: { code: 'rate_limited', message: 'slow' } }, headers: { 'retry-after': '30' } }).notifyBatch(['x'])
  assert.equal(b.retryAfter, 30)
  assert.equal((await pn({ throws: new Error('boom') }).notifyBatch(['x'])).error?.code, 'network_error')
  assert.equal((await pn({ status: 401, body: { error: { code: 'unauthorized', message: 'no' } } }).notifyBatch(['x'])).error?.code, 'unauthorized')
  assert.equal((await pn({ status: 202, body: 'garbage' }).notifyBatch(['x'])).error?.code, 'invalid_response')
})

test('getEvent GETs /v2/events/:id with the bearer key', async () => {
  const event = {
    id: 'evt_3k9x', status: 'routed', routed_at: '2026-12-20T10:00:00Z', warnings: [],
    deliveries: [{ id: 'dlv_1', to: 'chris', status: 'sent', route: 'billing', forced: false, escalated: false }],
  }
  const m = mockFetch({ status: 200, body: event })
  const r = await new PushNotice({ key, fetch: m.fetch }).getEvent('evt_3k9x')
  assert.equal(m.calls[0].url, 'https://api.pushnotice.chat/v2/events/evt_3k9x')
  assert.equal(m.calls[0].init.method, 'GET')
  assert.equal(m.calls[0].headers.authorization, `Bearer ${key}`)
  assert.equal(r.ok, true)
  assert.deepEqual(r.event, event)
})

test('getEvent encodes the id, reports errors and validates input', async () => {
  const m = mockFetch({ status: 404, body: { error: { code: 'not_found', message: 'no such event' } } })
  const pn = new PushNotice({ key, fetch: m.fetch })
  const r = await pn.getEvent('evt_a/../b')
  assert.equal(m.calls[0].url, 'https://api.pushnotice.chat/v2/events/evt_a%2F..%2Fb')
  assert.equal(r.ok, false)
  assert.equal(r.status, 404)
  assert.equal(r.error?.code, 'not_found')
  assert.equal((await pn.getEvent('')).error?.field, 'id')
  assert.equal((await new PushNotice({ fetch: m.fetch }).getEvent('evt_x')).error?.code, 'not_configured')
  assert.equal((await new PushNotice({ key, disabled: true, fetch: m.fetch }).getEvent('evt_x')).error?.code, 'disabled')
  assert.equal(m.calls.length, 1)
  assert.equal((await new PushNotice({ key, fetch: mockFetch({ throws: new Error('x') }).fetch }).getEvent('evt_x')).error?.code, 'network_error')
})

test('to follows the server rule: comma separated strings, trimmed, case-insensitive, 1..32 of [a-z0-9_-]', async () => {
  const m = mockFetch({ status: 202, body: { id: 'evt_abc', status: 'accepted' } })
  const pn = new PushNotice({ key, fetch: m.fetch })
  for (const to of ['Chris', 'ops, billing', 'a_b-c', 'a'.repeat(32), ['A', ' b '], 'a,b,c,d,e']) {
    const r = await pn.send({ text: 'x', to: to as any })
    assert.equal(r.ok, true, `to ${JSON.stringify(to)}`)
  }

  assert.equal(m.calls[1].body.to, 'ops, billing') // sent as given; the server normalises
  const bad = await pn.send({ text: 'x', to: 'a.b' })
  assert.equal(bad.error?.message, 'to handles are 1 to 32 characters a-z, 0-9, _ and -')
})

test('notifyBatch: a 400 with per-item errors surfaces them, mapped to the caller\'s indexes', async () => {
  const m = mockFetch({
    status: 400,
    body: {
      error: { code: 'batch_rejected', message: 'No notification in the batch was valid; see items' },
      batch: 'bch_1',
      items: [
        { index: 0, status: 'rejected', error: { code: 'unknown_destination', field: 'to', message: 'no destination ops' } },
        { index: 1, status: 'rejected', error: { code: 'invalid_input', field: 'type', message: 'bad' } },
      ],
    },
  })
  const r = await new PushNotice({ key, fetch: m.fetch }).notifyBatch([{ text: 'a', to: 'ops' }, { text: '' }, { text: 'c' }])
  assert.equal(r.ok, false)
  assert.equal(r.status, 400)
  assert.equal(r.error?.code, 'batch_rejected')
  assert.equal(r.accepted, 0)
  assert.equal(r.rejected, 3)
  assert.deepEqual(r.items.map(i => i.index), [0, 1, 2])
  const first = r.items[0]
  assert.ok(first.status === 'rejected' && first.error.code === 'unknown_destination' && first.error.field === 'to')
  const local = r.items[1]
  assert.ok(local.status === 'rejected' && local.error.field === 'text')
  const third = r.items[2]
  assert.ok(third.status === 'rejected' && third.error.field === 'type')
})
