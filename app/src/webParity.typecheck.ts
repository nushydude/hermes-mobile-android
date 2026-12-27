// Compile-time parity checks between native `.ts` modules and their `.web.ts` shims.
// TypeScript resolves bare imports to `.ts`, so without this file `.web.ts` exports can silently drift.
import type * as NativeNotifications from "./notifications";
import type * as WebNotifications from "./notifications.web";
import type * as NativePreferences from "./preferenceDatabase";
import type * as WebPreferences from "./preferenceDatabase.web";
import type * as NativePlaceVisits from "./components/placeVisitsNative";
import type * as WebPlaceVisits from "./components/placeVisitsNative.web";
import type * as NativeVoicePlayback from "./components/voicePlaybackNative";
import type * as WebVoicePlayback from "./components/voicePlaybackNative.web";
import type * as NativeVoiceCapture from "./components/voiceCapture";
import type * as WebVoiceCapture from "./components/voiceCapture.web";
import type * as NativeTaskStore from "./state/taskStore";
import type * as WebTaskStore from "./state/taskStore.web";
import type * as NativeState from "./state/index";
import type * as WebState from "./state/index.web";
import type * as NativeOutboundShare from "./sharing/outboundShare";
import type * as WebOutboundShare from "./sharing/outboundShare.web";
import type * as NativeSharing from "./sharing/nativeSharing";
import type * as WebSharing from "./sharing/nativeSharing.web";
import type * as NativeImageCopy from "./sharing/sharedImageCopy";
import type * as WebImageCopy from "./sharing/sharedImageCopy.web";
import type * as NativePhoneFiles from "./sharing/phoneFiles";
import type * as WebPhoneFiles from "./sharing/phoneFiles.web";
import type * as NativeMissionControl from "./components/missionControlNative";
import type * as WebMissionControl from "./components/missionControlNative.web";
import type * as NativeTemporaryFiles from "./temporaryFiles";
import type * as WebTemporaryFiles from "./temporaryFiles.web";
import type * as NativeNtfyClient from "./ntfyClient";
import type * as WebNtfyClient from "./ntfyClient.web";
import type * as NativeQrScanner from "./components/QrScanner";
import type * as WebQrScanner from "./components/QrScanner.web";
import type * as NativeAppLock from "./components/appLockNative";
import type * as WebAppLock from "./components/appLockNative.web";

type AssertAssignable<_Target, _Source extends _Target> = true;

export type _QrScannerParity = AssertAssignable<typeof NativeQrScanner, typeof WebQrScanner>;
export type _AppLockParity = AssertAssignable<typeof NativeAppLock, typeof WebAppLock>;

export type _NotificationsParity = AssertAssignable<
  {
    subscribeDeepLinkAction: typeof NativeNotifications.subscribeDeepLinkAction;
    getMonitorStatus: () => ReturnType<typeof NativeNotifications.getMonitorStatus>;
    subscribeMonitorStatus: typeof NativeNotifications.subscribeMonitorStatus;
    registerNotifications: typeof NativeNotifications.registerNotifications;
    setupNotifications: typeof NativeNotifications.setupNotifications;
    notifyEvent: (...args: Parameters<typeof NativeNotifications.notifyEvent>) => Promise<void>;
    clearGatewayAlerts: typeof NativeNotifications.clearGatewayAlerts;
    eraseGatewayAlerts: typeof NativeNotifications.eraseGatewayAlerts;
    alertSecureRequest: typeof NativeNotifications.alertSecureRequest;
    reconcileSnapshot: (
      ...args: Parameters<typeof NativeNotifications.reconcileSnapshot>
    ) => Promise<void>;
    getNotificationPermission: () => Promise<{ authorizationStatus: number }>;
    requestNotificationPermission: () => Promise<{ authorizationStatus: number }>;
    openNotificationSettings: typeof NativeNotifications.openNotificationSettings;
  },
  typeof WebNotifications
>;

export type _PreferenceDbParity = AssertAssignable<typeof NativePreferences, typeof WebPreferences>;
export type _PlaceVisitsParity = AssertAssignable<
  Pick<typeof NativePlaceVisits, "placeVisitsNative">,
  Pick<typeof WebPlaceVisits, "placeVisitsNative">
>;
export type _PlaceVisitSettingExport = AssertAssignable<
  NativePlaceVisits.PlaceVisitSetting,
  WebPlaceVisits.PlaceVisitSetting
>;
export type _VoicePlaybackParity = AssertAssignable<
  typeof NativeVoicePlayback,
  typeof WebVoicePlayback
>;
export type _VoiceCaptureParity = AssertAssignable<
  typeof NativeVoiceCapture,
  typeof WebVoiceCapture
>;
export type _TaskStoreParity = AssertAssignable<typeof NativeTaskStore, typeof WebTaskStore>;
export type _UseAppStoreParity = AssertAssignable<
  typeof NativeState.useAppStore,
  typeof WebState.useAppStore
>;
export type _OutboundShareParity = AssertAssignable<
  typeof NativeOutboundShare,
  typeof WebOutboundShare
>;
export type _SharingParity = AssertAssignable<typeof NativeSharing, typeof WebSharing>;
export type _ImageCopyParity = AssertAssignable<typeof NativeImageCopy, typeof WebImageCopy>;
export type _PhoneFilesParity = AssertAssignable<typeof NativePhoneFiles, typeof WebPhoneFiles>;
export type _MissionControlNativeParity = AssertAssignable<
  typeof NativeMissionControl,
  typeof WebMissionControl
>;
export type _TemporaryFilesParity = AssertAssignable<
  typeof NativeTemporaryFiles,
  typeof WebTemporaryFiles
>;
export type _NtfyClientParity = AssertAssignable<typeof NativeNtfyClient, typeof WebNtfyClient>;
