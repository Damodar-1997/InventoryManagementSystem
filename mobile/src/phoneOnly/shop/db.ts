import * as SQLite from 'expo-sqlite'

/**
 * The phone-only shop's own database (design 10 §4). Unlike the server mode's offline copy (ims-offline.db), this is
 * the shop's only copy of its data: it is never cleared by signing out. Ids are UUID v7 and codes are the server's,
 * so the data can move to a server later (§7).
 */
let opening: Promise<SQLite.SQLiteDatabase> | null = null

const SCHEMA_VERSION = 6

/**
 * What a sync carries (design 11 §5.2), by entity: the table, its key column, and the columns that count as a change.
 * Child tables (barcodes, a user's roles, a bill's lines, a payment's allocations) log their parent.
 */
export const SYNC_TABLES: { table: string; entity: string; key: string; columns?: string[]; deletes?: boolean }[] = [
  { table: 'products', entity: 'product', key: 'id' },
  { table: 'barcodes', entity: 'product', key: 'product_id', deletes: true },
  { table: 'categories', entity: 'category', key: 'id' },
  { table: 'units', entity: 'unit', key: 'id' },
  { table: 'payment_methods', entity: 'method', key: 'id' },
  // The balance is worked out again after a sync, so posting a bill does not count as a change of the customer.
  { table: 'customers', entity: 'customer', key: 'id', columns: ['code', 'name', 'phone', 'email', 'gstin', 'state_code', 'address_line1', 'address_line2', 'city', 'postal_code', 'customer_type', 'opening_paise', 'credit_limit_paise', 'is_active'] },
  // The lock after wrong passwords stays on each phone.
  { table: 'users', entity: 'user', key: 'id', columns: ['user_name', 'full_name', 'password_hash', 'is_active', 'must_change_password', 'language', 'email', 'photo_id'] },
  { table: 'user_roles', entity: 'user', key: 'user_id', deletes: true },
  { table: 'user_permissions', entity: 'user', key: 'user_id', deletes: true },
  { table: 'roles', entity: 'role', key: 'id' },
  { table: 'invoices', entity: 'invoice', key: 'id' },
  { table: 'payments', entity: 'payment', key: 'id' },
  { table: 'payment_allocations', entity: 'payment', key: 'payment_id' },
  { table: 'stock_movements', entity: 'movement', key: 'id' },
  { table: 'customer_ledger', entity: 'ledger', key: 'id' },
  { table: 'adjustments', entity: 'adjustment', key: 'id' },
]

/** The change-log triggers: every change writes the row's key and where it came from (meta syncOrigin while merging). */
function syncTriggers(): string {
  const log = (entity: string, key: string) => `
      INSERT INTO sync_log (entity, key, at, origin) VALUES ('${entity}', ${key}, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), (SELECT json_extract(value, '$') FROM meta WHERE key = 'syncOrigin'));
      INSERT OR REPLACE INTO row_versions (entity, key, at) VALUES ('${entity}', ${key}, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));`
  return SYNC_TABLES.map((t) => {
    const of = t.columns ? ` OF ${t.columns.join(', ')}` : ''
    const name = `${t.table}_${t.entity}`
    return `
    CREATE TRIGGER IF NOT EXISTS sync_${name}_insert AFTER INSERT ON ${t.table} BEGIN${log(t.entity, `NEW.${t.key}`)}
    END;
    CREATE TRIGGER IF NOT EXISTS sync_${name}_update AFTER UPDATE${of} ON ${t.table} BEGIN${log(t.entity, `NEW.${t.key}`)}
    END;${t.deletes ? `
    CREATE TRIGGER IF NOT EXISTS sync_${name}_delete AFTER DELETE ON ${t.table} BEGIN${log(t.entity, `OLD.${t.key}`)}
    END;` : ''}`
  }).join('\n')
}

/**
 * Version 3: more phones (design 11). The phone each bill, payment, ledger line, stock line and record was made on
 * (null = the owner's main phone), products waiting for approval, the change log, and the main phone's list of phones.
 */
