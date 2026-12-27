import * as SQLite from 'expo-sqlite'

/**
 * The phone's own database for offline billing (docs/design/05 §3): a copy of the products, stock and customers the
 * user may sell to, and the outbox of work made without internet. The copy is replaced by the next download; the
 * outbox is never deleted by the app until the server has answered every row (rule 24: offline work is not lost).
 */
let opening: Promise<SQLite.SQLiteDatabase> | null = null

const SCHEMA_VERSION = 1

export function database(): Promise<SQLite.SQLiteDatabase> {
  opening ??= (async () => {
    const db = await SQLite.openDatabaseAsync('ims-offline.db')
    await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version')
    if ((row?.user_version ?? 0) < SCHEMA_VERSION) {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS products (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          search TEXT NOT NULL,
          active INTEGER NOT NULL,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS barcodes (
          code TEXT NOT NULL,
          product_id TEXT NOT NULL,
          unit_id TEXT,
          PRIMARY KEY (code, product_id)
        );
        CREATE INDEX IF NOT EXISTS ix_barcodes_product ON barcodes (product_id);
        CREATE TABLE IF NOT EXISTS stock (
          warehouse_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          available REAL NOT NULL,
          PRIMARY KEY (warehouse_id, product_id)
        );
        CREATE TABLE IF NOT EXISTS customers (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          search TEXT NOT NULL,
          active INTEGER NOT NULL,
          local INTEGER NOT NULL DEFAULT 0,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS outbox (
          id TEXT PRIMARY KEY NOT NULL,
          tenant_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          operation TEXT NOT NULL,
          payload TEXT NOT NULL,
          created_at TEXT NOT NULL,
          summary TEXT NOT NULL,
          number TEXT,
          amount REAL,
          status TEXT NOT NULL DEFAULT 'pending',
          result TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS ix_outbox_status ON outbox (tenant_id, status, seq);
        PRAGMA user_version = ${SCHEMA_VERSION};
      `)
    }
    return db
  })()
  return opening
}

export async function getMeta<T>(key: string): Promise<T | null> {
  const db = await database()
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)
  return row ? (JSON.parse(row.value) as T) : null
}

export async function setMeta(key: string, value: unknown, db?: SQLite.SQLiteDatabase): Promise<void> {
  const target = db ?? (await database())
  await target.runAsync('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value))
}

export async function deleteMeta(...keys: string[]): Promise<void> {
  const db = await database()
  for (const key of keys) await db.runAsync('DELETE FROM meta WHERE key = ?', key)
}

/** Lower-case text without accents, for searching names, SKUs and phone numbers. */
export function searchText(...parts: (string | null | undefined)[]): string {
  return parts
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}
