# ADR 0007: Warm Forest presentation and calm connection feedback

- **Status:** Accepted
- **Decision date:** 16 November 2026; revised through 17 November 2026
- **Recorded:** 17 November 2026
- **Decision makers:** Owner and implementer

## Context

The owner asked for a friendly, polished phone experience rather than a dense technical interface,
and reviewed a visual design before authorizing implementation. Routine startup connection changes
and reasoning/tool output were distracting; approvals and failures still need to remain visible.

## Decision

Use the owner-approved Warm Forest visual direction with generous touch targets, clear action icons,
colours and system-respecting haptics. Start connection attempts immediately and allow ten seconds
before showing routine connection notices at startup, after a disconnect from Ready or when
returning to the foreground while disconnected. Default to a clean chat. A device-local setting
reveals reasoning and tool activity. Requests requiring attention, errors and ordinary messages remain
visible. Preserve scroll intent when the user moves away from the latest message.

The initial single-line composer was superseded by the owner's 17 November request: it starts compact,
grows with wrapped text/newlines and scrolls after its height limit. Enter adds a newline; Send remains
explicit. Chat actions, loaded-message Find and loaded-inventory filters were later approved.

### Declared dark (26 December 2026)

The palette is dark only, but the app told Android that it follows the phone's theme. On a phone in
light mode, Android draws its own dialogs light then. `app.json` now declares the dark theme.

A light theme is not planned. It would need a second set of the 20 colours, checked for contrast, and
a look at each screen, the widget and the voice animation. The owner can ask for it.

## Alternatives

Exposing every internal event by default makes the chat harder to read. Hiding actual approvals,
delivery errors or persistent connection failures would obscure decisions the owner needs to make.

## Consequences

The activity setting changes presentation, not gateway execution or approval handling. Search in chat
currently covers loaded visible messages, and Home filters cover the loaded inventory and recoverable
local work. The app's screen palette uses the dark Warm Forest colors.

## Evidence

The [Warm Forest design](../designs/warm-forest-v1/DESIGN.md) preserves the approved visual
direction. See the [implementation guide](../architecture.md) for the current screens and
[verification](../verification.md) for owner acceptance.
