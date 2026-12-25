# Hermes protocol client

The private `@hermes-mobile/protocol` workspace provides the transport-independent canonical
gateway client. It vendors seven TypeScript modules under `src/vendor/` with their original
[MIT license](LICENSE.hermes).

`npm run check:contract` compares the vendored modules and license byte-for-byte with a local
Hermes source checkout. Set `HERMES_SOURCE` to that checkout, or use the default `hermes-agent/`
under the Hermes home. The home resolves from `HERMES_HOME`, then `%LOCALAPPDATA%/hermes`, then
`~/.hermes` when `LOCALAPPDATA` is unset. `npm run sync:contract` copies the upstream files and
regenerates [provenance](src/vendor/provenance.json): the upstream commit and the SHA-256 of each
file. The commit is `null` if the source is not a Git checkout or has local changes to these files.
A sync that stops leaves the old files in place, or a state that the next sync repairs. Keep local protocol behavior in the
client layer and the local `session-http-mutations.ts` adapter. Run typecheck and tests after sync.

React Native needs a UTF-8 `TextDecoder`, `URL` and a secure random source
(`crypto.getRandomValues` or `crypto.randomUUID`) before importing this package. The app's
entry point imports its polyfills first. The protocol initializer adds a minimal `DOMException`
if absent and fails when a required global is unavailable. Keep Metro resolution of the
upstream `.js` imports to their `.ts` sources. Node 24 provides the globals natively.
See [app polyfills](../../app/polyfills.ts) and [Metro configuration](../../app/metro.config.js).

`CanonicalClient` accepts an HTTPS origin and async credential loader. It mints a fresh WebSocket
ticket with `POST /api/auth/ws-ticket` and opens `wss://<host>/api/ws`. It checks the negotiated
`hermes-gateway-v1` subprotocol and `gateway.ready.session_authority`, advertises client
capabilities, and exposes events and snapshots through injected callbacks.
`requestSecret` receives an AbortSignal for the `sudo` / `secret` secure UI; `request.cancel` and
connection loss abort it. Unsupported desktop bridges receive 4404 and unknown methods -32601.

The app supplies durable `persistSubmission` and `acknowledgeSubmission` callbacks: persistence
completes before the first submit, and the same `submission_id` is reused after an ambiguous lost
reply. A failed submission remains in the caller's outbox for later recovery. `close()` intentionally
does not delete outbox data. Event cursors are per subscribed session. Reconnect replays before
resuming; a replay gap, truncated ring or changed epoch triggers an authoritative snapshot rebuild.
The caller should merge a `resume` snapshot with still-running streamed content; a `rebuild`
snapshot replaces stale local state. Streamed delta offsets are UTF-16 units.
If reconnect replay or resume receives the gateway's structured `4001` or `4004` / `not_found` refusal,
the client removes that session and calls `onSessionUnavailable` once with its ID and sanitized
reason and code. The caller should remove its associated recent-session state.
Any other JSON-RPC refusal concerns that session alone: the connection and the other sessions stay
up, the client keeps the refused session's cursor without a subscription, and `onSessionRefused`
reports it. `openSession` or the next reconnect asks again. Until then, `submit` and `mutate`
reject for that session and its events are dropped. A lost, timed-out or malformed reply still fails
the connection attempt and follows the normal reconnect policy.
If a rebuild snapshot says the turn is still running but the replay prefix is unavailable, the
gateway may next emit a delta with a nonzero offset. `onPartialUnavailable` identifies the turn,
segment and offset before that delta is delivered. Present the text as incomplete rather than
claiming an intact reply; `message.complete` supplies the authoritative final text. Do not
re-trigger a snapshot rebuild solely because that first available offset is nonzero.

Detaching while resume/replay is in flight cancels the local mount. If the authority subsequently
returns a subscription, the client detaches that exact returned subscription on its original
connection and never publishes the cancelled snapshot. A timed-out, ambiguous resume closes the
socket to ensure its subscription is not left behind. New opens wait for pending detaches: an
unresolved stored session can map to a different owner, so the short wait applies across aliases.
Each new acquisition owns its own release, even if the gateway reuses a subscription ID.

Open or resume the target session before submitting. Pass the original submission ID when
replaying an existing outbox item. `mutate` retries a revision/generation conflict once with the
authority's new fences while preserving the prepared request ID. Methods requiring a generation
fence get one automatically; use `includeGeneration` to override that default. The `rpc` method
uses the generated canonical request/result types, while `request` accepts runtime method names
and parameters. Use `CanonicalRpcMethods` in the vendored contract for current request and result
shapes and verify capabilities against the running gateway. A rejected steer permits normal
fallback submission only when the reply explicitly reports `delivered: false`.
See [generated contract](src/vendor/gateway-contract.generated.ts),
[client source](src/client.ts) and [dated gateway observations](../../PROTOCOL_CONTRACT.md).

From the repository root: `npm run typecheck --workspace @hermes-mobile/protocol` and
`npm run test --workspace @hermes-mobile/protocol`. The scripted fake server tests never connect to
the real gateway.
