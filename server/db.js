import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

export const DB_PATH = process.env.GMS_DB || join(DATA_DIR, 'grants.db');

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec(readFileSync(join(__dirname, 'schema.sql'), 'utf8'));

/** all(sql, ...params) -> rows */
export const all = (sql, ...params) => db.prepare(sql).all(...params);
/** one(sql, ...params) -> row | undefined */
export const one = (sql, ...params) => db.prepare(sql).get(...params);
/** run(sql, ...params) -> { changes, lastInsertRowid } */
export const run = (sql, ...params) => db.prepare(sql).run(...params);

export const now = () => new Date().toISOString();
export const today = () => new Date().toISOString().slice(0, 10);

/**
 * Insert helper. Booleans are coerced to 0/1 and undefined to null because
 * node:sqlite only binds null, number, bigint, string and Uint8Array.
 */
export function insert(table, data) {
  const keys = Object.keys(data);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
  return run(sql, ...keys.map((k) => bind(data[k])));
}

export function update(table, id, data) {
  const keys = Object.keys(data);
  if (!keys.length) return { changes: 0 };
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`;
  return run(sql, ...keys.map((k) => bind(data[k])), id);
}

export function bind(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

export function isSeeded() {
  const r = one('SELECT COUNT(*) AS n FROM grants');
  return (r?.n ?? 0) > 0;
}
