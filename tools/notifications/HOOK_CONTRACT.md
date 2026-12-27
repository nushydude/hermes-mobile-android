# Staged PC notification hook contract

This records the plugin contract, the Hermes source inspected on 16 November 2026, and the
distinct live observations collected after activation. The setup and phone acceptance guides
cover current instructions. [Notification setup](../../NOTIFICATIONS.md)
[Phone checklist](../../docs/verification.md#owner-phone-checklist)

## Hooks and eligibility

`register(ctx)` registers `on_human_input_request`, `on_human_input_resolved`, `post_llm_call`, and `on_session_end` through `ctx.register_hook`, and the two hooks in [Failures of scheduled jobs and background tasks](#failures-of-scheduled-jobs-and-background-tasks). `tools/human_input_hooks.py` supplies `kind`, `request_id`, `session_id`, `session_key`, `platform`, redacted `prompt`, and on resolution `outcome`. The plugin does not transmit prompt, command, outcome, reply, history, or credentials. It requires a session ID, request ID, and kind approval, clarify, or sudo. It sends a generic message and on resolution queues a clear for the same sequence. Missing IDs are dropped.

`agent/turn_finalizer.py` calls `post_llm_call` **once after the tool loop**, not once per tool step, with `session_id`, `task_id`, `turn_id`, `user_message`, `assistant_response`, history, model, platform and token. It fires only when there is a final response and the turn is not interrupted. `on_session_end` carries `session_id`, `task_id`, `turn_id`, `completed`, `failed`, `interrupted`, `turn_exit_reason`, model and platform. This plugin emits successful notifications only when the two events pair by session and turn. A failed or interrupted end emits a generic ended notification even when the post hook never fired, unless an earlier post hook identified an explicit automatic slash form. End events without a recognized status are ignored. Duplicate keys are remembered only in bounded per-process memory, not across processes or restarts.

A literal `/loop` or `/heartbeat` user message is suppressed. The source also generates heartbeat prompts through `_run_prompt_submit` using an internal submission ID, but this ID/origin is not in these hook payloads (`tui_gateway/session_notifications.py`). The hook does not establish an origin flag for loop, heartbeat or background turns. The turn of a child agent has `platform: "subagent"` in both hooks (`agent/subagents/spawn.py`, seen on 27 December 2026), and the plugin sends no alert for it. The finalizer logs an agent `_turn_origin` for fork turns but does not include it in either hook. A session source cannot reliably identify the origin of an individual turn within that same session. Detached persistence-disabled forks suppress the inspected final hooks themselves, but not every possible automatic/subagent path is proven covered. Human-input hooks also lack turn origin, so their automatic-turn filtering cannot be guaranteed. Failures and interruptions without a post hook have no user message available for filtering; generic notifications may therefore be noisy; live origin characterization is required before claiming the requested noise filter is complete.

## Failures of scheduled jobs and background tasks

`register(ctx)` also asks for `subagent_stop` and `on_cron_failed`, and goes on without them if Hermes
refuses. Both alerts have high priority and open the chat, or **Ops** if no session ID is sent. The plugin
reads only the fields in the table.

Hermes calls `subagent_stop` once for each task that an agent gave to another agent and that ended, in the
background or as part of a running turn (`agent/subagents/results.py`, `062877be89`). The alert is sent for the statuses `failed`, `error` and `timeout`. A task that
completed or was interrupted is silent. The hook also carries the summary and the tool history of the
task. The plugin does not read them. The gateway event `subagent.complete` has the same child session
ID, so a connected phone matches the two and shows one alert. The parent plays no part in this, because
the two places can name it by different IDs. If the task's own session was continued in a new one while
it ran, its ID differs too, and both alerts show. For a task started by another task, the link opens the
session of that other task.

**Hermes does not send `on_cron_failed`:** that source does not have the name. It stores an unknown hook
with a warning and never calls it. So this alert does not arrive, and the name is not in
`provides_hooks` of `plugin.yaml`. A scheduled job that runs an agent and fails can still alert as an
ended turn, through `on_session_end`.

| Hook | Alert | Fields | Repeats |
| --- | --- | --- | --- |
| `on_cron_failed` | "Hermes scheduled job failed" | `run_id`, `session_id`, `session_title` | One alert for each run ID. Without one, every call alerts, because a job ID is the same for each run |
| `subagent_stop` | "Hermes background task failed" | `child_status`, `parent_session_id`, `child_session_id` | Every failed call alerts. The sequence ID comes from the child session ID, so the alert of a task that runs and fails again replaces its earlier one |

## Transport and privacy

The worker reads JSON from `HERMES_MOBILE_NOTIFY_CONFIG` or `plugins/phone-notify/config.json`
under the Hermes home. `prepare-runtime.py` writes `.artifacts/notifications/plugin-config.json`
using the fields `publish_url`, `topic` and optional bearer `token`. The publish origin accepts HTTP
at `127.0.0.1` or HTTPS on a `*.ts.net` hostname. A port and trailing slash are allowed. The phone
subscribes through the private HTTPS Serve origin. Notifications contain a generic title/body and
a `hermesmobile://session/<percent-encoded-session-id>` click URI, so ntfy and the phone receive
the session ID. Keep the publisher configuration and read-only subscription URL private. The
default generated server config grants anonymous read access on the generated topic.

Hooks enqueue without network or config I/O. The bounded queue drops new events when full.
The daemon worker reads current configuration for each delivery, with a three-second timeout. It
tries a high-priority alert again after 2, 10 and 30 seconds if the server cannot be reached or
answers 429 or 5xx. The sequence ID stays the same, so a repeat replaces an alert that did arrive, although
the phone can sound again. A failure event without an ID gets a random sequence ID for this. A
request that was answered meanwhile is not sent. Other alerts, clears and other refusals get one
attempt. The worker disables proxies and redirects and silently drops failures. Shutdown does not
wait for delivery. Bounded state evictions and process boundaries can prevent
deduplication or resolution clears. Requests dropped before enqueue never create a clear.

For a request, a deterministic, opaque sequence ID is sent as `X-Sequence-ID`; on resolution the worker sends `PUT /<topic>/<sequence_id>/clear`. The current [ntfy publishing documentation](https://docs.ntfy.sh/publish/#clearing-notifications) specifies this emits `message_clear` to mark read and dismiss Android notifications. Merely reusing a message ID updates a notification; it does not by itself establish cancellation. The provisioned server version, Android client, offline/reconnect behavior, click handling, and authentication on clear remain unverified. No cancellation is claimed until exercised. A compatible clear endpoint is required; older installations may leave a delivered alert visible. The separate in-app Tier 1 notification handling is independent.

## Worker loading and remaining work

`hermes_cli/plugins.py` documents lazy discovery on first hook delivery in processes including TUI slash workers; `agent/safe_worker_policy.py` says ordinary managed workers load plugins and hooks with their frozen session config. The same lifecycle dispatcher explicitly suppresses plugin hooks in safe workers; outbound webhooks are also suppressed in safe workers (`hermes_cli/lifecycle.py`, `agent/outbound_webhooks.py`). Source therefore supports trying the plugin in ordinary workers, but does not prove desktop execution and profile enablement in this installation. No relay or config patch is staged because a coverage failure has not been observed and outbound hooks do not solve safe-worker suppression. If a regular worker fails to load the plugin, inspect its frozen config and discovery first; a relay plus a `hooks.outbound` entry would need separate design and review, because outbound payloads contain more sensitive raw hook fields and require sanitization before ntfy.

Before deployment, review plugin and limitations; provisioning, installation, enabling and any restart are separate owner-controlled actions. Required live checks include desktop-origin ordinary managed-worker hooks, request/resolve pairing, notification clear on the actual ntfy versions, HTTPS subscription and encoded deep-link, privacy, automatic turn noise, and duplicate/loss behavior. No production hook or device was exercised by these tests.

## Subsequent main-agent observations

After source review, main installed/enabled the user plugin and backed up config.yaml first.
The actual CLI hot-reloaded hooks into the running gateway; no gateway restart was needed.
A PC-only own GUI session completed a no-tools prompt, and its generic completion notification
with its encoded session click link was observed via the real Tailscale HTTPS ntfy API. The own
session was archived. This demonstrates ordinary GUI-worker loading/delivery in this installation;
it is not real Desktop UI or Android notification proof. Private ntfy 2.38.0 authorization checks,
publish/read and sequence-clear HTTP endpoint checks passed. Actual Android dismissal and real
Hermes human-input request/resolve delivery remain unverified. The source and best-effort delivery
limitations above still apply; one successful turn does not guarantee delivery for every worker.
