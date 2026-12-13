import { describe, expect, it } from "vitest";
import { JsonRpcGatewayError } from "@hermes-mobile/protocol";
import { formatSteerError, getSteerUiState, type SteerUiInput } from "./steerControls";

const baseInput: SteerUiInput = {
  running: true,
  draft: "",
  attachmentCount: 0,
  steerMode: false,
  steerBusy: false,
  uploading: false,
  submitting: false,
  sessionUnavailable: false,
  localRecovery: false,
};

describe("getSteerUiState", () => {
  it("enters steer mode when running with an empty draft", () => {
    expect(getSteerUiState(baseInput)).toEqual({
      visible: true,
      modeActive: false,
      disabled: false,
      pressAction: "enter_mode",
      label: "↗ Steer",
      accessibilityLabel: "Enter steer mode",
      placeholder: "Message Hermes…",
      composerSubmitAction: "queue",
      composerSubmitLabel: "Queue message",
    });
  });

  it("activates steer mode placeholder, cancel label, and composer steer submit", () => {
    expect(
      getSteerUiState({ ...baseInput, steerMode: true, draft: "Use the shorter list" }),
    ).toEqual({
      visible: true,
      modeActive: true,
      disabled: false,
      pressAction: "exit_mode",
      label: "Steering ×",
      accessibilityLabel: "Cancel steer mode",
      placeholder: "Steer current turn…",
      composerSubmitAction: "steer",
      composerSubmitLabel: "Steer current turn",
    });
  });

  it("offers 1-tap steer when text is already typed outside steer mode", () => {
    expect(getSteerUiState({ ...baseInput, draft: "  Focus on tests  " })).toEqual({
      visible: true,
      modeActive: false,
      disabled: false,
      pressAction: "send_steer",
      label: "↗ Steer",
      accessibilityLabel: "Steer current turn",
      placeholder: "Message Hermes…",
      composerSubmitAction: "queue",
      composerSubmitLabel: "Queue message",
    });
  });

  it("disables steer and shows Steering… while a request is in flight", () => {
    expect(getSteerUiState({ ...baseInput, steerBusy: true, draft: "Focus" })).toMatchObject({
      visible: true,
      disabled: true,
      pressAction: "noop",
      label: "Steering…",
      accessibilityLabel: "Steering current turn",
    });
  });

  it("keeps steer visible while busy even if the turn finishes mid-flight", () => {
    expect(getSteerUiState({ ...baseInput, running: false, steerBusy: true })).toMatchObject({
      visible: true,
      modeActive: false,
      disabled: true,
      pressAction: "noop",
      label: "Steering…",
    });
  });

  it("hides steer and clears active mode when attachments are staged", () => {
    expect(getSteerUiState({ ...baseInput, attachmentCount: 1, steerMode: true })).toMatchObject({
      visible: false,
      modeActive: false,
      disabled: true,
      pressAction: "noop",
      placeholder: "Message Hermes…",
      composerSubmitAction: "queue",
    });
  });

  it("hides steer and reverts composer submit to send when turn becomes idle", () => {
    expect(
      getSteerUiState({ ...baseInput, running: false, steerMode: true, draft: "Next prompt" }),
    ).toMatchObject({
      visible: false,
      modeActive: false,
      disabled: true,
      pressAction: "noop",
      placeholder: "Message Hermes…",
      composerSubmitAction: "send",
      composerSubmitLabel: "Send message",
    });
  });

  it("hides steer when session is unavailable or in local recovery", () => {
    expect(
      getSteerUiState({ ...baseInput, sessionUnavailable: true, steerMode: true }),
    ).toMatchObject({
      visible: false,
      modeActive: false,
      disabled: true,
    });
    expect(getSteerUiState({ ...baseInput, localRecovery: true, steerMode: true })).toMatchObject({
      visible: false,
      modeActive: false,
      disabled: true,
    });
  });
});

describe("formatSteerError", () => {
  it.each([
    ["invalid_params", "Could not send steering message. Check your text and try again."],
    ["execution_not_ready", "Hermes is no longer responding to that turn."],
    ["session_idle", "Hermes is no longer responding to that turn."],
    ["stale_generation", "That turn has already moved on. Try again."],
    ["unsupported_control", "This turn does not support steering."],
    [
      "steer_unavailable",
      "The running turn cannot accept a steer right now. Your message stayed queued.",
    ],
    ["admission_started", "That queued message has already started."],
    ["not_found", "This session or queued message is no longer available."],
    ["permission_denied", "You do not have permission to steer this session."],
    ["runtime_draining", "Hermes is restarting. Try again in a moment."],
    ["runtime_retired", "Hermes is restarting. Try again in a moment."],
  ])("maps gateway reason %s to a clear message", (reason, expected) => {
    const err = new JsonRpcGatewayError(reason, { code: 4001, data: { reason } });
    expect(formatSteerError(err)).toBe(expected);
  });

  it("falls back to gateway error message without JsonRpcGatewayError prefix for unknown reasons", () => {
    const err = new JsonRpcGatewayError("Something specific happened", {
      code: 4001,
      data: { reason: "custom_reason" },
    });
    expect(formatSteerError(err)).toBe("Something specific happened");
  });

  it("formats plain Error and unknown values", () => {
    expect(formatSteerError(new Error("Enter a message before steering."))).toBe(
      "Enter a message before steering.",
    );
    expect(formatSteerError("Network lost")).toBe("Network lost");
  });
});
