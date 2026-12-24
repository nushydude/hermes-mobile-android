import { useEffect, useState } from "react";
import { AppState, Text, View } from "react-native";
import { readPreference, writePreference } from "../preferenceDatabase";
import { colors } from "../theme";
import { placeVisitNotices, stillDismissed } from "./placeVisitWarnings";
import { placeVisitsNative, type StoppedRecording } from "./placeVisitsNative";
import { Button, Card, ui } from "./UI";

const DISMISSED = "place_visit_notices_dismissed";
const NONE: StoppedRecording = { visits: null, automatic: null };

function readDismissed(): StoppedRecording {
  try {
    return { ...NONE, ...JSON.parse(readPreference(DISMISSED) ?? "{}") };
  } catch {
    return NONE;
  }
}

/** Says on Home that location recording or its uploads stopped, until that is solved or dismissed. */
export function PlaceVisitNotices({ visible, onOpen }: { visible: boolean; onOpen: () => void }) {
  const [stopped, setStopped] = useState(NONE);
  const [dismissed, setDismissed] = useState(readDismissed);
  const dismiss = (next: StoppedRecording) => {
    writePreference(DISMISSED, JSON.stringify(next));
    setDismissed(next);
  };

  useEffect(() => {
    if (!visible) return;
    let current = true;
    const check = async () => {
      const next = await placeVisitsNative?.stopped?.().catch(() => null);
      if (!current || !next) return;
      setStopped(next);
      const saved = readDismissed();
      const kept = stillDismissed(next, saved);
      if (kept.visits !== saved.visits || kept.automatic !== saved.automatic) dismiss(kept);
    };
    void check();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void check();
    });
    return () => {
      current = false;
      listener.remove();
    };
  }, [visible]);

  return placeVisitNotices(stopped, dismissed).map(({ title, detail, kinds }) => (
    <Card key={title} style={{ gap: 6 }}>
      <Text
        accessibilityRole="header"
        style={[ui.text, { color: colors.warning, fontWeight: "700" }]}
      >
        {title}
      </Text>
      <Text style={ui.muted}>{detail}</Text>
      <View style={[ui.row, { flexWrap: "wrap" }]}>
        <Button label="Open Place Visits" about={title} onPress={onOpen} />
        <Button
          label="Dismiss"
          about={title}
          secondary
          onPress={() =>
            dismiss(kinds.reduce((all, kind) => ({ ...all, [kind]: stopped[kind] }), dismissed))
          }
        />
      </View>
    </Card>
  ));
}
