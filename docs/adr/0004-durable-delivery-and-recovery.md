# ADR 0004: Persist drafts and outbox by gateway origin

- **Status:** Accepted
- **Decision date:** 15–16 November 2026; refined through 17 November 2026, storage by chat on 27 December 2026
- **Recorded:** 17 November 2026
- **Decision makers:** Owner and implementer

## Context

Phone connectivity can be interrupted while Desktop and mobile both view a session. A lost
acknowledgment must not cause a prompt to be silently lost or submitted twice. Cached history should
be available without treating stale state as authoritative.

## Decision

Keep the connection/session manager outside screen navigation. Store drafts, snapshots and the
outbox in SQLite scoped to the HTTPS gateway origin. Persist a submission and its stable ID before
network submission, and reuse that ID after ambiguous delivery. Use per-session sequence and replay
epoch to catch up; rebuild from the authoritative snapshot on a replay gap. Reconcile aliases and
retain recoverable drafts, image attachments and accepted text rather than discarding ambiguity.

Keep a bounded set of recently opened subscriptions and replaceable idle history; protect running
sessions, requests and local work. Queue controls apply only to genuinely queued admissions;
unknown delivery has an explicit recovery path. Home keeps local work reachable when a session falls
outside the loaded gateway inventory. A missing row in that inventory does not establish deletion.

One main row per gateway holds what exists only on the phone: drafts, outbox, queued edits and local
messages. It is written as a whole, so a message and its place in the queue cannot come apart. The
chat list and the messages, activity and snapshot of each chat have rows of their own. They are
written in the same SQL statement as the main row, but only when they changed. Both saves before a
submission stay.

Each chat keeps what happened to the last 20 messages from this phone (**Delivery history**): saved,
sent, sent again, no answer, confirmed, finished. A message or an edit counts as sent just before it
leaves, and that is saved first, so that after a crash the phone never says that a message which may
have arrived did not leave. A steer does not wait for that save, because the answer goes on; its text
stays in the draft until Hermes has it. The app repeats a message only with its own ID. It never repeats a steer, which has
no ID that Hermes could recognise, and it never repeats a message that Hermes itself lost track of.

## Alternatives

An in-memory-only composer would lose work on process death. Retrying an ambiguous submission with a
new ID could duplicate work. Treating every pending admission as queued misrepresented running turns.
Until December 2026 one row held everything, so each send wrote every cached message twice. A row for
each submission would save little more than the split by chat, and could disagree with the queue.

## Consequences

Local state is ordinary app SQLite, not a claim of end-to-end encrypted history. A server snapshot
wins for remote state, while locally recoverable work is retained separately. Changing gateway origin
is blocked while unresolved drafts or pending messages need attention, unless the owner sees them
listed and chooses to erase that gateway's data. Home search covers the
loaded inventory and local work, with a separate exact-title lookup on the gateway. The observed
stored-session list caps each call at 200 rows. Since December 2026 the app loads further pages and
searches all stored sessions when the gateway offers it. Transcript paging is a separate operation. Find
in a chat searches its currently loaded visible messages.

## Evidence

Time from Send until `prompt.submit` leaves the app manager, with eight cached chats, a SQLite file
on the development PC and synthetic messages of about 1,000 characters (median of 15 sends, 27
December 2026):

| Messages in each chat | One row for everything | Rows by chat |
| --- | --- | --- |
| 50 | 26 ms | 9 ms |
| 200 | 48 ms | 10 ms |
| 1,000 | 259 ms | 10 ms |

The script for this table is not in the repository. It ran the real app manager on a SQLite file, and
`npm run bench` keeps count of the characters that each send writes. A phone is slower. Its own
numbers need a [performance capture](../verification.md#performance-capture), which was not made.

While the owner changes the gateway, one row holds everything again, because that save can fail and is
then kept in memory. Each such save also removes the rows of the chats, so that a chat deleted during
the change leaves no text behind.

[PROTOCOL_CONTRACT.md](../../PROTOCOL_CONTRACT.md) records replay, queue and inventory observations;
[the client](../../packages/hermes-protocol/src/client.ts) and [app manager](../../app/src/state/index.ts)
contain the implementation. Host recovery tests do not replace phone network-loss acceptance.
