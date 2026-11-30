export const getMonitorStatus = () => "off" as const;
export const subscribeMonitorStatus = (_listener: () => void) => () => {};
export const registerNotifications = () => {};
export const setupNotifications = () => () => {};
export const notifyEvent = (..._args: any[]) => {};
export const reconcileSnapshot = (..._args: any[]) => {};
export const getNotificationPermission = async () => "unavailable" as const;
export const requestNotificationPermission = async () => "unavailable" as const;
export const openNotificationSettings = async () => {};
