import * as SQLite from "expo-sqlite";
import { SECURE_DELETE } from "./secureDelete";

const RETRY_MS = 5_000;
let db: SQLite.SQLiteDatabase | null = null;
let retryAt = -Infinity;

/**
 * Opened on first use, so that a storage failure cannot stop the app from starting. Reads happen for
 * every screen update, so after a failure they wait before they open it again.
 */
function open(read = false) {
  if (db) return db;
  if (read && performance.now() < retryAt) throw new Error("Preferences are unavailable.");
  retryAt = performance.now() + RETRY_MS;
  const opened = SQLite.openDatabaseSync("hermes-preferences.db");
  opened.execSync(
    SECURE_DELETE +
      "CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)",
  );
  db = opened;
  return db;
}
/** The stored value, undefined when there is none, or null when storage cannot be read. */
export function readPreference(key: string): string | undefined | null {
  try {
    return open(true).getFirstSync<{ value: string }>(
      "SELECT value FROM preferences WHERE key = ?",
      key,
    )?.value;
  } catch {
    return null;
  }
}
/** Versions without SECURE_DELETE left replaced values in the file. */
export function vacuumPreferences() {
  try {
    open().execSync("VACUUM");
  } catch {}
}
/** Throws when the value could not be saved. */
export function writePreference(key: string, value: string) {
  open().runSync("INSERT OR REPLACE INTO preferences (key, value) VALUES (?, ?)", key, value);
}
