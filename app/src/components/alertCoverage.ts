/** How often the app looks for approvals in running chats that send it no live events. */
export const APPROVAL_CHECK_MINUTES = 2;
/** The most chats that one check asks about, so that its cost stays fixed. */
export const MAX_APPROVAL_SESSIONS = 12;

/** What the in-app alerts cover. `supported` is false when the gateway cannot list approvals. */
export const alertCoverage = (supported: boolean | null) =>
  supported === false
    ? "Alerts cover the eight chats you used last. This gateway cannot list requests in other chats, so those alert only through PC alerts."
    : `Alerts cover the eight chats you used last. While the app is open or the monitor runs, approvals in other running chats alert within about ${APPROVAL_CHECK_MINUTES} minutes, or later if more than ${MAX_APPROVAL_SESSIONS} are running. Questions and finished turns in those chats alert only through PC alerts.`;
