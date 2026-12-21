# PushNotice API Client for Node.js

Send notifications from your Node app to Telegram through [PushNotice.chat](https://pushnotice.chat).

* Bot: [@PushNoticeBot](https://t.me/PushNoticeBot)
* Website: [PushNotice.chat](https://pushnotice.chat)

Zero dependencies, native `fetch` (Node 18+), TypeScript types included, and send calls **never throw**.

> **1.0.0 beta:** published under the `next` tag. Install with `npm i pushnotice@next`. `npm i pushnotice` still gives the 0.3.x line until 1.0.0 is promoted to `latest`.

## Quick start (API v2)

Create a key in the bot with `/key_new`, then:

```js
import { PushNotice } from 'pushnotice'

const pn = new PushNotice({
  key: process.env.PUSHNOTICE_KEY, // pn_live_…
  source: 'my-api',                // shown in the header, [\w.:-], max 40
  env: process.env.NODE_ENV,       // optional
})

await pn.send('Deploy finished')
await pn.success('Backup done', { title: 'Nightly backup' })
await pn.warn('Disk at 91%', { fingerprint: 'disk-full', dedupe: 3600 })
await pn.error(new Error('Payment provider timed out'), { title: 'Checkout' })
```

Fire and forget is fine: every call resolves, nothing throws, so you can skip `await` (and a `.catch`).

### Constructor options

| Option | Default | Notes |
|---|---|---|
| `key` | – | v2 key `pn_live_…` (required for v2) |
| `source` | – | default `source` for all messages |
| `env` | – | default environment |
| `baseUrl` | `https://api.pushnotice.chat` | e.g. a staging host |
| `timeout` | `5000` | ms, via `AbortSignal.timeout` |
| `disabled` | `false` | nothing is sent (handy in tests) |
| `debug` | `false` | `console.error` on failed sends |
| `fetch` | global `fetch` | custom fetch (tests, proxies) |

### Sending

`pn.send(text | options)` and the level helpers `pn.debug|info|success|warn|error|critical(text, options?)`.

| Option | Type | Notes |
|---|---|---|
| `text` | string | required, 1..32768 chars (longer than 4096 rendered → sent as a rich message, or a `.txt` file with `rich: false`) |
| `title` | string | ≤ 256 |
| `level` | string | `debug info success warn error critical` or any `[a-z0-9]{1,10}` |
| `source`, `env` | string | override the client defaults |
| `format` | `markdown` (default) `html` `plain` | |
| `rich` | `'auto'` (default) `true` `false` | Telegram rich message: headings, tables, lists, `<details>`, code blocks. `auto` goes rich only over 4096 characters or with `images` |
| `images` | 1..10 https URLs | Links only: Telegram fetches them, Push Notice never downloads them |
| `buttons` | `Button[][]` | ≤ 3 rows × 3. `{text, url}`, `{text, copy}`, `{text, action: 'ack' \| 'mute:1h' \| 'mute:24h'}` |
| `link` | `{url, label?}` or array | shorthand for a row of url buttons |
| `fingerprint` | string | groups identical events (dedupe + mute) |
| `dedupe` | seconds 0..86400 | collapse repeats into one message with a counter |
| `silent` | boolean | no notification sound |
| `clean` | boolean | no header line |
| `sentAt` | Date / ISO / epoch | when it happened |
| `expires_in` | `"30m"`, `"2h"` or seconds | auto-delete (1 min .. 47 h) |
| `meta` | object ≤ 4 KB | stored for the dashboard only |
| `idempotencyKey` | string | sent as `Idempotency-Key`; retries never double-send |
| `type` | string | Event type for routing, e.g. `billing.invoice_paid`. ≤ 64 of `[a-z0-9._:-]`, lowercased |
| `to` | string or string[] | Destination handle(s), 1..5. Every v2 key is a project key; without `to` the project's routing decides. A wish: unknown or not-allowed handles are dropped by the server. There are no `chat`/`topic` options |
| `idempotency_key` | string | Client-chosen id sent in the body (works per item in `notifyBatch`). A repeat returns the original id with `replayed: true` |

### Routing: `type`, `to`, batch and event status

> Every v2 key is a project key, so server-side routing (`type`, `to`, batch, event status) is available to everyone. v1 is unchanged. Ids are opaque strings (`evt_…` for events, `dlv_…` for deliveries, `bch_…` for batches); do not parse them.

```js
// With a project key the server routes by project rules; `to` is optional
const sent = await pn.send({ text: 'Invoice 2041 paid', type: 'billing.invoice_paid', to: ['chris', 'ops'] })
// → { ok: true, status: 202, id: 'evt_4fqx9tmb2klr8vdn', state: 'accepted' }

// Client-chosen id: sending it twice creates one event and answers `replayed: true`
await pn.send({ text: 'Invoice 2041 paid', idempotency_key: 'invoice-2041-paid' })

// Several independent notifications in one call (1..50). Valid items are accepted, invalid ones reported.
const batch = await pn.notifyBatch([
  { source: 'billing', type: 'billing.invoice_paid', text: 'Invoice 2041 paid', idempotency_key: 'invoice-2041-paid' },
  { source: 'system', type: 'system.db_timeout', level: 'error', text: 'DB timeout on /checkout' },
  { to: 'chris', title: 'Nightly import', text: '3,204 rows imported' },
])
// → { ok, status: 202, batch: 'bch_…', accepted: 2, rejected: 1, items: [
//      { index: 0, status: 'accepted', id: 'evt_…', replayed?: true },
//      { index: 1, status: 'rejected', error: { code, field?, message } }, … ] }
for (const item of batch.items) if (item.status === 'rejected') console.warn(item.index, item.error.message)

// Where did it go?
const { event } = await pn.getEvent(sent.id as string)
// → { id, status, routed_at, warnings, deliveries: [{ id: 'dlv_…', to, status, route, forced, escalated }] }
```

`notifyBatch(items)` items are `NotifyOptions` (or plain strings) and use the client's `source`/`env` defaults. Each item is validated locally too: invalid items come back as `rejected` with their index and are not sent. Retrying: with a per-item `idempotency_key` you can resend the whole batch (accepted items return their original id, `replayed: true`); without keys, resend only the rejected indexes. In batch items, `idempotencyKey` is sent as `idempotency_key` (the `Idempotency-Key` header is not used on batch). If the whole request fails (400 envelope error, 401, 429, network), the result is `ok: false` with `error`; it never throws.

### Errors from `Error` objects

`pn.error(err)` (also `critical`, `warn`, …) formats `Name: message` plus the top six stack frames as plain text, well within Telegram's limit:

```js
process.on('uncaughtException', async (err) => {
  await pn.critical(err, { title: 'Crash' })
  process.exit(1)
})
```

`formatError(err)` is exported if you want the same text yourself.

### Heartbeats

```js
await pn.heartbeat('pn_hrtbt_…')                       // ok ping
await pn.heartbeat('pn_hrtbt_…', { status: 'fail', output: err.message })
await pn.heartbeat('https://api.pushnotice.chat/v2/heartbeat/pn_hrtbt_…') // full URL works too
```

## Error handling

Every send resolves to a result object:

```ts
interface SendResult {
  ok: boolean
  status: number          // HTTP status, 0 when nothing was sent
  id?: string | number    // 'evt_…' (opaque string)
  replayed?: boolean      // the idempotency_key was already used; nothing was sent again
  state?: 'accepted'     // POST /v2/notify answers 202 { id, status: 'accepted' }
  error?: { code: string; message: string; field?: string }
  retryAfter?: number     // seconds, on 429
}
```

```js
const result = await pn.send({ text: 'hello', dedupe: 99999 })
if (!result.ok) {
  console.warn(result.error.code, result.error.field, result.error.message)
}
```

* Invalid input is **always** rejected locally (`status: 0`, `error.code: 'invalid_input'`, `error.field` names the option) and never sent.
* Server errors keep the API's `code`/`message`/`field` (400 validation, 401 bad key, 403, 409 idempotency conflict, 413, 429 with `retryAfter`).
* Network failures and timeouts: `status: 0`, `code: 'network_error'` or `'timeout'`.
* `disabled` → `code: 'disabled'`; no credentials → `code: 'not_configured'`.

## Examples

```js
// Buttons and a link
await pn.error('Job failed', {
  title: 'nightly-import',
  buttons: [[{ text: 'Ack', action: 'ack' }, { text: 'Mute 1h', action: 'mute:1h' }]],
  link: { url: 'https://ci.example.com/run/123', label: 'Open run' },
})

// Repeat protection: the same error within 10 minutes becomes one message with a counter
await pn.error(err, { fingerprint: `db:${err.code}`, dedupe: 600 })

// Retry-safe
await pn.send({ text: 'Invoice 42 paid', idempotencyKey: 'invoice-42-paid' })

// Self-deleting status message
await pn.info('Deploy started', { expires_in: '30m', silent: true })

// Cron job with heartbeat
try {
  await runJob()
  await pn.heartbeat(process.env.HB_TOKEN)
} catch (err) {
  await pn.heartbeat(process.env.HB_TOKEN, { status: 'fail', output: String(err) })
}
```

CommonJS: this package is ESM. Node 22+ can `require('pushnotice')`; older versions use `await import('pushnotice')`.

## Legacy API v1 (deprecated)

API v1 (`idChat` + `secret`) still works so existing code keeps running after the upgrade. **It is deprecated.** Create a v2 key with `/key_new` in the bot and move to `new PushNotice({ key })`.

The 0.3.x function is still the default export (and available as `chatnotice`), unchanged:

```js
import pnotice from 'pushnotice' // deprecated

const pn = pnotice('my-namespace', {
  chat: { id: process.env.PUSHNOTICE_CHAT_ID, secret: process.env.PUSHNOTICE_CHAT_SECRET },
  env: 'production',
})

const response = await pn('hello world', 'INFO') // → { status: 'ok' } or { error: { title, message } }
```

What changed in 1.0 for v1 callers (all bug fixes):

* Invalid input (missing chat id/secret/namespace/text, wrong types) is **always** returned as `{ error: { title, message } }` and never sent. Before, this only happened with `debug: true`.
* An empty or missing `text` is now rejected (the old check could never trigger).
* `fetch` is native, with a 5 s timeout (`timeout` option, ms). Calls never throw.

The class also has a v1 mode for gradual migration: `new PushNotice({ idChat, secret, source: 'namespace' })`. It uses the new result shape; v2-only options (`title`, `buttons`, …) are ignored. In v1 mode a per-call `topic` (Telegram forum topic) is still accepted and overrides `idThread`; it is never sent in v2.

## Development

```sh
npm install
npm test        # node:test via tsx, mocked fetch
npm run build   # tsc → dist/
```

Releasing: see [RELEASING.md](RELEASING.md). Changes: see [CHANGELOG.md](CHANGELOG.md).
