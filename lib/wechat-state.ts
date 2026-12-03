import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const oauthStateAge = 600;

function withDatabase<T>(action: (db: DatabaseSync) => T): T {
  const path = resolve(process.env.KINDAY_DB_PATH ?? '.data/kinday.sqlite');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS wechat_oauth_states (
        digest TEXT PRIMARY KEY, return_to TEXT NOT NULL, expires_at INTEGER NOT NULL
      )`);
    return action(db);
  } finally { db.close(); }
}

export function createWeChatState(returnTo: string) {
  const state = randomBytes(32).toString('base64url');
  withDatabase((db) => {
    db.prepare('DELETE FROM wechat_oauth_states WHERE expires_at <= ?').run(Date.now());
    db.prepare('INSERT INTO wechat_oauth_states VALUES (?, ?, ?)')
      .run(hash(state), returnTo, Date.now() + oauthStateAge * 1000);
  });
  return state;
}

export function consumeWeChatState(state: string, cookieState?: string): string | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(state) || state !== cookieState) return null;
  return withDatabase((db) => {
    const row = db.prepare('DELETE FROM wechat_oauth_states WHERE digest = ? RETURNING return_to, expires_at').get(hash(state));
    return row && Number(row.expires_at) > Date.now() ? String(row.return_to) : null;
  });
}
