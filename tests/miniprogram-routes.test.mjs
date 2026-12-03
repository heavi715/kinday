import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
registerHooks({ resolve(specifier, context, nextResolve) {
  try { return nextResolve(specifier, context); }
  catch (error) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/.test(specifier)) return nextResolve(specifier + '.ts', context);
    if (specifier === 'next/server') return nextResolve('next/server.js', context);
    throw error;
  }
} });
const directory = mkdtempSync(join(tmpdir(), 'kinday-mini-routes-'));
process.env.KINDAY_DB_PATH = join(directory, 'test.sqlite');
process.env.KINDAY_MINIPROGRAM_APP_ID = 'wx1234567890abcdef';
process.env.KINDAY_MINIPROGRAM_APP_SECRET = 'mini-private-secret';
process.env.KINDAY_PUBLIC_ORIGIN = 'https://kinday.example';
delete process.env.KINDAY_WECHAT_APP_ID;
delete process.env.KINDAY_WECHAT_APP_SECRET;
after(() => rmSync(directory, { recursive: true, force: true }));
const { NextRequest } = await import('next/server');
const { GET, POST, PUT, DELETE } = await import('../app/api/v1/[...path]/route.ts');
const { createGuest, identify, identifyMiniProgram, loginWithWeChat, loginWithMiniProgram } = await import('../lib/store.ts');
const { businessDate } = await import('../lib/date.ts');
function request(path, { method = 'GET', token, cookie, body, origin, host = 'kinday.example' } = {}) {
  return new NextRequest('https://' + host + '/api/v1' + path, {
    method, headers: { host, 'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}), ...(cookie ? { cookie: 'kinday_guest=' + cookie } : {}),
      ...(origin ? { origin } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test('仅配置个人小程序即可在配置域名登录，响应仅包含应用会话', async (context) => {
  context.mock.method(globalThis, 'fetch', async () => Response.json({ openid: 'mini-user-1', session_key: 'never-return-this' }));
  const result = await POST(request('/auth/miniprogram', { method: 'POST', body: { code: 'valid-code' } }));
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('set-cookie'), null);
  const value = await result.json();
  assert.deepEqual(Object.keys(value).sort(), ['accessToken', 'expiresIn']);
  assert.match(value.accessToken, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(value.expiresIn, 90 * 86400);
  assert.ok(identifyMiniProgram(value.accessToken, process.env.KINDAY_MINIPROGRAM_APP_ID));
  assert.equal(identify(value.accessToken), null);
  assert.equal(identifyMiniProgram(value.accessToken, 'wx0000000000000000'), null);
  assert.equal((await GET(request('/square', { host: 'evil.example' }))).status, 503);
});

test('小程序Bearer可保存日记、查看历史，Cookie和H5会话不能跨通道冒用', async () => {
  const mini = loginWithMiniProgram(process.env.KINDAY_MINIPROGRAM_APP_ID, 'mini-user-2');
  const date = businessDate();
  const saved = await PUT(request('/journal/today?date=' + date, { method: 'PUT', token: mini, body: { mood: '顺利', body: '小程序私密记录' } }));
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).note.body, '小程序私密记录');
  const calendar = await GET(request('/calendar?month=' + date.slice(0, 7), { token: mini }));
  assert.equal((await calendar.json()).days.length, 1);
  assert.equal((await GET(request('/me/profile', { cookie: mini }))).status, 401);
  for (const token of [createGuest(), loginWithWeChat('wx0000000000000000', 'h5-user'), 'x'.repeat(43)]) {
    const result = await PUT(request('/me/profile', { method: 'PUT', token, body: { zodiac: null } }));
    assert.equal(result.status, 401);
    assert.equal((await result.json()).code, 'MINIPROGRAM_LOGIN_REQUIRED');
  }
  assert.equal((await GET(request('/me/profile', { token: mini, cookie: createGuest() }))).status, 200);
  assert.equal((await POST(request('/journal/today', { method: 'POST', origin: 'https://evil.example', body: {} }))).status, 403);
  assert.equal((await GET(request('/admin/reports', { token: mini }))).status, 403);
  assert.equal((await POST(request('/admin/reports/' + 'a'.repeat(32) + '/decision', { method: 'POST', token: mini, host: '127.0.0.1:3000', body: { decision: 'hide' } }))).status, 403);
});

test('拒绝跨站登录、坏code和微信错误，不返回上游信息', async (context) => {
  assert.equal((await POST(request('/auth/miniprogram', { method: 'POST', origin: 'https://evil.example', body: { code: 'valid-code' } }))).status, 403);
  for (const code of ['', 4, 'bad code', 'x'.repeat(513)]) {
    assert.equal((await POST(request('/auth/miniprogram', { method: 'POST', body: { code } }))).status, 400);
  }
  context.mock.method(globalThis, 'fetch', async () => Response.json({ errcode: 40029, errmsg: 'private-secret' }));
  const result = await POST(request('/auth/miniprogram', { method: 'POST', body: { code: 'invalid-code' } }));
  assert.equal(result.status, 502);
  assert.deepEqual(await result.json(), { error: '微信小程序登录失败，请重试' });
});

test('会话到期后返回401，公开内容仍可匿名浏览', async (context) => {
  const token = loginWithMiniProgram(process.env.KINDAY_MINIPROGRAM_APP_ID, 'mini-user-expired');
  const now = Date.now();
  context.mock.method(Date, 'now', () => now + 91 * 86400_000);
  assert.equal((await GET(request('/me/profile', { token }))).status, 401);
  assert.equal((await GET(request('/square'))).status, 200);
});

test('小程序预览发布、访客祝福举报、撤回后原路径失效', async () => {
  const author = loginWithMiniProgram(process.env.KINDAY_MINIPROGRAM_APP_ID, 'share-author');
  const visitor = loginWithMiniProgram(process.env.KINDAY_MINIPROGRAM_APP_ID, 'share-visitor');
  const date = businessDate();
  await PUT(request('/journal/today?date=' + date, { method: 'PUT', token: author, body: { mood: '平常', body: '仅主动公开的内容' } }));
  const preview = await GET(request('/publications/preview?date=' + date, { token: author }));
  assert.equal(preview.status, 200);
  const snapshot = await preview.json();
  const published = await POST(request('/publications', { method: 'POST', token: author, body: { ...snapshot, visibility: 'square' } }));
  assert.equal(published.status, 200);
  const { token } = await published.json();
  assert.equal((await GET(request('/publications/' + token))).status, 200);
  for (const type of ['愿你顺利', '今天辛苦了']) {
    const blessed = await PUT(request('/publications/' + token + '/blessing', { method: 'PUT', token: visitor, body: { type } }));
    assert.equal((await blessed.json()).blessingCount, 1);
  }
  assert.equal((await POST(request('/publications/' + token + '/reports', { method: 'POST', token: visitor, body: { reason: '泄露隐私' } }))).status, 200);
  assert.equal((await DELETE(request('/publications/' + token, { method: 'DELETE', token: visitor }))).status, 404);
  assert.equal((await DELETE(request('/publications/' + token, { method: 'DELETE', token: author }))).status, 200);
  assert.equal((await GET(request('/publications/' + token))).status, 404);
  assert.equal((await PUT(request('/publications/' + token + '/blessing', { method: 'PUT', token: visitor, body: { type: '愿你顺利' } }))).status, 404);
  assert.ok(!(await (await GET(request('/square'))).json()).posts.some((entry) => entry.token === token));
});
