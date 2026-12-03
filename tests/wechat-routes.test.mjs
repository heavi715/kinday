import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';

// Exercise the actual Next route using Node's TypeScript support.
registerHooks({ resolve(specifier, context, nextResolve) {
  try { return nextResolve(specifier, context); }
  catch (error) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/.test(specifier)) return nextResolve(specifier + '.ts', context);
    if (specifier === 'next/server') return nextResolve('next/server.js', context);
    throw error;
  }
} });
const directory = mkdtempSync(join(tmpdir(), 'kinday-wechat-routes-'));
process.env.KINDAY_DB_PATH = join(directory, 'test.sqlite');
process.env.KINDAY_WECHAT_APP_ID = 'wx1234567890abcdef';
process.env.KINDAY_WECHAT_APP_SECRET = 'test-secret';
process.env.KINDAY_PUBLIC_ORIGIN = 'https://kinday.example';
after(() => rmSync(directory, { recursive: true, force: true }));
const { NextRequest } = await import('next/server');
const { GET, POST, PUT } = await import('../app/api/v1/[...path]/route.ts');
const { createGuest, identify, saveNote } = await import('../lib/store.ts');
const { businessDate } = await import('../lib/date.ts');
const { createWeChatState, consumeWeChatState } = await import('../lib/wechat-state.ts');
function request(path, { method = 'GET', cookie = '', wechat = true, body, origin = 'https://kinday.example' } = {}) {
  return new NextRequest('https://kinday.example/api/v1' + path, {
    method, headers: { host: 'kinday.example', origin, cookie,
      'user-agent': wechat ? 'MicroMessenger/8.0' : 'Mozilla/5.0', 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test('state 绑定浏览器、一次消费且过期失效', (context) => {
  const state = createWeChatState('/?tab=square');
  assert.equal(consumeWeChatState(state, 'wrong'), null);
  assert.equal(consumeWeChatState(state, state), '/?tab=square');
  assert.equal(consumeWeChatState(state, state), null);
  const expired = createWeChatState('/');
  const now = Date.now();
  context.mock.method(Date, 'now', () => now + 601_000);
  assert.equal(consumeWeChatState(expired, expired), null);
});

test('微信授权回调建立账号、轮换游客会话，重放不能登录', async (context) => {
  const guest = createGuest();
  const owner = identify(guest);
  saveNote(owner, businessDate(), { mood: '顺利', body: '首次登录前的日记' });
  const start = await GET(request('/auth/wechat?returnTo=' + encodeURIComponent('/?tab=square')));
  assert.equal(start.status, 307);
  const authorization = new URL(start.headers.get('location'));
  assert.equal(authorization.origin, 'https://open.weixin.qq.com');
  const state = authorization.searchParams.get('state');
  assert.equal(start.cookies.get('kinday_wechat_state').value, state);
  context.mock.method(globalThis, 'fetch', async () => Response.json({ openid: 'test-openid', access_token: 'private-token' }));
  const callbackCookie = `kinday_wechat_state=${state}; kinday_guest=${guest}`;
  const result = await GET(request(`/auth/wechat/callback?code=valid&state=${state}`, { cookie: callbackCookie }));
  assert.equal(result.headers.get('location'), 'https://kinday.example/?tab=square');
  const token = result.cookies.get('kinday_guest').value;
  assert.equal(identify(token), owner);
  assert.equal(identify(guest), null);
  const cookie = 'kinday_guest=' + token;
  const session = await GET(request('/auth/session', { cookie }));
  assert.equal((await session.json()).authenticated, true);
  const profile = await GET(request('/me/profile', { cookie }));
  assert.equal(profile.status, 200);
  const replay = await GET(request(`/auth/wechat/callback?code=valid&state=${state}`, { cookie: callbackCookie }));
  assert.equal(replay.cookies.get('kinday_guest'), undefined);
  assert.match(replay.headers.get('location'), /auth_error=wechat/);
});

test('拒绝游客个人接口，保留非微信抽签和公开浏览', async () => {
  const cookie = 'kinday_guest=' + createGuest();
  const expired = await GET(request('/me/profile'));
  assert.equal(expired.status, 401);
  assert.equal((await expired.json()).code, 'WECHAT_LOGIN_REQUIRED');
  assert.equal((await GET(request('/me/profile', { cookie }))).status, 401);
  assert.equal((await GET(request('/calendar', { cookie }))).status, 401);
  assert.equal((await PUT(request('/journal/today', { method: 'PUT', cookie, body: { mood: '顺利', body: '不应保存' } }))).status, 401);
  assert.equal((await POST(request('/auth/guest', { method: 'POST', wechat: true }))).status, 401);
  assert.equal((await POST(request('/auth/guest', { method: 'POST', wechat: false }))).status, 200);
  assert.equal((await GET(request('/square', { wechat: false }))).status, 200);
  const day = await GET(request('/draws/today', { cookie, wechat: false }));
  assert.equal(day.status, 200);
  assert.equal((await day.json()).note, null);
  assert.equal((await GET(request('/auth/wechat', { wechat: false }))).status, 403);
  assert.equal((await POST(request('/auth/guest', { method: 'POST', origin: 'https://evil.example' }))).status, 403);
  assert.equal((await GET(request('/admin/reports'))).status, 403);
});

test('拒绝授权或微信接口错误时返回可重试页面，不签发会话', async (context) => {
  const state = createWeChatState('/share/' + 'a'.repeat(32));
  context.mock.method(globalThis, 'fetch', async () => Response.json({ errcode: 40029, errmsg: 'secret-detail' }));
  const result = await GET(request(`/auth/wechat/callback?code=bad&state=${state}`, { cookie: 'kinday_wechat_state=' + state }));
  assert.equal(result.cookies.get('kinday_guest'), undefined);
  assert.equal(result.headers.get('location'), 'https://kinday.example/share/' + 'a'.repeat(32) + '?auth_error=wechat');
  assert.equal(result.cookies.get('kinday_wechat_state').value, '');
});
