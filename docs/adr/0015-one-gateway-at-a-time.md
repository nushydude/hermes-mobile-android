# ADR 0015: One gateway at a time

- **Status:** Proposed
- **Recorded:** 26 December 2026
- **Decision makers:** Implementer proposes; the owner decides

## Context

The app connects to one Hermes gateway. An owner with Hermes on two PCs has to run connection setup to
change between them. The audit asked for a decision before anyone builds more, because it affects
storage, alerts and the widget.

Today each chat, draft, queued message and alert is stored with the address of its gateway
([ADR 0004](0004-durable-delivery-and-recovery.md)). Another gateway can be set up without losing them,
and connection setup can erase what an earlier one left. Only one address and token are stored
([ADR 0003](0003-tailnet-transport-and-credentials.md)).

## Decision

Stay with one connected gateway. All of Home, alerts, the widget, sharing, voice and Place visits then
have one answer to the question which Hermes is meant.

If the owner uses a second PC regularly, add a list of remembered gateways as the first step: keep the
address and token of each, and switch with one tap. The rest of the app stays as it is, because a
switch is what connection setup does now, without scanning again. Alerts from the PC (ntfy) would need
one subscription for each gateway in that step.

## Alternatives

**Several connections at once** would show all chats in one list and alert for each PC. It needs a
second connection, inventory, outbox and event stream in the state layer, which now holds exactly one;
a gateway name on every row, alert and share target; an answer for equal session IDs; and twice the
battery use in the background. No use for it has been recorded.

## Consequences

Alerts from a gateway that is not connected reach the phone only through ntfy, and only if its
subscription is the stored one. A chat cannot be moved between gateways.

New storage must keep the address of its gateway, so that the first step above stays possible.

## Evidence

Read in the source at `adbe13f`: the credential pair, the rows by address, `savedGateways` and
[gatewayErasure](../../app/src/gatewayErasure.ts). Nothing was built for this record.
