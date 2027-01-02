# ADR 0006: Continuity-first foreground voice

- **Status:** Accepted
- **Decision date:** 16 November 2026; hands-free authorized 17 November 2026
- **Recorded:** 17 November 2026
- **Decision makers:** Owner and implementer

## Context

The owner wants to speak within the same session and keep its selected model and reasoning settings.
The gateway's audio routes were initially source research, so the owner required an audio smoke before
app changes. The initial plan excluded voice; the owner subsequently authorized this follow-up and
later authorized opt-in hands-free operation.

## Decision

In an existing chat, capture foreground audio, use the gateway's transcription route, submit the
result through the ordinary durable text outbox, then speak only the matching completed reply through
the gateway speech route. The original voice sheet offered Review first with an editable transcript
and explicit Send. The later full-screen entry starts hands-free after permission and readiness
checks. Hands-free uses local room calibration and speech/pause detection and re-arms
only after the matching reply finishes speaking naturally and a cooldown. Errors, missing metering,
requests, backgrounding and connection gaps stop or pause the loop.

Use one recorder metering stream for feedback and detection. Preserve the typed draft and session
model/reasoning; do not use `voice_turn` or `voice_context` to silently select auxiliary settings.
Never infer an approval from voice. Ending voice stops local audio, not already accepted Hermes work.

The first sheet and its **Review first** step were later removed (noted 26 December 2026). Voice now
always starts hands-free and sends without a review of the transcript. The other limits above hold.

## Alternatives

Speaking provisional deltas was rejected: they can be interim commentary before further tool work,
and the inspected stream has no immutable final-sentence signal. Hermes marks both since then, see
[Early speech](#early-speech-trial-27-december-2026). A live voice integration that does
not preserve every spoken exchange canonically cannot yet satisfy the continuity requirement.

## Consequences

This is a turn-based transcription/text/speech pipeline, not a native real-time voice model or live
transcript. Full model/tool execution still happens before reply speech begins. No background
microphone service was added. Talking during initial calibration can mask initial speech; sudden
noise can resemble speech. Actual phone acoustics, Bluetooth routing, interruptions and hands-free
reliability require owner testing.

## Early speech (trial, 27 December 2026)

The current gateway closes each remark between two steps with `message.interim`, an empty
`message.delta` or both, and it numbers the text of a turn, so the client can drop repeats and see gaps. Hermes
Desktop already speaks while a reply is written, including these remarks. The app offers the same as a
trial: **Settings → Chats → Start speaking early**, off at first and only for hands-free conversations.

- Only text that later text cannot change is spoken early: whole paragraphs, list items and code blocks,
  and whole sentences without open emphasis, code or links. Code is not read out.
- When the turn ends, the final reply decides. Only what was not yet spoken follows. When a spoken part
  has changed, the app says "Hermes has changed this reply." and goes on with the first sentence that
  differs. A reply that was spoken as a remark is not repeated.
- Remarks between steps are spoken too. They are the reason that long turns are not silent.
- A pause, the end of voice, a failed or stopped turn, a request, a gap in the events and a playback
  error stop the speech, and later text of that turn stays silent.
- Hermes takes no new message during a turn. An interruption therefore silences the rest of the turn, and
  the app listens when it has ended. It does not stop the work.
- Text whose submission is not certain is not spoken early. Without early text, the reply is spoken as
  before.

Whether this becomes the default depends on use on the owner's phone. Read-aloud of typed messages still
speaks only complete replies.

## Evidence

The successful Tailscale audio and same-session smoke, as well as the first synthetic recognition
failure, are recorded in [PROTOCOL_CONTRACT.md](../../PROTOCOL_CONTRACT.md). The
[original hands-free design](../designs/handsfree-v1/DESIGN.md) preceded the
[full-screen design](../designs/handsfree-v2/DESIGN.md). See
[ADR 0012](0012-shared-conversation-controls-and-observed-tasks.md) for speech ownership and
[verification](../verification.md) for device acceptance.
