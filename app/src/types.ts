import type {
  ConnectionState,
  GatewayEvent,
  PendingSubmission,
  Snapshot,
} from "@hermes-mobile/protocol";
import type { ModelNotice } from "./state/modelNotice";

export type SessionRow = Record<string, unknown> & {
  id: string;
  title?: string | null;
  running?: boolean;
  pinned?: boolean | null;
  preview?: string | null;
  model?: string | null;
  cwd?: string | null;
  last_active_at?: string | number | null;
};
export type DeliveryStep =
  | "saved"
  | "sent"
  /** No answer came, so it may have arrived. */
  | "unanswered"
  | "confirmed"
  /** Hermes said no. */
  | "refused"
  /** Stays on the phone because of another problem. */
  | "held"
  | "steered"
  /** Hermes could not steer with it, so it went as a message. */
  | "resent"
  | "discarded"
  | "withdrawn"
  /** Hermes no longer knows whether it ran. */
  | "lost"
  | "finished";
/** What happened to a message that this phone sent. */
export interface Delivery {
  /** The submission ID. A steer has none, so it gets an ID that only the phone knows. */
  id: string;
  kind: "message" | "edit" | "steer";
  /** The beginning of the text. */
  text: string;
  images?: number;
  admission_id?: string;
  steps: Array<{ step: DeliveryStep; at: number; detail?: string }>;
}
export interface ChatState {
  draftAttachments?: Array<{ uri: string; path: string; mime: string }>;
  importedShareIds?: string[];
  snapshot: Snapshot | null;
  messages: unknown[];
  liveText: string;
  blocks: GatewayEvent[];
  prompts: unknown[];
  pending: unknown[];
  /** A Stop holds the queued messages back. Absent when the gateway cannot do that. */
  queueHeld?: boolean;
  /** Stays when it is dismissed, because Hermes can ask the same again. */
  modelNotice?: ModelNotice;
  usage: unknown;
  running: boolean;
  localMessages: Array<{
    submission_id: string;
    text: string;
    attachments?: Array<{ path: string; mime: string }>;
    admission_id?: string;
    status: "pending" | "accepted" | "completed" | "failed";
    enqueue_order: number;
    row_ids?: number[];
  }>;
  partialUnavailable: boolean;
  /** Undefined until checked; null once the visible history reaches the oldest page. */
  cursor: string | null | undefined;
  /** True when auto-confirmation stopped at budget or errored without full overlap. */
  transcriptIncomplete?: boolean;
  /** Human-readable error when confirmation or load-older failed. */
  transcriptSyncError?: string | null;
  draftAlternatives?: string[];
  sessionUnavailable?: boolean;
  /** Local work whose session has not been established by the bounded inventory. */
  localRecovery?: boolean;
  /** True while an optimistic new chat is awaiting gateway session.create. */
  creating?: boolean;
  /** Error message when optimistic background creation failed. */
  createError?: string | null;
  /**
   * Options chosen when starting an optimistic new chat. With the same request ID, the gateway answers
   * a repeat with the chat that it already created.
   */
  createOptions?: { cwd?: string; model?: string; provider?: string; request_id?: string };
  todos?: Array<{ id?: string; content: string; status: string }>;
  riskAlerts?: Array<{
    id: string;
    toolId: string;
    name: string;
    risk: string;
    findings: string[];
    redacted: boolean;
  }>;
  reviewSummaries?: Array<{ id: string; text: string }>;
  /** The last messages from this phone, oldest first. */
  deliveries?: Delivery[];
  btwReplies?: Array<{
    id: string;
    text: string;
    ok: boolean;
    kind: "btw" | "background" | "command";
    /** The slash command that gave this result. */
    command?: string;
  }>;
  moaStatus?: {
    phase?: string;
    completed?: number;
    total?: number;
    aggregating?: boolean;
  } | null;
}
export interface QueuedEdit {
  session_id: string;
  admission_id: string;
  submission_id: string;
  text: string;
  enqueue_order: number;
  /** Images of the original message, which the replacement must name again to keep. */
  attachments?: Array<{ path: string; mime: string }>;
  error?: string;
  /** The gateway's reason for refusing the edit, when the app knows what it means. */
  reason?: string;
}
/** A queued message that is open in the composer. The chat's own draft is not touched. */
export interface QueuedDraft {
  admission_id: string;
  original: string;
  text: string;
}
export interface AppState {
  /** Whether the saved state was read, so that the app can show its screens. */
  started: boolean;
  /** The gateway has more stored chats than the list shows. */
  historyTruncated: boolean;
  /** Where the next stored chats start. Only a gateway that sends the list in pages sets it. */
  sessionCursor?: string | null;
  credentialsConfigured: boolean;
  connection: ConnectionState;
  gatewayUsesTailscale?: boolean;
  vpnActive?: boolean | null;
  error: string | null;
  sessions: SessionRow[];
  /** Whether this gateway has answered with its chats since the app started. Unset while waiting. */
  sessionList?: "loaded" | "failed";
  pendingSessionTitles: Record<string, string>;
  /** Titles of the archived chats that were opened: the list of chats leaves them out. */
  archivedTitles: Record<string, string>;
  activeSessionId: string | null;
  historyOpenError?: boolean;
  /** Chats that send this phone nothing, because the gateway refused to open them again. */
  chatsWithoutUpdates: readonly string[];
  chats: Record<string, ChatState>;
  drafts: Record<string, string>;
  outbox: Array<PendingSubmission & { enqueue_order: number; error?: string }>;
  queuedEdits: QueuedEdit[];
  /** Queued messages being edited, by chat. */
  queuedDrafts: Record<string, QueuedDraft>;
  /** The password, secret or code request being shown. */
  secureRequest: SecureRequest | null;
  /** Later requests, which are shown in arrival order after this one. */
  secureWaiting: number;
}
export interface SecureRequest {
  id: number;
  method: "sudo" | "secret" | "vault.code";
  params: Record<string, unknown>;
}
