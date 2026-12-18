# Changelog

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
