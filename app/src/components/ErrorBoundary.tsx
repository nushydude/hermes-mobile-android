import { Component, useEffect, type ReactNode } from "react";
import { BackHandler, Platform, Text, View } from "react-native";
import { appManager } from "../state";
import { Button, ui } from "./UI";

export const LEAVE_CHAT = { label: "Back to chats", onPress: () => appManager.goHome() };

type Props = {
  children: ReactNode;
  /** What stopped, for example "This chat". */
  name: string;
  /** A way out, for a screen that can be left. Android Back uses it too. */
  leave?: { label: string; onPress: () => void };
  /** Shown instead of the recovery view, where there is no room for one. */
  fallback?: ReactNode;
  /** Trying again starts by itself when this changes. */
  resetKey?: unknown;
};

/** Keeps a rendering error in one part of the app, and offers a way back. */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(previous: Props) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.retry();
  }
  retry = () => this.setState({ failed: false });
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return <Recovery name={this.props.name} leave={this.props.leave} onRetry={this.retry} />;
  }
}

function Recovery({
  name,
  leave,
  onRetry,
}: Pick<Props, "name" | "leave"> & { onRetry: () => void }) {
  const onLeave = leave?.onPress;
  useEffect(() => {
    if (Platform.OS === "web" || !onLeave) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onLeave();
      return true;
    });
    return () => subscription.remove();
  }, [onLeave]);
  return (
    <View accessibilityLiveRegion="polite" style={{ padding: 24, gap: 14 }}>
      <Text accessibilityRole="header" style={ui.heading}>
        {name} stopped working
      </Text>
      <Text style={ui.text}>
        Something could not be shown. Your chats and drafts are kept, and Hermes keeps running.
      </Text>
      <Button label="Try again" onPress={onRetry} />
      {leave && <Button label={leave.label} secondary onPress={leave.onPress} />}
    </View>
  );
}
