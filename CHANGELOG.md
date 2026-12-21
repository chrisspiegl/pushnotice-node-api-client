# Changelog

## Unreleased

### Added
- `rich` option (`true`, `false` or `'auto'`, the server default) for Telegram rich messages: headings, tables, lists, `<details>` and code blocks. With `auto`, the server sends a rich message only when the text is too long for one classic message, or when `images` are given.
- `images` option: 1..10 https image URLs. Links only: Telegram fetches them, and Push Notice never downloads them.
- `EventDelivery.telegram_kind` (`text`, `document` or `rich`).

### Removed
- **Breaking (v2):** the `chat` and `topic` options are removed from `NotifyOptions`, together with their validation. Every v2 key is now a project key; pick a destination with `to` (a handle or 1..5 handles) or let the project's routing decide. The v1 API (`idChat`/`secret`/`idThread`) is unchanged; in v1 mode the per-call `topic` option still works exactly as before (typed via the v1-only `V1NotifyOptions`); v2 never sends it.

This must ship together with the server change that removes `chat`/`topic` from `/v2/notify`.

## 1.0.0-beta.3

### Added
- **Internal beta:** server-side routing support for API v2 project keys.
  - `type` (≤ 64 of `[a-z0-9._:-]`, lowercased) and `to` options, validated locally with the server's rule: a handle, a comma separated string or an array, 1..5 handles of 1..32 `[a-z0-9_-]` (case-insensitive, trimmed).
  - `idempotency_key` option sent in the request body; a repeat answers with the original id and `replayed: true` (new `SendResult.replayed`).
  - `pn.notifyBatch(items)` for `POST /v2/notify/batch` (1..50 items): typed per-item results (`accepted` with `id` and `replayed`, or `rejected` with `error`) in caller order, plus `batch`, `accepted` and `rejected`. Invalid items are rejected locally and never block the valid ones. When the server rejects every sent item (HTTP 400 `batch_rejected`) the result is `ok: false` but still lists the server's per-item errors in `items`. Never throws.
  - `pn.getEvent(id)` for `GET /v2/events/:id` (status, warnings, deliveries).
  - Types `EventId` (`evt_…`), `NotificationId` (`dlv_…`), `BatchId` (`bch_…`), `BatchResult`, `BatchItemResult`, `EventInfo`, `EventResult`.

### Changed
- `pn.heartbeat(token)` takes the new heartbeat tokens `pn_hrtbt_…` (the server's new token format; old `pn_hb_…` tokens no longer work on the server and are rejected locally as `invalid_input`). Only the prefix and charset are checked; the token's checksum is the server's business.
- `SendResult.id` is documented as an opaque string (`evt_…` / `dlv_…`); integers from classic keys are still passed through. No behaviour change for existing calls; v1 usage is unchanged.

## 1.0.0-beta.2

- Release through CI with npm trusted publishing and provenance. No code changes.
- Tests: keep the event loop alive while the hanging fetch mock waits (Node 22).

## 1.0.0-beta.1

Published under the `next` dist-tag.

### Added
- API v2: `new PushNotice({ key, source?, env?, baseUrl?, timeout? })` with `send`, `debug`, `info`, `success`, `warn`, `error`, `critical` and `heartbeat`.
- All v2 fields: `title`, `level`, `buttons`, `link`, `fingerprint`, `dedupe`, `silent`, `clean`, `sentAt`, `expires_in`, `meta`, `topic`, `format`, `idempotencyKey` (sent as `Idempotency-Key`).
- `pn.error(err)` formats name, message and the top of the stack; exported `formatError`.
- TypeScript source and bundled type declarations.
- Tests with `node:test` and a mocked fetch.

### Changed
- Send calls never throw; they resolve `{ ok, status, id?, error? }`.
- Native `fetch` replaces `isomorphic-unfetch` (zero runtime dependencies), 5 s timeout via `AbortSignal.timeout`, configurable.
- Requires Node.js 18 or newer.

### Fixed
- Validation errors were only returned with `debug: true` (invalid input was sent anyway). Input is now always validated and invalid input is never sent.
- The empty text check (`text === undefined && text === ''`) could never be true.

### Deprecated
- API v1 (`idChat` + `secret`, default export / `chatnotice`) still works unchanged and is deprecated in favour of v2 keys.
