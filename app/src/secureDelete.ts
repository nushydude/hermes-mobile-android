/** Part of opening a database. SQLite then overwrites a deleted row, which would stay in the file. */
export const SECURE_DELETE = "PRAGMA secure_delete = ON;";
