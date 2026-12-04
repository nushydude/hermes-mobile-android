# Conversation timing diagnostics

Open **Settings → About → Diagnostics** and enable **Collect response timings**. It is off by
default. The device remembers the preference across restarts. **Copy response timings** copies the
current report as JSON. Turning collection off clears the report. Changing the configured gateway
or disposing the manager also stops and clears collection for that run. To collect early startup
samples, enable the preference before restarting. The samples themselves live in memory only.

The report includes trace events, duration samples and render counters. An event carries a local
numeric trace, a fixed stage name and elapsed milliseconds from its monotonic start. Duration
samples cover persistence, session opening, connection and cache restore. Persistence samples can
include payload character count. Render counters cover Chat, timeline items, the live response and
the composer. The collector caps events, active traces and duration samples at 500 each. The
report excludes message contents, audio, session identifiers, endpoint and credentials.

Voice traces begin when recording starts, and capture endpoint, transcription request, local submission checkpoint, matched reply completion and first native player playing status. The playing status is an approximation, not an acoustic first-sound measurement. Manual replay is not measured as the original reply. Typed traces begin at submission and track the matching completion when the canonical event identifies the submission or admission. Events may be absent if work fails, is cancelled, loses ownership, is evicted or the app restarts; absent events are not zero duration. Timing cannot isolate Hermes provider TTFT, network, memory, reasoning or tool overhead.

Use the [performance capture procedure](../verification.md#performance-capture) to pair timings
with Android frame statistics. Use the [timing summary CLI](../../tools/smoke/README.md) to summarize
a saved report. Collection observes activity the user already started.
