import appConfig from "../app.json";
import autoloopBuild from "./autoloopBuild.json";

export const buildVersion = appConfig.expo.version;
export const buildVersionCode = appConfig.expo.android.versionCode;
export const buildId = autoloopBuild.batchId ?? `v${buildVersion}-c${buildVersionCode}`;
export const activeExperimentIds: readonly string[] = Array.isArray(autoloopBuild.experimentIds)
  ? (autoloopBuild.experimentIds as unknown[]).filter((id): id is string => typeof id === "string")
  : [];
