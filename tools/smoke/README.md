# Gateway smoke checks

Run from the repository root with Node 24 and workspace dependencies installed. Set
`HERMES_MOBILE_GATEWAY_URL` to the HTTPS origin of your gateway. Set `HERMES_HOME` if it lives
outside the default location. The tools read the deployment token from the Hermes home's
`.env` and require canonical session authority. See [PC setup](../../PC_SETUP.md#provision-the-phone).

These checks contact the live gateway and some submit prompts or mutate fixture sessions. Use
synthetic content and only your own deployment. Keep ignored `tools/smoke/runs/` and
`.artifacts/` evidence private. It can contain fixture titles, session and request identifiers,
synthetic replies, handoff markers and the command inspected for a handoff approval. Review
and redact any excerpts before sharing them. [Full verification matrix](../../docs/verification.md)

## Inventory and shared sessions

| Command | Gateway activity |
| --- | --- |
| `node tools/smoke/probe.ts` | Checks the handshake, capabilities, runtime metadata, and live and stored inventories. Reports shapes and counts. |
| `node tools/smoke/probe.ts --resume-desktop` | Resumes a nonempty idle Desktop session in the first 100 stored rows, with an idle nonempty GUI session as fallback. Reports transcript shape and count, then detaches. |
| `npm run probe:package` | Compiles the protocol package and checks connect, inventory, resume and detach through it. Requires a nonempty idle Desktop session. |
| `node tools/smoke/probe.ts --exercise` | Runs two real turns in its own GUI fixture, tests replay, renames and archives that fixture, and uploads and submits a generated PNG. |
| `npm run smoke` | Runs `--resume-desktop` and `--exercise` in sequence. |

The exercise disconnects on a nonempty live delta and requires replay plus live deltas to
reconstruct the exact completed response. Revision and generation conflicts get one retry
with fresh fences and the original request ID. The ignored evidence includes the 64×64
red-left and blue-right image, its SHA-256 and the response. The check requires a two-key JSON
object with those exact color associations. Failures exit nonzero. The archived fixture and
uploaded image remain on the gateway. The fixture is also archived when the check fails or is stopped
with Ctrl+C. If that does not work, the `cleanup` line has its session ID, for archiving by hand.

## Attended Desktop handoff

Run `node tools/smoke/probe.ts --handoff` and open the printed fixture title in Desktop.

- `send <text>` submits synthetic text and starts a new event checkpoint.
- `wait <marker>` waits for matching text after the checkpoint.
- `wait-event <type> [prompt_id]` waits for a new event and can require the exact approval ID.
- `pending` inspects the current approval and prints its ID, command and offered choices.
- `approve <choice>` sends an exact offered choice when the operator enters it.
- `quit` detaches and leaves the fixture for follow-up or cleanup.

Waits advance the event checkpoint, so an old approval settlement cannot satisfy a later
check. Archive only the fixture created by this run when you finish. Recorded Desktop and
approval observations are in the [dated protocol evidence](../../PROTOCOL_CONTRACT.md#approval-tests).

Run offline replay, mutation-retry and handoff parsing checks with
`node --test tools/smoke/core.test.mjs`.

## Models and reasoning

First compile the protocol runtime with `npx tsc -p tools/smoke/tsconfig.protocol-probe.json`.

- `node tools/smoke/model-options-probe.mjs` reads the global configured and unfiltered model
  catalogs, reads a Desktop session's configured catalog if a row is available, and checks
  creation-provider support. It applies the mobile provider policy and records available
  catalog metadata without opening or changing a chat.
- `node tools/smoke/reasoning-picker.mjs` creates and resumes an owned idle GUI fixture, changes
  through the eight Hermes effort levels, tests null reset and invalid rejection, and archives
  the fixture. The check exercises session metadata without an LLM turn. Provider execution
  can clamp further than the effective level shown in metadata.

The reasoning and latency probes use a fresh UUID-suffixed title for each fixture. Titled
`session.create` can resolve an existing chat, so these probes no longer recover or archive chats
by matching a fixed title. Interrupted runs can leave an owned fixture behind; use its recorded
session ID for deliberate cleanup. Evidence files alone are not permission to mutate a session
on a different configured gateway.

The gateway's `explicit_only` catalog included CLI logins in the observed deployment.
Use the [model and reasoning ADR](../../docs/adr/0008-model-and-reasoning-controls.md)
for the mobile provider and effort policy.

## Audio and timing

Audio and latency probes perform real gateway/provider work with bounded synthetic fixtures.
They are not part of offline `test:host` and do not establish physical microphone/playback quality.
See [verification and acceptance](../../docs/verification.md) for the complete check matrix.

`node tools/smoke/voice-latency.mjs --run-live --arm baseline` (or `candidate`)
records one synthetic run in a fresh UUID-named directory under ignored
`.artifacts/conversational-latency/`. Each run uses its own fixture, submission
checkpoint and result; it never changes the configured model/provider. The explicit
flag is an intent gate, not evidence that included-credit limits or desktop resource
approval are satisfied. Live runs remain ineligible for automation until the owner’s
free-allowance, provider and local-workload prerequisites are verified.

Offline `node tools/smoke/timing-summary-cli.mjs <result-file> ...` groups labeled
baseline/candidate files, reporting median, nearest-rank p95, sample counts,
failed/incomplete runs and missing stages. Include only comparable workloads;
failures and incomplete stages are not zero-latency samples. In **Settings → About → Diagnostics**,
the **Copy response timings** export is
`{ "events": [...], "samples": [...], "renders": {...} }`. Wrap one trace's events as
`{ "arm": "baseline", "result": "passed", "events": [...] }` with one trace per file. Wrap a
whole capture's `samples` and `renders` without `events` to get nearest-rank p50/p90/p95/max
per duration sample (and payload size for `persist_ms`) and summed render counts per arm. First text is a gateway-visible delta, not provider TTFT;
playback status is not an acoustic measurement. Run local synthetic tests with
`node --test tools/smoke/timing-summary.test.mjs`.
