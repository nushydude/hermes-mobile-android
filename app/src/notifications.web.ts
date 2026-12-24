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
export const getNotificationPermission = async () => ({ authorizationStatus: 1 });
export const requestNotificationPermission = async () => ({ authorizationStatus: 1 });
export const openNotificationSettings = async () => {};
