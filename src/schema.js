// Tables are created automatically on first request (see ensureSchema in worker.js).
export const SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS invoices (
    id              TEXT PRIMARY KEY,
    kind            TEXT NOT NULL DEFAULT 'invoice',
    seller_uid      TEXT NOT NULL,
    seller_username TEXT NOT NULL,
    title           TEXT NOT NULL,
    note            TEXT NOT NULL DEFAULT '',
    amount          TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'open',
    created_at      INTEGER NOT NULL,
    paid_count      INTEGER NOT NULL DEFAULT 0,
    paid_units      INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_invoices_seller ON invoices (seller_uid, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS payments (
    payment_id        TEXT PRIMARY KEY,
    invoice_id        TEXT NOT NULL,
    buyer_uid         TEXT NOT NULL,
    buyer_username    TEXT NOT NULL DEFAULT '',
    amount            TEXT NOT NULL,
    status            TEXT NOT NULL,
    txid              TEXT,
    created_at        INTEGER NOT NULL,
    completed_at      INTEGER,
    fee               TEXT,
    payout_amount     TEXT,
    payout_status     TEXT,
    payout_payment_id TEXT,
    payout_txid       TEXT,
    payout_error      TEXT,
    payout_attempts   INTEGER NOT NULL DEFAULT 0,
    payout_locked_at  INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments (invoice_id)`,
  `CREATE INDEX IF NOT EXISTS idx_payments_payout ON payments (payout_status)`,
];
