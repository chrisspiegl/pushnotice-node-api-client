import assert from 'node:assert/strict'
import { test } from 'node:test'
import pnotice, { PushNotice } from '../src/index.js'
import { mockFetch } from './helpers.js'

const chat = { id: 123, secret: 's3cret' }

test('legacy default export: same call shape, v1 body, resolves server body', async () => {
  const m = mockFetch({ status: 200, body: { status: 'ok' } })
  const pn = pnotice('pntest', { chat, env: 'test', fetch: m.fetch })
  const r = await pn('hello world', 'INFO')
  assert.equal(r.status, 'ok')
  assert.equal(m.calls[0].url, 'https://pushnotice.chat/api/v1/chatnotice')
  assert.deepEqual(m.calls[0].body, { idChat: 123, secret: 's3cret', namespace: 'pntest', level: 'INFO', text: 'hello world', env: 'test' })
})

test('legacy: options object as second argument, level from options', async () => {
  const m = mockFetch({ status: 200, body: { status: 'ok' } })
  const pn = pnotice('pntest', { chat, fetch: m.fetch })
  await pn('hi', { level: 'ERROR', silent: true, idThread: 7 })
  assert.equal(m.calls[0].body.level, 'ERROR')
  assert.equal(m.calls[0].body.silent, true)
  assert.equal(m.calls[0].body.idThread, 7)
})

test('legacy: validation errors are returned without debug and nothing is sent', async () => {
  const m = mockFetch({ status: 200, body: { status: 'ok' } })
  const cases: Array<[() => Promise<any>, string]> = [
    [() => pnotice('n', { chat, disabled: true, fetch: m.fetch })('x'), 'Disabled'],
    [() => pnotice('n', { fetch: m.fetch })('x'), 'MissingChatId'],
    [() => pnotice('n', { chat: { id: 1 }, fetch: m.fetch })('x'), 'MissingChatSecret'],
    [() => pnotice(undefined as any, { chat, fetch: m.fetch })('x'), 'MissingNamespace'],
    [() => pnotice(5 as any, { chat, fetch: m.fetch })('x'), 'NamespaceMustBeString'],
    [() => pnotice('n', { chat, fetch: m.fetch })(''), 'MissingText'],
    [() => pnotice('n', { chat, fetch: m.fetch })(undefined as any), 'MissingText'],
    [() => pnotice('n', { chat, fetch: m.fetch })(5 as any), 'TextMustBeString'],
  ]
  for (const [run, title] of cases) {
    const r = await run()
    assert.equal(r.error?.title, title)
  }

  assert.equal(m.calls.length, 0)
})

test('legacy: failures resolve as { error }, never throw', async () => {
  const bad = await pnotice('n', { chat, fetch: mockFetch({ status: 500, body: { message: 'x' } }).fetch })('x')
  assert.equal(bad.error?.title, 'ApiRequestFailed')
  const net = await pnotice('n', { chat, fetch: mockFetch({ throws: new Error('down') }).fetch })('x')
  assert.equal(net.error?.title, 'ApiRequestFailed')
  const slow = await pnotice('n', { chat, timeout: 30, fetch: mockFetch({ hang: true }).fetch })('x')
  assert.equal(slow.error?.title, 'ApiRequestFailed')
})

test('class in v1 mode (idChat + secret) sends the v1 body and resolves the new result shape', async () => {
  const m = mockFetch({ status: 200, body: { status: 'ok' } })
  const pn = new PushNotice({ idChat: 123, secret: 's3cret', source: 'legacy', env: 'prod', fetch: m.fetch })
  assert.equal(pn.mode, 'v1')
  const r = await pn.warn('careful')
  assert.deepEqual(r, { ok: true, status: 200 })
  assert.deepEqual(m.calls[0].body, { idChat: 123, secret: 's3cret', namespace: 'legacy', level: 'warn', text: 'careful', env: 'prod' })

  const noSource = await new PushNotice({ idChat: 1, secret: 's', fetch: m.fetch }).send('x')
  assert.equal(noSource.error?.code, 'MissingNamespace')
  assert.equal(m.calls.length, 1)
})

test('v1 mode: per-call topic overrides client idThread, as on main', async () => {
  const m = mockFetch({ status: 200, body: { status: 'ok' } })
  const pn = new PushNotice({ idChat: 123, secret: 's3cret', idThread: 5, source: 'src', fetch: m.fetch })
  await pn.send({ text: 'a', topic: 9 })
  await pn.info('b', { topic: 11 })
  await pn.send('c')
  assert.equal(m.calls[0].body.idThread, 9)
  assert.equal(m.calls[1].body.idThread, 11)
  assert.equal(m.calls[2].body.idThread, 5)
})

test('v2 mode never sends chat/topic even if passed untyped', async () => {
  const m = mockFetch({ status: 200, body: { id: 'evt_1', status: 'accepted' } })
  const pn = new PushNotice({ key: 'pn_key', fetch: m.fetch })
  await pn.send({ text: 'x', topic: 9, chat: 1 } as any)
  assert.equal(m.calls[0].url, 'https://api.pushnotice.chat/v2/notify')
  assert.equal('topic' in m.calls[0].body, false)
  assert.equal('chat' in m.calls[0].body, false)
  assert.equal('idThread' in m.calls[0].body, false)
})
