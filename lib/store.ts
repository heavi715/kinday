import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { editorialDraw, type Draw } from './content.ts';
import { aiConfig } from './ai.ts';
import type { Zodiac } from './rules.ts';
import type { ReportDecision, ReportItem, ReportReason } from './report-contract.ts';
import type { Blessing, Preview, PublicPost, Visibility } from './publication-contract.ts';

const cache = globalThis as typeof globalThis & {
  kindayDatabase?: DatabaseSync;
  kindaySchemaVersion?: number;
};
const schemaVersion = 5;

function database() {
  if (cache.kindayDatabase && cache.kindaySchemaVersion === schemaVersion) return cache.kindayDatabase;
  const path = resolve(process.env.KINDAY_DB_PATH ?? '.data/kinday.sqlite');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = cache.kindayDatabase ?? new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS guests (
      id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      guest_id TEXT NOT NULL REFERENCES guests(id),
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS wechat_accounts (
      app_id TEXT NOT NULL, open_id TEXT NOT NULL,
      guest_id TEXT NOT NULL UNIQUE REFERENCES guests(id),
      PRIMARY KEY (app_id, open_id)
    );
    CREATE TABLE IF NOT EXISTS draws (
      guest_id TEXT REFERENCES guests(id) NOT NULL,
      date TEXT NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY (guest_id, date)
    );
    CREATE TABLE IF NOT EXISTS profiles (
      guest_id TEXT PRIMARY KEY REFERENCES guests(id), zodiac TEXT
    );
    CREATE TABLE IF NOT EXISTS draw_jobs (
      guest_id TEXT NOT NULL, date TEXT NOT NULL, deadline INTEGER NOT NULL,
      token TEXT, lease_until INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (guest_id, date),
      FOREIGN KEY (guest_id, date) REFERENCES draws(guest_id, date)
    );
    CREATE INDEX IF NOT EXISTS draw_job_deadline ON draw_jobs(deadline);
    CREATE TABLE IF NOT EXISTS notes (
      guest_id TEXT REFERENCES guests(id) NOT NULL,
      date TEXT NOT NULL, mood TEXT NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY (guest_id, date)
    );
    CREATE TABLE IF NOT EXISTS publications (
      token TEXT PRIMARY KEY NOT NULL CHECK (length(token) = 32),
      owner_id TEXT NOT NULL REFERENCES guests(id),
      date TEXT NOT NULL,
      body TEXT,
      visibility TEXT NOT NULL CHECK (visibility IN ('link_only', 'square')),
      created_at INTEGER NOT NULL,
      revoked_at INTEGER,
      CHECK ((revoked_at IS NULL AND body IS NOT NULL) OR (revoked_at IS NOT NULL AND body IS NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS active_publication_per_note
      ON publications(owner_id, date) WHERE revoked_at IS NULL;
    CREATE INDEX IF NOT EXISTS square_publications
      ON publications(created_at DESC, token DESC) WHERE revoked_at IS NULL AND visibility = 'square';
    CREATE TABLE IF NOT EXISTS publication_blessings (
      token TEXT NOT NULL REFERENCES publications(token),
      guest_id TEXT NOT NULL REFERENCES guests(id),
      type TEXT NOT NULL CHECK (type IN ('愿你顺利', '给你一点勇气', '今天辛苦了')),
      PRIMARY KEY (token, guest_id)
    );
    CREATE TABLE IF NOT EXISTS publication_reports (
      token TEXT NOT NULL REFERENCES publications(token),
      reporter_id TEXT NOT NULL REFERENCES guests(id),
      reason TEXT NOT NULL CHECK (reason IN ('垃圾信息', '骚扰或攻击', '泄露隐私', '其他不适当内容')),
      created_at INTEGER NOT NULL,
      decision TEXT CHECK (decision IN ('hide', 'dismiss')),
      decided_at INTEGER,
      CHECK ((decision IS NULL) = (decided_at IS NULL)),
      PRIMARY KEY (token, reporter_id)
    );
    CREATE INDEX IF NOT EXISTS pending_publication_reports
      ON publication_reports(token, created_at) WHERE decision IS NULL;
    CREATE INDEX IF NOT EXISTS publications_owner_date ON publications(owner_id, date);
  `);
  // Import legacy token hashes once; repeating this would revive revoked sessions.
  db.exec('BEGIN IMMEDIATE');
  try {
    const version = db.prepare('PRAGMA user_version').get()?.user_version as number;
    if (version < 4) {
      db.exec(`INSERT OR IGNORE INTO sessions SELECT id, id, expires_at FROM guests;
        PRAGMA user_version = 4;`);
    }
    if (version < 5) {
      db.exec("ALTER TABLE sessions ADD COLUMN channel TEXT NOT NULL DEFAULT 'browser' CHECK (channel IN ('browser', 'miniprogram')); PRAGMA user_version = 5;");
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  cache.kindayDatabase = db;
  cache.kindaySchemaVersion = schemaVersion;
  return db;
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
export const sessionAge = 60 * 60 * 24 * 90;
export const moods = ['顺利', '平常', '有点累'] as const;
export type Note = { mood: (typeof moods)[number]; body: string };

export function createGuest() {
  const token = randomBytes(32).toString('base64url');
  inTransaction((db) => {
    const expires = Date.now() + sessionAge * 1000;
    db.prepare('INSERT INTO guests VALUES (?, ?)').run(hash(token), expires);
    db.prepare('INSERT INTO sessions (token_hash, guest_id, expires_at) VALUES (?, ?, ?)').run(hash(token), hash(token), expires);
  });
  return token;
}

export function identify(token?: string) {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = database().prepare(`SELECT s.guest_id FROM sessions s JOIN guests g ON g.id = s.guest_id
    WHERE s.token_hash = ? AND s.channel = 'browser' AND s.expires_at > ? AND g.expires_at > ?`).get(hash(token), Date.now(), Date.now());
  return row ? String(row.guest_id) : null;
}

export function isWeChatUser(id: string): boolean {
  return !!database().prepare('SELECT 1 FROM wechat_accounts WHERE guest_id = ?').get(id);
}

export function identifyMiniProgram(token: string | undefined, appId: string): string | null {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = database().prepare(`SELECT s.guest_id FROM sessions s
    JOIN guests g ON g.id = s.guest_id JOIN wechat_accounts w ON w.guest_id = s.guest_id
    WHERE s.token_hash = ? AND s.channel = 'miniprogram' AND w.app_id = ?
      AND s.expires_at > ? AND g.expires_at > ?`).get(hash(token), appId, Date.now(), Date.now());
  return row ? String(row.guest_id) : null;
}

export function loginWithMiniProgram(appId: string, openId: string): string {
  return loginWithWeChatSession(appId, openId, 'miniprogram');
}

export function loginWithWeChat(appId: string, openId: string, guestToken?: string): string {
  return loginWithWeChatSession(appId, openId, 'browser', guestToken);
}

function loginWithWeChatSession(appId: string, openId: string, channel: 'browser' | 'miniprogram', guestToken?: string): string {
  if (!appId || !openId || appId.length > 128 || openId.length > 256) throw new Error('微信身份无效');
  return inTransaction((db) => {
    const previousId = identify(guestToken);
    const account = db.prepare('SELECT guest_id FROM wechat_accounts WHERE app_id = ? AND open_id = ?').get(appId, openId);
    let id = account ? String(account.guest_id) : null;
    if (!id) {
      // Only a first login can promote its own guest data. Existing accounts never
      // silently import a different browser's private records.
      id = previousId && !isWeChatUser(previousId) ? previousId : randomBytes(32).toString('hex');
      db.prepare('INSERT OR IGNORE INTO guests VALUES (?, ?)').run(id, Number.MAX_SAFE_INTEGER);
      db.prepare('UPDATE guests SET expires_at = ? WHERE id = ?').run(Number.MAX_SAFE_INTEGER, id);
      db.prepare('INSERT INTO wechat_accounts VALUES (?, ?, ?)').run(appId, openId, id);
    }
    const token = randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions (token_hash, guest_id, expires_at, channel) VALUES (?, ?, ?, ?)')
      .run(hash(token), id, Date.now() + sessionAge * 1000, channel);
    if (guestToken) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash(guestToken));
    return token;
  });
}

function inTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = database();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function readZodiac(id: string): Zodiac | null {
  const row = database().prepare('SELECT zodiac FROM profiles WHERE guest_id = ?').get(id);
  return (row?.zodiac as Zodiac | null) ?? null;
}

export function saveZodiac(id: string, zodiac: Zodiac | null) {
  database().prepare(`INSERT INTO profiles VALUES (?, ?)
    ON CONFLICT (guest_id) DO UPDATE SET zodiac = excluded.zodiac`).run(id, zodiac);
}

export function readDay(id: string, date: string) {
  const db = database();
  // Expiration releases the immutable editor snapshot even if no worker is online.
  db.prepare('DELETE FROM draw_jobs WHERE guest_id = ? AND date = ? AND deadline <= ?').run(id, date, Date.now());
  const row = db.prepare(`SELECT draws.payload, draw_jobs.deadline FROM draws
    LEFT JOIN draw_jobs USING (guest_id, date)
    WHERE draws.guest_id = ? AND draws.date = ?`).get(id, date);
  const note = db.prepare('SELECT mood, body FROM notes WHERE guest_id = ? AND date = ?').get(id, date);
  return {
    date, draw: row && row.deadline === null ? JSON.parse(String(row.payload)) as Draw : null,
    pending: typeof row?.deadline === 'number',
    note: (note as Note | undefined) ?? null,
  };
}

export function drawToday(id: string, date: string) {
  inTransaction((db) => {
    if (db.prepare('SELECT 1 FROM draws WHERE guest_id = ? AND date = ?').get(id, date)) return;
    const payload = editorialDraw(date, id, readZodiac(id) ?? undefined);
    db.prepare('INSERT INTO draws VALUES (?, ?, ?)').run(id, date, JSON.stringify(payload));
    if (aiConfig()) {
      db.prepare('INSERT INTO draw_jobs (guest_id, date, deadline) VALUES (?, ?, ?)').run(id, date, Date.now() + 4000);
    }
  });
  return readDay(id, date);
}

type Job = { id: string; date: string; token: string; deadline: number; draw: Draw };

export function claimDrawJob(): Job | null {
  return inTransaction((db) => {
    const now = Date.now();
    db.prepare('DELETE FROM draw_jobs WHERE deadline <= ?').run(now);
    const row = db.prepare(`SELECT guest_id AS id, date, deadline, payload FROM draw_jobs
      JOIN draws USING (guest_id, date) WHERE lease_until <= ? ORDER BY deadline LIMIT 1`).get(now);
    if (!row) return null;
    const { id, date, deadline, payload } = row as { id: string; date: string; deadline: number; payload: string };
    const token = randomBytes(16).toString('hex');
    db.prepare('UPDATE draw_jobs SET token = ?, lease_until = ? WHERE guest_id = ? AND date = ?')
      .run(token, Math.min(now + 3500, deadline), id, date);
    return { id, date, deadline, token, draw: JSON.parse(payload) as Draw };
  });
}

export function finishDrawJob(job: Job, draw: Draw | null) {
  return inTransaction((db) => {
    const now = Date.now();
    const result = db.prepare(`DELETE FROM draw_jobs WHERE guest_id = ? AND date = ?
      AND token = ? AND lease_until > ? AND deadline > ?`).run(job.id, job.date, job.token, now, now);
    if (!result.changes) return false;
    if (draw) {
      db.prepare('UPDATE draws SET payload = ? WHERE guest_id = ? AND date = ?')
        .run(JSON.stringify(draw), job.id, job.date);
    }
    return true;
  });
}

export function saveNote(id: string, date: string, note: Note) {
  database().prepare(`INSERT INTO notes VALUES (?, ?, ?, ?)
    ON CONFLICT (guest_id, date) DO UPDATE SET mood = excluded.mood, body = excluded.body`)
    .run(id, date, note.mood, note.body);
  return readDay(id, date);
}

export function history(id: string, month: string) {
  const prefix = month + '-%';
  return database().prepare(`
    SELECT date, MAX(has_draw) AS hasDraw, MAX(has_note) AS hasNote
    FROM (SELECT date, 1 AS has_draw, 0 AS has_note FROM draws WHERE guest_id = ? AND date LIKE ?
      UNION ALL SELECT date, 0, 1 FROM notes WHERE guest_id = ? AND date LIKE ?)
    GROUP BY date ORDER BY date
  `).all(id, prefix, id, prefix);
}

type PublicationRow = {
  token: string;
  date: string;
  body: string;
  visibility: Visibility;
  created_at: number;
  blessing_count: number;
  own_blessing: Blessing | null;
  is_owner: number | null;
};

const activePublications = `
  SELECT p.token, p.date, p.body, p.visibility, p.created_at,
    (SELECT COUNT(*) FROM publication_blessings b WHERE b.token = p.token) AS blessing_count,
    mine.type AS own_blessing, p.owner_id = ? AS is_owner
  FROM publications p JOIN guests author ON author.id = p.owner_id
  LEFT JOIN publication_blessings mine
    ON mine.token = p.token AND mine.guest_id = ?
  WHERE p.revoked_at IS NULL AND author.expires_at > ?
`;

function serializePublication(row: PublicationRow): PublicPost {
  return {
    token: row.token,
    date: row.date,
    body: row.body,
    visibility: row.visibility,
    createdAt: new Date(row.created_at).toISOString(),
    blessingCount: row.blessing_count,
    ownBlessing: row.own_blessing,
    isOwner: row.is_owner === 1,
  };
}

export function previewPublication(id: string, date: string): Preview | null {
  const row = database().prepare('SELECT body FROM notes WHERE guest_id = ? AND date = ?').get(id, date);
  if (!row) return null;
  return { date, body: Array.from(String(row.body)).slice(0, 1000).join('') };
}

export function publishNote(id: string, date: string, expectedBody: string, visibility: Visibility): PublicPost | 'changed' | 'moderated' | null {
  return inTransaction((db) => {
    const preview = previewPublication(id, date);
    if (!preview) return null;
    if (preview.body !== expectedBody) return 'changed';
    const existing = ownPublication(id, date);
    if (existing) return existing;
    const moderated = db.prepare(`SELECT 1 FROM publications p JOIN publication_reports r USING (token)
      WHERE p.owner_id = ? AND p.date = ? AND r.decision = 'hide' LIMIT 1`).get(id, date);
    if (moderated) return 'moderated';
    const token = randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO publications (token, owner_id, date, body, visibility, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(token, id, date, preview.body, visibility, Date.now());
    return publicPublication(token, id);
  });
}

export function ownPublication(id: string, date: string): PublicPost | null {
  const row = database().prepare(activePublications + 'AND p.owner_id = ? AND p.date = ?')
    .get(id, id, Date.now(), id, date) as PublicationRow | undefined;
  return row ? serializePublication(row) : null;
}

export function publicPublication(token: string, viewerId: string | null): PublicPost | null {
  const row = database().prepare(activePublications + 'AND p.token = ?')
    .get(viewerId, viewerId, Date.now(), token) as PublicationRow | undefined;
  return row ? serializePublication(row) : null;
}

export function listSquare(viewerId: string | null): PublicPost[] {
  const rows = database().prepare(activePublications + `AND p.visibility = 'square'
    ORDER BY p.created_at DESC, p.token DESC LIMIT 30`).all(viewerId, viewerId, Date.now()) as PublicationRow[];
  return rows.map(serializePublication);
}

export function revokePublication(id: string, token: string): boolean {
  return inTransaction((db) => {
    const row = db.prepare('SELECT revoked_at FROM publications WHERE token = ? AND owner_id = ?').get(token, id);
    if (!row) return false;
    if (row.revoked_at === null) {
      removePublicSnapshot(db, token, Date.now());
    }
    return true;
  });
}

export function setBlessing(id: string, token: string, type: Blessing): PublicPost | 'own' | null {
  return inTransaction((db) => {
    const post = publicPublication(token, id);
    if (!post) return null;
    if (post.isOwner) return 'own';
    db.prepare(`INSERT INTO publication_blessings (token, guest_id, type) VALUES (?, ?, ?)
      ON CONFLICT (token, guest_id) DO UPDATE SET type = excluded.type`).run(token, id, type);
    return publicPublication(token, id);
  });
}

function removePublicSnapshot(db: DatabaseSync, token: string, time: number) {
  db.prepare('UPDATE publications SET revoked_at = ?, body = NULL WHERE token = ?').run(time, token);
  db.prepare('DELETE FROM publication_blessings WHERE token = ?').run(token);
}

export function reportPublication(id: string, token: string, reason: ReportReason): 'ok' | 'own' | 'missing' {
  return inTransaction((db) => {
    const post = publicPublication(token, id);
    if (!post) return 'missing';
    if (post.isOwner) return 'own';
    db.prepare(`INSERT INTO publication_reports (token, reporter_id, reason, created_at)
      VALUES (?, ?, ?, ?) ON CONFLICT (token, reporter_id) DO NOTHING`).run(token, id, reason, Date.now());
    return 'ok';
  });
}

export function listReports(): ReportItem[] {
  const rows = database().prepare(`
    WITH backlog AS (
      SELECT p.token, p.date, p.body, MAX(r.created_at) AS last_report
      FROM publication_reports r
      JOIN publications p ON p.token = r.token
      JOIN guests author ON author.id = p.owner_id
      WHERE r.decision IS NULL AND p.revoked_at IS NULL AND author.expires_at > ?
      GROUP BY p.token
      ORDER BY last_report DESC, p.token DESC LIMIT 30
    )
    SELECT b.*, r.reason, COUNT(*) AS tally
    FROM backlog b JOIN publication_reports r ON r.token = b.token
    WHERE r.decision IS NULL
    GROUP BY b.token, r.reason
    ORDER BY b.last_report DESC, b.token DESC, r.reason
  `).all(Date.now()) as {
    token: string; date: string; body: string; last_report: number; reason: ReportReason; tally: number;
  }[];
  const reports = new Map<string, ReportItem>();
  for (const {token, date, body, last_report, reason, tally} of rows) {
    const item = reports.get(token) ?? {
      token, date, body, lastReportedAt: new Date(last_report).toISOString(), reportCount: 0, reasons: [],
    };
    item.reportCount += tally;
    item.reasons.push({reason, count: tally});
    reports.set(token, item);
  }
  return [...reports.values()];
}

export function decideReports(token: string, decision: ReportDecision): boolean {
  return inTransaction((db) => {
    if (!publicPublication(token, null)) return false;
    const time = Date.now();
    const result = db.prepare(`UPDATE publication_reports SET decision = ?, decided_at = ?
      WHERE token = ? AND decision IS NULL`).run(decision, time, token);
    if (!result.changes) return false;
    if (decision === 'hide') removePublicSnapshot(db, token, time);
    return true;
  });
}
