// Accès base de données — SQLite intégré à Node (node:sqlite).
// Toute la persistance passe par ce module : pour migrer vers PostgreSQL,
// seules ces fonctions (one / all / run / tx) sont à réécrire.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config, ROOT } from './config.js';

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
export const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
db.exec(fs.readFileSync(path.join(ROOT, 'src', 'schema.sql'), 'utf8'));

// Migrations légères : colonnes ajoutées après la mise en ligne.
const hasColumn = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
for (const [table, col, def] of [['push_subscriptions', 'p256dh', "TEXT NOT NULL DEFAULT ''"], ['push_subscriptions', 'auth', "TEXT NOT NULL DEFAULT ''"],
  ['categories', 'age_restricted', 'INTEGER NOT NULL DEFAULT 0'], ['categories', 'legal_notice', "TEXT NOT NULL DEFAULT ''"],
  ['orders', 'age_check', 'INTEGER NOT NULL DEFAULT 0'], ['orders', 'tip_cents', 'INTEGER NOT NULL DEFAULT 0'],
  ['orders', 'signup_free_delivery', 'INTEGER NOT NULL DEFAULT 0'], ['users', 'welcome_delivery_eligible', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'welcome_delivery_order_id', 'INTEGER'], ['categories', 'parent_id', 'INTEGER'], ['products', 'stars', 'INTEGER NOT NULL DEFAULT 0'], ['categories', 'instore_only', 'INTEGER NOT NULL DEFAULT 0'],
  ['products', 'thc', "TEXT NOT NULL DEFAULT ''"], ['products', 'nicotine', "TEXT NOT NULL DEFAULT ''"],
  ['products', 'contenance', "TEXT NOT NULL DEFAULT ''"], ['products', 'ingredients', "TEXT NOT NULL DEFAULT ''"]]) {
  if (!hasColumn(table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
// Paiements Mollie / Stancer : la contrainte CHECK de « payments.provider » est élargie (SQLite impose de recréer la table).
{
  const def = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payments'").get()?.sql || '';
  if (def && !def.includes("'stancer'")) {
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      db.exec('BEGIN');
      db.exec(`${def.replace(/CREATE TABLE (IF NOT EXISTS )?"?payments"?/, 'CREATE TABLE payments_new').replace(/IN \('stripe',('mollie',)?'demo','cash'\)/, "IN ('stripe','mollie','stancer','demo','cash')")};
        INSERT INTO payments_new SELECT * FROM payments; DROP TABLE payments; ALTER TABLE payments_new RENAME TO payments;
        CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys = ON'); }
  }
}
// Plus de minimum de commande : toutes les zones acceptent n'importe quel montant.
db.exec('UPDATE delivery_zones SET min_order_cents = 0 WHERE min_order_cents != 0');

const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) { s = db.prepare(sql); cache.set(sql, s); }
  return s;
}
const plain = (row) => (row ? { ...row } : undefined);

export const one = (sql, ...params) => plain(stmt(sql).get(...params));
export const all = (sql, ...params) => stmt(sql).all(...params).map(plain);
export const run = (sql, ...params) => stmt(sql).run(...params);

/** Copie cohérente de toute la base dans un fichier (sauvegarde à chaud, sans arrêter le site). */
export function backupTo(file) {
  db.exec(`VACUUM INTO '${String(file).replace(/'/g, "''")}'`);
}

let depth = 0;
/** Exécute fn dans une transaction (verrou d'écriture immédiat). */
export function tx(fn) {
  if (depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    depth--;
  }
}

export const nowIso = () => new Date().toISOString();

// Paramètres clé/valeur (JSON)
export function getSetting(key, fallback = null) {
  const row = one('SELECT value FROM settings WHERE key = ?', key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}
export function setSetting(key, value) {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
}
