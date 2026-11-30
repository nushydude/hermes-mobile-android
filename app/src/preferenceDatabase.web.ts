const values = new Map<string, string>();
if (new URLSearchParams(globalThis.location?.search ?? "").get("scenario") === "typed-audio") {
  values.set("speak_replies", "1");
}
export function readPreference(key: string) {
  return values.get(key);
}
export function writePreference(key: string, value: string) {
  values.set(key, value);
}
