import { requireOptionalNativeModule } from "expo-modules-core";
import type { LockDevice } from "./appLock";

/** Null in a build without the module. */
export const appLockNative = requireOptionalNativeModule<LockDevice>("HermesAppLock");
