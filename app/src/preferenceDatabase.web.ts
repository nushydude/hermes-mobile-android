const values = new Map<string, string>();
export function readPreference(key: string) {
  return values.get(key);
}
export function writePreference(key: string, value: string) {
  values.set(key, value);
}
