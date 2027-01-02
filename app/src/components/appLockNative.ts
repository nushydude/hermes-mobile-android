import type { ComponentType } from "react";
import { View, type ViewProps } from "react-native";
import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { LockDevice } from "./appLock";

/** Null in a build without the module. */
export const appLockNative = requireOptionalNativeModule<LockDevice>("HermesAppLock");

/** While `covered`, the keys of a connected keyboard do not reach what is in it. */
export const CoveredView: ComponentType<ViewProps & { covered: boolean }> = appLockNative
  ? requireNativeView("HermesAppLock")
  : View;
