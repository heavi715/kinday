import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import {
  createGuest, identify, saveNote, previewPublication, publishNote,
  ownPublication, publicPublication, listSquare, revokePublication, setBlessing,
} from '../lib/store.ts';

const directory = mkdtempSync(join(tmpdir(), 'kinday-publication-'));
process.env.KINDAY_DB_PATH = join(directory, 'test.sqlite');
after(() => rmSync(directory, {recursive: true, force: true}));

test('验证预览、公开范围、快照隔离、祝福去重和撤回', () => {
  const author = identify(createGuest());
  const visitor = identify(createGuest());
  const date = '2026-12-03';
  saveNote(author, date, {mood: '有点累', body: '原始日记'});
  const preview = previewPublication(author, date);
  assert.deepEqual(preview, {date, body: '原始日记'});
  assert.equal(previewPublication(visitor, date), null);
  assert.equal(publishNote(author, date, '旧版本', 'link_only'), 'changed');
  assert.deepEqual(listSquare(null), []);

  const link = publishNote(author, date, preview.body, 'link_only');
  assert.match(link.token, /^[A-Za-z0-9_-]{32}$/);
  assert.deepEqual(ownPublication(author, date), link);
  assert.equal(ownPublication(visitor, date), null);
  assert.equal(publishNote(author, date, preview.body, 'link_only').token, link.token);
  assert.equal(publicPublication(link.token, null).body, preview.body);
  assert.deepEqual(listSquare(visitor), []);
  assert.equal(revokePublication(visitor, link.token), false);
  assert.equal(setBlessing(author, link.token, '愿你顺利'), 'own');

  assert.equal(setBlessing(visitor, link.token, '愿你顺利').blessingCount, 1);
  const changed = setBlessing(visitor, link.token, '给你一点勇气');
  assert.equal(changed.blessingCount, 1);
  assert.equal(changed.ownBlessing, '给你一点勇气');
  assert.equal(ownPublication(author, date).blessingCount, 1);

  saveNote(author, date, {mood: '顺利', body: '后来修改的私密记录'});
  const publicView = publicPublication(link.token, visitor);
  assert.equal(publicView.body, '原始日记');
  assert.equal(publicView.isOwner, false);
  assert.deepEqual(Object.keys(publicView).sort(),
    ['blessingCount', 'body', 'createdAt', 'date', 'isOwner', 'ownBlessing', 'token', 'visibility']);

  assert.equal(revokePublication(author, link.token), true);
  assert.equal(revokePublication(author, link.token), true);
  assert.equal(publicPublication(link.token, null), null);
  assert.equal(setBlessing(visitor, link.token, '今天辛苦了'), null);
  const square = publishNote(author, date, '后来修改的私密记录', 'square');
  assert.notEqual(square.token, link.token);
  assert.equal(listSquare(null)[0].token, square.token);
  assert.equal(revokePublication(author, square.token), true);
  assert.deepEqual(listSquare(null), []);
});

test('公开预览限制为 1000 个 Unicode 字符', () => {
  const id = identify(createGuest());
  const date = '2026-12-04';
  saveNote(id, date, {mood: '平常', body: '🌱'.repeat(1000) + 'xyz'});
  assert.equal(previewPublication(id, date).body, '🌱'.repeat(1000));
});

test('游客身份到期后，广场与分享链接都隐藏该内容', (context) => {
  const date = '2026-12-04';
  const author = identify(createGuest());
  saveNote(author, date, {mood: '平常', body: '会随游客身份到期的分享'});
  const post = publishNote(author, date, '会随游客身份到期的分享', 'square');
  const now = Date.now();
  context.mock.method(Date, 'now', () => now + 91 * 24 * 60 * 60 * 1000);
  assert.equal(publicPublication(post.token, null), null);
  assert.deepEqual(listSquare(null), []);
});

test('举报去重、驳回后保留公开、下架后阻止同一日记重发', async () => {
  const {reportPublication, listReports, decideReports, readDay} = await import('../lib/store.ts');
  const author = identify(createGuest());
  const a = identify(createGuest());
  const b = identify(createGuest());
  const c = identify(createGuest());
  const date = '2026-12-05';
  saveNote(author, date, {mood: '顺利', body: '公开记录'});
  const post = publishNote(author, date, '公开记录', 'square');
  const {token} = post;
  assert.equal(reportPublication(author, token, '垃圾信息'), 'own');
  assert.equal(reportPublication(a, token, '垃圾信息'), 'ok');
  assert.equal(reportPublication(a, token, '泄露隐私'), 'ok');
  assert.equal(reportPublication(b, token, '骚扰或攻击'), 'ok');
  const [report] = listReports();
  assert.equal(report.reportCount, 2);
  assert.equal(report.body, '公开记录');
  assert.deepEqual(new Set(report.reasons.map(entry => entry.reason)), new Set(['垃圾信息', '骚扰或攻击']));
  assert.deepEqual(Object.keys(report).sort(), ['body', 'date', 'lastReportedAt', 'reasons', 'reportCount', 'token']);
  assert.equal(decideReports(token, 'dismiss'), true);
  assert.equal(listReports().length, 0);
  assert.equal(publicPublication(token, null).body, '公开记录');
  assert.equal(decideReports(token, 'hide'), false);

  assert.equal(reportPublication(c, token, '泄露隐私'), 'ok');
  assert.equal(decideReports(token, 'hide'), true);
  assert.equal(listReports().length, 0);
  assert.equal(publicPublication(token, null), null);
  assert.equal(listSquare(null).some(post => post.token === token), false);
  assert.equal(reportPublication(a, token, '垃圾信息'), 'missing');
  assert.equal(setBlessing(b, token, '愿你顺利'), null);
  assert.equal(readDay(author, date).note.body, '公开记录');
  assert.equal(publishNote(author, date, '公开记录', 'link_only'), 'moderated');
});
