import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';

const source = readFileSync(new URL('../miniprogram/utils/api.js', import.meta.url), 'utf8');
const token = 'a'.repeat(43);
const renewed = 'b'.repeat(43);
function client({ response, saved, apiBase = 'https://kinday.test/api/v1', failLogin = false } = {}) {
  const calls = [];
  let loginCalls = 0;
  const storage = new Map(saved ? [['kinday:session:' + apiBase, saved]] : []);
  const module = { exports: {} };
  const wx = {
    getStorageSync: (key) => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: (key) => storage.delete(key),
    login(options) {
      loginCalls++;
      queueMicrotask(() => failLogin ? options.fail() : options.success({ code: 'fresh-' + loginCalls }));
    },
    request(options) {
      calls.push(options);
      queueMicrotask(() => {
        if (response) return response(options);
        options.success({ statusCode: 200, data: options.url.endsWith('/auth/miniprogram') ? { accessToken: token, expiresIn: 604800 } : { ok: true } });
      });
    },
  };
  runInNewContext(source, { module, require: () => ({ apiBase }), wx });
  return { ...module.exports, calls, storage, loginCalls: () => loginCalls };
}

test('并发个人请求仅执行一次 wx.login，code只发给本站登录服务', async () => {
  const app = client();
  await Promise.all([app.api('/me/profile'), app.api('/draws/today')]);
  assert.equal(app.loginCalls(), 1);
  const login = app.calls.filter((call) => call.url.endsWith('/auth/miniprogram'));
  assert.equal(login.length, 1);
  assert.equal(login[0].data.code, 'fresh-1');
  assert.equal(login[0].header.Authorization, undefined);
  assert.ok(app.calls.filter((call) => !call.url.endsWith('/auth/miniprogram')).every((call) => call.header.Authorization === 'Bearer ' + token));
});

test('公开浏览不强制登录，已有会话时附带身份识别', async () => {
  const guest = client();
  await guest.api('/square', {}, { auth: false });
  assert.equal(guest.loginCalls(), 0);
  assert.equal(guest.calls[0].header.Authorization, undefined);
  const signedIn = client({ saved: { token, expiresAt: Date.now() + 60_000 } });
  await signedIn.api('/square', {}, { auth: false });
  assert.equal(signedIn.loginCalls(), 0);
  assert.equal(signedIn.calls[0].header.Authorization, 'Bearer ' + token);
});

test('过期会话重新登录，401只重试一次，不重放业务失败', async () => {
  const app = client({ saved: { token, expiresAt: Date.now() + 60_000 }, response(options) {
    if (options.url.endsWith('/auth/miniprogram')) return options.success({ statusCode: 200, data: { accessToken: renewed, expiresIn: 604800 } });
    options.success({ statusCode: options.header.Authorization === 'Bearer ' + token ? 401 : 200, data: { ok: true } });
  } });
  await app.api('/journal/today?date=2026-12-03', { method: 'PUT', data: { mood: '顺利', body: '今天很棒' } });
  assert.equal(app.calls.length, 3);
  assert.equal(app.loginCalls(), 1);
  assert.equal(app.calls[2].header.Authorization, 'Bearer ' + renewed);
  assert.equal(app.calls[2].data.body, '今天很棒');
  const denied = client({ saved: { token, expiresAt: Date.now() + 60_000 }, response(options) {
    options.success({ statusCode: 403, data: { error: '不允许' } });
  } });
  await assert.rejects(denied.api('/publications', { method: 'POST', data: {} }), { status: 403 });
  assert.equal(denied.calls.length, 1);
});

test('公开页面的已撤销会话退回匿名浏览，不强制授权', async () => {
  const app = client({ saved: { token, expiresAt: Date.now() + 60_000 }, response(options) {
    options.success({ statusCode: options.header.Authorization ? 401 : 200, data: { posts: [] } });
  } });
  const result = await app.api('/square', {}, { auth: false });
  assert.equal(result.posts.length, 0);
  assert.equal(app.loginCalls(), 0);
  assert.equal(app.calls.length, 2);
  assert.equal(app.calls[1].header.Authorization, undefined);
});

test('401重试上限与网络错误不会导致循环登录', async () => {
  const app = client({ response(options) {
    options.success(options.url.endsWith('/auth/miniprogram')
      ? { statusCode: 200, data: { accessToken: token, expiresIn: 604800 } }
      : { statusCode: 401, data: { error: '登录已失效' } });
  } });
  await assert.rejects(app.api('/me/profile'), { status: 401 });
  assert.equal(app.loginCalls(), 2);
  assert.equal(app.calls.length, 4);
  const network = client({ response(options) { options.fail({ errMsg: 'private network details' }); } });
  await assert.rejects(network.api('/square', {}, { auth: false }), /网络连接失败/);
  assert.equal(network.loginCalls(), 0);
});

test('拒绝未配置地址、无效登录数据及外部请求路径', async () => {
  const unconfigured = client({ apiBase: 'https://kinday.example.com/api/v1' });
  await assert.rejects(unconfigured.api('/me/profile'), /请先配置/);
  assert.equal(unconfigured.loginCalls(), 0);
  const invalid = client({ response(options) { options.success({ statusCode: 200, data: { accessToken: 'session_key', expiresIn: 999 } }); } });
  await assert.rejects(invalid.login(), /登录服务返回异常/);
  const app = client();
  for (const path of ['https://evil.test', '//evil.test', '/../../secret']) {
    await assert.rejects(app.api(path, {}, { auth: false }), /请求地址无效/);
  }
  assert.equal(app.calls.length, 0);
  const failed = client({ failLogin: true });
  await assert.rejects(failed.login(), /微信登录未完成/);
  await assert.rejects(failed.login(), /微信登录未完成/);
  assert.equal(failed.loginCalls(), 2);
});
