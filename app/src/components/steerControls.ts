import { JsonRpcGatewayError, jsonRpcErrorReason } from "@hermes-mobile/protocol";

export interface SteerUiInput {
  running: boolean;
  draft: string;
  attachmentCount: number;
  steerMode: boolean;
  steerBusy: boolean;
  uploading: boolean;
  submitting: boolean;
  sessionUnavailable: boolean;
  localRecovery: boolean;
}

export type SteerPressAction = "noop" | "enter_mode" | "exit_mode" | "send_steer";
export type ComposerSubmitAction = "send" | "queue" | "steer";

export interface SteerUiState {
  visible: boolean;
  modeActive: boolean;
  disabled: boolean;
  pressAction: SteerPressAction;
  label: string;
  accessibilityLabel: string;
  placeholder: string;
  composerSubmitAction: ComposerSubmitAction;
  composerSubmitLabel: string;
}

/** Derive status-bar Steer control state and composer submit semantics from live turn and draft state. */
export function getSteerUiState(input: SteerUiInput): SteerUiState {
  const available = input.running && !input.sessionUnavailable && !input.localRecovery;
  const hasText = !!input.draft.trim();
  const hasAttachments = input.attachmentCount > 0;
  const visible = (available && !hasAttachments) || input.steerBusy;
  const modeActive = available && !hasAttachments && input.steerMode;
  const disabled =
    input.steerBusy || input.uploading || input.submitting || !available || hasAttachments;

  let pressAction: SteerPressAction;
  if (disabled) pressAction = "noop";
  else if (modeActive) pressAction = "exit_mode";
  else if (hasText) pressAction = "send_steer";
  else pressAction = "enter_mode";

  const label = input.steerBusy ? "Steering…" : modeActive ? "Steering ×" : "↗ Steer";

  const accessibilityLabel = input.steerBusy
    ? "Steering current turn"
    : modeActive
      ? "Cancel steer mode"
      : hasText
        ? "Steer current turn"
        : "Enter steer mode";

  const placeholder = modeActive ? "Steer current turn…" : "Message Hermes…";
  const composerSubmitAction: ComposerSubmitAction = modeActive
    ? "steer"
    : input.running
      ? "queue"
      : "send";
  const composerSubmitLabel = modeActive
    ? "Steer current turn"
    : input.running
      ? "Queue message"
      : "Send message";

  return {
    visible,
    modeActive,
    disabled,
    pressAction,
    label,
    accessibilityLabel,
    placeholder,
    composerSubmitAction,
    composerSubmitLabel,
  };
}

const STEER_REASON_MESSAGES: Record<string, string> = {
  invalid_params: "Could not send steering message. Check your text and try again.",
  execution_not_ready: "Hermes is no longer responding to that turn.",
  session_idle: "Hermes is no longer responding to that turn.",
  stale_generation: "That turn has already moved on. Try again.",
  unsupported_control: "This turn does not support steering.",
  steer_unavailable:
    "The running turn cannot accept a steer right now. Your message stayed queued.",
  admission_started: "That queued message has already started.",
  not_found: "This session or queued message is no longer available.",
  permission_denied: "You do not have permission to steer this session.",
  runtime_draining: "Hermes is restarting. Try again in a moment.",
  runtime_retired: "Hermes is restarting. Try again in a moment.",
};

/** Format gateway and transport steer failures into concise user-facing text. */
export function formatSteerError(error: unknown): string {
  if (error instanceof JsonRpcGatewayError) {
    const rawReason = jsonRpcErrorReason(error);
    const reason = typeof rawReason === "string" ? rawReason : error.message;
    if (reason && reason in STEER_REASON_MESSAGES) {
      return STEER_REASON_MESSAGES[reason];
    }
    return error.message || "Could not steer this turn.";
  }
  if (error instanceof Error) {
    return error.message || "Could not steer this turn.";
  }
  return String(error) || "Could not steer this turn.";
}
