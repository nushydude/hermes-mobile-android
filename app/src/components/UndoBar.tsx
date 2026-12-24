import { useEffect, useState } from "react";
import { AccessibilityInfo, Alert, Platform, Text, View } from "react-native";
import { settledTap } from "./tapGuard";
import { Button, ui } from "./UI";
import { colors } from "../theme";

export type UndoOffer = { text: string; undo: () => Promise<unknown> };

/** How long the offer stays. A screen reader user needs time to reach it, so then it has no end. */
async function offerTime() {
  const usual = 10_000;
  // The browser preview has no such settings.
  if (Platform.OS === "web") return usual;
  const [reader, recommended] = await Promise.all([
    AccessibilityInfo.isScreenReaderEnabled(),
    AccessibilityInfo.getRecommendedTimeoutMillis(usual),
  ]).catch(() => [false, usual] as const);
  return reader ? null : recommended;
}

/** Offers to reverse the last action. The offer stays when that fails, because it may be the only way. */
export function UndoBar({
  offer,
  onClose,
}: {
  offer: UndoOffer | null;
  /** Gets the offer that ended. A newer one may be shown by then. */
  onClose: (offer: UndoOffer) => void;
}) {
  const [undoing, setUndoing] = useState<UndoOffer | null>(null);
  const busy = !!offer && undoing === offer;
  useEffect(() => {
    if (!offer || busy) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let open = true;
    void offerTime().then((ms) => {
      if (open && ms !== null) timer = setTimeout(() => onClose(offer), ms);
    });
    return () => {
      open = false;
      clearTimeout(timer);
    };
  }, [offer, busy]);
  if (!offer) return null;
  return (
    <View
      style={[
        ui.row,
        {
          backgroundColor: colors.raised,
          borderRadius: 16,
          paddingLeft: 16,
          paddingRight: 6,
          paddingVertical: 6,
        },
      ]}
    >
      <Text
        accessibilityLiveRegion="polite"
        numberOfLines={2}
        style={{ color: colors.text, flex: 1 }}
      >
        {offer.text}
      </Text>
      <Button
        label="Undo"
        secondary
        disabled={busy}
        onPress={settledTap(() => {
          setUndoing(offer);
          void offer
            .undo()
            .then(
              () => onClose(offer),
              (error) =>
                Alert.alert(
                  "Could not undo",
                  error instanceof Error ? error.message : String(error),
                ),
            )
            .finally(() => setUndoing((current) => (current === offer ? null : current)));
        })}
      />
    </View>
  );
}
