const values = new Map<string, string>();
const params = new URLSearchParams(globalThis.location?.search ?? "");
const scenario = params.get("scenario");
if (scenario === "typed-audio") values.set("speak_replies", "1");
if (scenario === "lock" || params.has("lock")) values.set("app_lock", "1");
if (scenario === "broken-chat" || scenario === "long-output") values.set("show_activity", "1");
export function readPreference(key: string): string | undefined | null {
  return values.get(key);
}
export function vacuumPreferences() {}
export function writePreference(key: string, value: string) {
  values.set(key, value);
  return true;
}
