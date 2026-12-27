export type DeepLinkAction = "inbox" | "ops";
export const subscribeDeepLinkAction = (_listener: (action: DeepLinkAction) => void) => () => {};
export const getMonitorStatus = () => "off" as const;
export const subscribeMonitorStatus = (_listener: () => void) => () => {};
export const registerNotifications = () => {};
export const setupNotifications = () => () => {};
export const notifyEvent = async (..._args: unknown[]) => {};
export const clearGatewayAlerts = async (_origin: string) => {};
export const eraseGatewayAlerts = async (_origin: string) => {};
export const alertSecureRequest =
  (..._args: unknown[]) =>
  () => {};
export const reconcileSnapshot = async (..._args: unknown[]) => {};
let allowed = !new URLSearchParams(globalThis.location?.search ?? "").has("silenced");
export const getNotificationPermission = async () => ({ authorizationStatus: allowed ? 1 : 0 });
export const requestNotificationPermission = getNotificationPermission;
export const openNotificationSettings = async () => {
  allowed = true;
};