const PHONE_SYNC_CHANGES = `
  ALTER TABLE invoices ADD COLUMN phone_id TEXT;
  ALTER TABLE payments ADD COLUMN phone_id TEXT;
  ALTER TABLE customer_ledger ADD COLUMN phone_id TEXT;
  ALTER TABLE stock_movements ADD COLUMN phone_id TEXT;
  ALTER TABLE adjustments ADD COLUMN phone_id TEXT;
  ALTER TABLE products ADD COLUMN phone_id TEXT;
  ALTER TABLE products ADD COLUMN approval TEXT;
  CREATE INDEX IF NOT EXISTS ix_invoices_phone ON invoices (phone_id, created_at);
  CREATE TABLE IF NOT EXISTS sync_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    entity TEXT NOT NULL,
    key TEXT NOT NULL,
    at TEXT NOT NULL,
    origin TEXT
  );
  CREATE TABLE IF NOT EXISTS row_versions (
    entity TEXT NOT NULL,
    key TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (entity, key)
  );
  CREATE TABLE IF NOT EXISTS phones (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    series TEXT UNIQUE,
    phone_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    sent_upto INTEGER NOT NULL DEFAULT 0,
    received_upto INTEGER NOT NULL DEFAULT 0,
    last_seen_at TEXT,
    last_sync_at TEXT,
    created_at TEXT NOT NULL
  );
`

/**
 * Version 2: the shop's own work (stages 3–5). Money is kept in paise (whole numbers), quantities in the product's base
 * unit. A saved bill or receipt keeps the whole answer the screens show (data), so it reads back exactly as it was made.
 */
const SHOP_TABLES = `
  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY NOT NULL,
    parent_id TEXT,
    name TEXT NOT NULL,
    description TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS units (
    id TEXT PRIMARY KEY NOT NULL,
    code TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    decimals INTEGER NOT NULL DEFAULT 0,
    uqc TEXT,
    is_active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY NOT NULL,
    sku TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    brand TEXT,
    model TEXT,
    description TEXT,
    category_id TEXT,
    base_unit_id TEXT NOT NULL,
    selling_paise INTEGER NOT NULL,
    mrp_paise INTEGER,
    purchase_paise INTEGER NOT NULL DEFAULT 0,
    min_selling_paise INTEGER,
    price_includes_tax INTEGER NOT NULL DEFAULT 1,
    gst_rate REAL NOT NULL DEFAULT 0,
    hsn_code TEXT,
    priority_order INTEGER,
    min_stock_level REAL,
    status TEXT NOT NULL DEFAULT 'active',
    image_id TEXT,
    search_text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_products_name ON products (name);
  CREATE TABLE IF NOT EXISTS barcodes (
    code TEXT PRIMARY KEY NOT NULL,
    product_id TEXT NOT NULL REFERENCES products (id),
    is_primary INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS stock (
    product_id TEXT NOT NULL REFERENCES products (id),
    warehouse_id TEXT NOT NULL,
    quantity REAL NOT NULL DEFAULT 0,
    avg_cost_paise REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (product_id, warehouse_id)
  );
  CREATE TABLE IF NOT EXISTS stock_movements (
    id TEXT PRIMARY KEY NOT NULL,
    at TEXT NOT NULL,
    product_id TEXT NOT NULL,
    warehouse_id TEXT NOT NULL,
    movement_type TEXT NOT NULL,
    quantity REAL NOT NULL,
    unit_cost_paise REAL,
    balance_after REAL NOT NULL,
    document_type TEXT NOT NULL,
    document_id TEXT NOT NULL,
    document_no TEXT,
    user_id TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_movements_product ON stock_movements (product_id, at);
  CREATE TABLE IF NOT EXISTS adjustments (
    id TEXT PRIMARY KEY NOT NULL,
    adjustment_no TEXT NOT NULL UNIQUE,
    request_id TEXT UNIQUE,
    created_at TEXT NOT NULL,
    data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sequences (
    key TEXT PRIMARY KEY NOT NULL,
    last INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS payment_methods (
    id TEXT PRIMARY KEY NOT NULL,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    method_type TEXT NOT NULL,
    requires_reference INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY NOT NULL,
    code TEXT,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    gstin TEXT,
    state_code TEXT,
    address_line1 TEXT,
    address_line2 TEXT,
    city TEXT,
    postal_code TEXT,
    customer_type TEXT NOT NULL DEFAULT 'retail',
    opening_paise INTEGER NOT NULL DEFAULT 0,
    credit_limit_paise INTEGER,
    balance_paise INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    search_text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS customer_ledger (
    id TEXT PRIMARY KEY NOT NULL,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    at TEXT NOT NULL,
    entry_type TEXT NOT NULL,
    reference_type TEXT NOT NULL,
    reference_id TEXT NOT NULL,
    reference_no TEXT,
    debit_paise INTEGER NOT NULL DEFAULT 0,
    credit_paise INTEGER NOT NULL DEFAULT 0,
    balance_after_paise INTEGER NOT NULL,
    note TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_ledger_customer ON customer_ledger (customer_id, at);
  CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY NOT NULL,
    invoice_no TEXT NOT NULL UNIQUE,
    client_transaction_id TEXT UNIQUE,
    customer_id TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    status TEXT NOT NULL,
    grand_paise INTEGER NOT NULL,
    due_paise INTEGER NOT NULL,
    search_text TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_invoices_created ON invoices (created_at);
  CREATE TABLE IF NOT EXISTS invoice_lines (
    invoice_id TEXT NOT NULL REFERENCES invoices (id),
    line_no INTEGER NOT NULL,
    product_id TEXT NOT NULL,
    base_quantity REAL NOT NULL,
    taxable_paise INTEGER NOT NULL,
    total_paise INTEGER NOT NULL,
    cost_paise INTEGER NOT NULL,
    PRIMARY KEY (invoice_id, line_no)
  );
  CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY NOT NULL,
    receipt_no TEXT NOT NULL UNIQUE,
    client_transaction_id TEXT UNIQUE,
    customer_id TEXT,
    method_id TEXT NOT NULL,
    amount_paise INTEGER NOT NULL,
    unallocated_paise INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS payment_allocations (
    payment_id TEXT NOT NULL REFERENCES payments (id),
    invoice_id TEXT NOT NULL REFERENCES invoices (id),
    amount_paise INTEGER NOT NULL,
    PRIMARY KEY (payment_id, invoice_id)
  );
`

