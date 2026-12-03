import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import {
  createGuest, identify, loginWithWeChat, isWeChatUser,
  saveNote, readDay, saveZodiac, readZodiac, publishNote, publicPublication,
} from '../lib/store.ts';

const directory = mkdtempSync(join(tmpdir(), 'kinday-wechat-'));
process.env.KINDAY_DB_PATH = join(directory, 'test.sqlite');
after(() => rmSync(directory, { recursive: true, force: true }));
const legacyToken = randomBytes(32).toString('base64url');
const legacyId = createHash('sha256').update(legacyToken).digest('hex');
const legacy = new DatabaseSync(process.env.KINDAY_DB_PATH);
legacy.exec('CREATE TABLE guests (id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)');
legacy.prepare('INSERT INTO guests VALUES (?, ?)').run(legacyId, Date.now() + 86400000);
legacy.close();

test('兼容旧游客会话，首次微信登录保留日记设置并撤销旧会话', () => {
  assert.equal(identify(legacyToken), legacyId);
  saveNote(legacyId, '2026-12-03', { mood: '平常', body: '游客已有记录' });
  saveZodiac(legacyId, '白羊座');
  const token = loginWithWeChat('wx-app', 'openid-first', legacyToken);
  assert.equal(identify(token), legacyId);
  assert.equal(isWeChatUser(legacyId), true);
  assert.equal(identify(legacyToken), null);
  assert.equal(readDay(legacyId, '2026-12-03').note.body, '游客已有记录');
  assert.equal(readZodiac(legacyId), '白羊座');
  // Reopening the schema must not reimport the legacy token after promotion.
  delete globalThis.kindaySchemaVersion;
  assert.equal(identify(legacyToken), null);
});

test('同一微信跨设备共享身份，轮换当前会话保留其他设备', () => {
  const first = loginWithWeChat('wx-app', 'openid-devices');
  const id = identify(first);
  const second = loginWithWeChat('wx-app', 'openid-devices');
  assert.equal(identify(second), id);
  assert.notEqual(first, second);
  const replacement = loginWithWeChat('wx-app', 'openid-devices', first);
  assert.equal(identify(first), null);
  assert.equal(identify(second), id);
  assert.equal(identify(replacement), id);
});

test('既有账号不自动导入其他游客数据，不同应用和微信账号互相隔离', () => {
  const member = loginWithWeChat('wx-app', 'openid-member');
  const owner = identify(member);
  const guest = createGuest();
  const guestId = identify(guest);
  saveNote(guestId, '2026-12-04', { mood: '顺利', body: '另一位游客的日记' });
  const loggedIn = loginWithWeChat('wx-app', 'openid-member', guest);
  assert.equal(identify(loggedIn), owner);
  assert.equal(readDay(owner, '2026-12-04').note, null);
  assert.equal(readDay(guestId, '2026-12-04').note.body, '另一位游客的日记');
  assert.equal(identify(guest), null);
  const other = loginWithWeChat('wx-app', 'openid-other', member);
  assert.notEqual(identify(other), owner);
  assert.notEqual(identify(loginWithWeChat('other-app', 'openid-member')), owner);
});

test('微信会话到期后内容保留，重新授权仍访问原账号', (context) => {
  const token = loginWithWeChat('wx-app', 'openid-durable');
  const id = identify(token);
  saveNote(id, '2026-12-05', { mood: '平常', body: '长期保存的记录' });
  const post = publishNote(id, '2026-12-05', '长期保存的记录', 'square');
  const now = Date.now();
  context.mock.method(Date, 'now', () => now + 91 * 86400000);
  assert.equal(identify(token), null);
  assert.equal(publicPublication(post.token, null).body, '长期保存的记录');
  assert.equal(identify(loginWithWeChat('wx-app', 'openid-durable')), id);
});
