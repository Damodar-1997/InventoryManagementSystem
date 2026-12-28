import * as SQLite from 'expo-sqlite'

/**
 * The phone-only shop's own database (design 10 §4). Unlike the server mode's offline copy (ims-offline.db), this is
 * the shop's only copy of its data: it is never cleared by signing out. Ids are UUID v7 and codes are the server's,
 * so the data can move to a server later (§7).
 */
let opening: Promise<SQLite.SQLiteDatabase> | null = null

const SCHEMA_VERSION = 1

export function shopDatabase(): Promise<SQLite.SQLiteDatabase> {
  opening ??= (async () => {
    const db = await SQLite.openDatabaseAsync('ims-shop.db')
    await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version')
    if ((row?.user_version ?? 0) < SCHEMA_VERSION) {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY NOT NULL,
          user_name TEXT NOT NULL COLLATE NOCASE UNIQUE,
          full_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          must_change_password INTEGER NOT NULL DEFAULT 0,
          language TEXT,
          failed_sign_ins INTEGER NOT NULL DEFAULT 0,
          locked_until TEXT,
          last_sign_in_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS roles (
          id TEXT PRIMARY KEY NOT NULL,
          code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          description TEXT,
          is_system INTEGER NOT NULL,
          permissions TEXT NOT NULL,
          archived_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS user_roles (
          user_id TEXT NOT NULL REFERENCES users (id),
          role_id TEXT NOT NULL REFERENCES roles (id),
          PRIMARY KEY (user_id, role_id)
        );
        CREATE TABLE IF NOT EXISTS user_permissions (
          user_id TEXT NOT NULL REFERENCES users (id),
          code TEXT NOT NULL,
          is_granted INTEGER NOT NULL,
          PRIMARY KEY (user_id, code)
        );
        CREATE TABLE IF NOT EXISTS audit_log (
          id TEXT PRIMARY KEY NOT NULL,
          at TEXT NOT NULL,
          user_id TEXT,
          action TEXT NOT NULL,
          details TEXT
        );
        CREATE INDEX IF NOT EXISTS ix_audit_at ON audit_log (at);
        PRAGMA user_version = ${SCHEMA_VERSION};
      `)
    }
    return db
  })()
  return opening
}

/** Test only (testOnly.tsx): closes and deletes the shop's database, so the shop can be set up again. */
export async function deleteShopDatabase(): Promise<void> {
  const current = opening
  opening = null
  if (current) await (await current).closeAsync().catch(() => undefined)
  await SQLite.deleteDatabaseAsync('ims-shop.db')
}

export async function getShopMeta<T>(key: string, db?: SQLite.SQLiteDatabase): Promise<T | null> {
  const target = db ?? (await shopDatabase())
  const row = await target.getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)
  return row ? (JSON.parse(row.value) as T) : null
}

export async function setShopMeta(key: string, value: unknown, db?: SQLite.SQLiteDatabase): Promise<void> {
  const target = db ?? (await shopDatabase())
  await target.runAsync('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value))
}