export function shopDatabase(): Promise<SQLite.SQLiteDatabase> {
  opening ??= (async () => {
    const db = await SQLite.openDatabaseAsync('ims-shop.db')
    // A bill's transaction may hold the write lock for a moment: other writes wait for it instead of failing.
    await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
    const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version')
    const version = row?.user_version ?? 0
    if (version < 2) {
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
          updated_at TEXT NOT NULL,
          email TEXT,
          photo_id TEXT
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
      `)
      await db.execAsync(SHOP_TABLES)
      await db.execAsync('PRAGMA user_version = 2;')
    }
    if (version < 3) {
      await db.withExclusiveTransactionAsync(async (txn) => {
        await txn.execAsync(PHONE_SYNC_CHANGES)
        await txn.execAsync(syncTriggers())
        await txn.execAsync('PRAGMA user_version = 3;')
      })
    }
    if (version < 4) {
      // The shop package (design 10 §4.7a): the Owner role gets its two new permissions.
      await db.withExclusiveTransactionAsync(async (txn) => {
        const owners = await txn.getAllAsync<{ id: string; permissions: string }>("SELECT id, permissions FROM roles WHERE code = 'TENANT_ADMIN'")
        for (const role of owners) {
          const codes = new Set(JSON.parse(role.permissions) as string[])
          for (const code of ['shop.package.export', 'shop.package.import']) codes.add(code)
          await txn.runAsync('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify([...codes]), role.id)
        }
        await txn.execAsync('PRAGMA user_version = 4;')
      })
    }
    if (version < 5) {
      // An e-mail for each person (ADR 0030): for Forgot password and the welcome e-mail. Its change must sync too.
      await db.withExclusiveTransactionAsync(async (txn) => {
        const has = await txn.getAllAsync<{ name: string }>('PRAGMA table_info(users)')
        if (!has.some((c) => c.name === 'email')) await txn.execAsync('ALTER TABLE users ADD COLUMN email TEXT;')
        await txn.execAsync('DROP TRIGGER IF EXISTS sync_users_user_update;')
        await txn.execAsync(syncTriggers())
        await txn.execAsync('PRAGMA user_version = 5;')
      })
    }
    if (version < 6) {
      // A profile picture for each person: a file in the shop's picture folder, like product pictures. It syncs too.
      await db.withExclusiveTransactionAsync(async (txn) => {
        const has = await txn.getAllAsync<{ name: string }>('PRAGMA table_info(users)')
        if (!has.some((c) => c.name === 'photo_id')) await txn.execAsync('ALTER TABLE users ADD COLUMN photo_id TEXT;')
        await txn.execAsync('DROP TRIGGER IF EXISTS sync_users_user_update;')
        await txn.execAsync(syncTriggers())
        await txn.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION};`)
      })
    }
    return db
  })()
  return opening
}

/** Closes and deletes the shop's database: before a different shop is activated (erase.ts), and test only (testOnly.tsx). */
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
