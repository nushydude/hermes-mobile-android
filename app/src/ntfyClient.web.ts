import type { NtfyHandlers, NtfyState, NtfyStatus } from "./ntfyClient";
import type { ParsedNtfySubscription } from "./ntfyCore";

export type { NtfyHandlers, NtfyState, NtfyStatus };

// With `?alerts=down`, the ntfy server on the PC does not answer.
const down = new URLSearchParams(globalThis.location?.search ?? "").get("alerts") === "down";
const WEB_STATE: NtfyState = {
  loaded: true,
  configured: down,
  hostLabel: null,
  status: down ? "reconnecting" : "unconfigured",
  errorMessage: null,
  changedAt: null,
  failingSince: down ? Date.now() : null,
};

export function getNtfyState(): NtfyState {
  return WEB_STATE;
}

export function subscribeNtfyState(_listener: () => void): () => void {
  return () => {};
}

export function useNtfyState(): NtfyState {
  return WEB_STATE;
}

export function setNtfyHandlers(_next: NtfyHandlers): void {}

export async function initializeNtfy(): Promise<void> {}

export function setNtfyActive(_nextActive: boolean): void {}

export function retryNtfyNow(): void {}

export function checkNtfyConnection(): void {}

export async function saveNtfySubscription(_rawUrl: string): Promise<ParsedNtfySubscription> {
  throw new Error("PC alerts are available in the Android app.");
}

export async function clearNtfySubscription(): Promise<void> {}
