import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { appManager, useAppStore } from "../state";
import { colors } from "../theme";
import type { Delivery } from "../types";
import { deliverySummary, kindText, timeline, waitingIn } from "./deliveryText";
import { showError } from "./showError";
import { Sheet } from "./Sheet";
import { defaultFormatShortTime } from "./sinceYouLeft";
import { singleTap } from "./tapGuard";
import { Button, Card, ui } from "./UI";

/** What happened to each message that this phone sent in a chat, and what is safe to do now. */
export function DeliverySheet({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const deliveries = useAppStore((s) => s.chats[sessionId]?.deliveries);
  const pending = useAppStore((s) => s.chats[sessionId]?.pending);
  const usable = useAppStore((s) => {
    const chat = s.chats[sessionId];
    return !chat?.sessionUnavailable && !chat?.localRecovery;
  });
  const connected = useAppStore((s) => s.connection === "ready");
  const waiting = useAppStore((s) => waitingIn(s.outbox, s.queuedEdits, sessionId));
  const [checking, setChecking] = useState<string | null>(null);

  const check = ({ id, admission_id }: Delivery) => {
    if (!admission_id) return;
    setChecking(id);
    void appManager
      .checkDelivery(sessionId, admission_id)
      .catch((error) => showError("Could not check this message", error))
      .finally(() => setChecking(null));
  };
  const retry = ({ id, kind }: Delivery) =>
    void (kind === "edit" ? appManager.retryQueuedEdit(id) : appManager.retryOutbox(id)).catch(
      (error) => showError("Retry failed", error),
    );

  return (
    <Sheet visible title="Delivery history" onClose={onClose}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 24, gap: 12 }}>
        <Text style={ui.muted}>
          {deliveries?.length
            ? "The last messages that this phone sent in this chat, newest first. Their first words stay here, also of a message that you discarded, until you delete the chat or erase this gateway."
            : "This phone has not sent a message in this chat yet. What it sent before this list existed is not in it."}
        </Text>
        {[...(deliveries ?? [])].reverse().map((delivery) => {
          const now = deliverySummary(delivery, { connected, waiting, pending: pending ?? [] });
          const name = delivery.text || (delivery.images === 1 ? "Image" : "Images");
          return (
            <Card
              key={delivery.id}
              style={now.warning ? { borderColor: colors.warning, borderWidth: 1 } : undefined}
            >
              {delivery.kind !== "message" && <Text style={ui.muted}>{kindText(delivery)}</Text>}
              <Text style={ui.text} numberOfLines={3}>
                {name}
              </Text>
              <Text
                style={{
                  color: now.warning ? colors.warning : colors.accent,
                  fontSize: 15,
                  fontWeight: "700",
                }}
              >
                {now.label}
              </Text>
              {!!now.next && <Text style={ui.muted}>{now.next}</Text>}
              <View accessible accessibilityLabel={spoken(delivery)} style={{ gap: 2 }}>
                {timeline(delivery).map(({ at, text }, n) => (
                  <Text key={n} style={[ui.muted, { fontSize: 13 }]}>
                    {defaultFormatShortTime(at)} · {text}
                  </Text>
                ))}
              </View>
              {now.retry && (
                <Button
                  label="Retry"
                  about={name}
                  secondary
                  disabled={!usable}
                  onPress={singleTap(() => retry(delivery))}
                />
              )}
              {now.check && (
                <Button
                  label={checking === delivery.id ? "Asking Hermes…" : "Ask Hermes about it"}
                  about={name}
                  secondary
                  disabled={!connected || !usable || checking !== null}
                  onPress={singleTap(() => check(delivery))}
                />
              )}
            </Card>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}

const spoken = (delivery: Delivery) =>
  `${kindText(delivery)}. ${timeline(delivery)
    .map(({ at, text }) => `${defaultFormatShortTime(at)}, ${text}`)
    .join(". ")}`;
