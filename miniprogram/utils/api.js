const { apiBase } = require('../config');
const storageKey = 'kinday:session:' + apiBase;
let session;
let pendingLogin;

function configurationError() {
  return !/^https:\/\/[^/?#@]+\/api\/v1$/.test(apiBase) || /\.example\.(com|org)(?:\/|$)/.test(apiBase);
}

function readSession() {
  if (!session) {
    try { session = wx.getStorageSync(storageKey); } catch (_) { session = null; }
  }
  if (!session || !/^[A-Za-z0-9_-]{43}$/.test(session.token) || session.expiresAt <= Date.now() + 30_000) return null;
  return session;
}

function clearSession(token) {
  // A late 401 from an older request must not clear a freshly renewed session.
  if (token && readSession() && session.token !== token) return;
  session = null;
  try { wx.removeStorageSync(storageKey); } catch (_) { /* Memory session still works. */ }
}

function send(path, options, token) {
  if (configurationError()) return Promise.reject(new Error('请先配置小程序后端 HTTPS 地址。'));
  if (!/^\/[A-Za-z0-9/?=&_%.-]+$/.test(path) || path.includes('..') || path.startsWith('//')) {
    return Promise.reject(new Error('请求地址无效。'));
  }
  return new Promise((resolve, reject) => {
    wx.request({
      url: apiBase + path,
      method: options.method || 'GET',
      data: options.data,
      timeout: 12_000,
      header: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      success(response) {
        if (response.statusCode >= 200 && response.statusCode < 300) return resolve(response.data);
        const error = new Error(response.data && typeof response.data.error === 'string' ? response.data.error : '操作失败，请重试。');
        error.status = response.statusCode;
        reject(error);
      },
      fail() { reject(new Error('网络连接失败，请稍后重试。')); },
    });
  });
}

function login() {
  const existing = readSession();
  if (existing) return Promise.resolve(existing.token);
  if (pendingLogin) return pendingLogin;
  if (configurationError()) return Promise.reject(new Error('请先配置小程序后端 HTTPS 地址。'));
  pendingLogin = new Promise((resolve, reject) => {
    wx.login({
      timeout: 10_000,
      success(result) {
        if (!result.code) return reject(new Error('微信登录未完成，请重试。'));
        resolve(result.code);
      },
      fail() { reject(new Error('微信登录未完成，请重试。')); },
    });
  }).then((code) => send('/auth/miniprogram', { method: 'POST', data: { code } }))
    .then((value) => {
      if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value.accessToken) || !Number.isFinite(value.expiresIn) || value.expiresIn <= 30) {
        throw new Error('登录服务返回异常，请重试。');
      }
      session = { token: value.accessToken, expiresAt: Date.now() + value.expiresIn * 1000 };
      try { wx.setStorageSync(storageKey, session); } catch (_) { /* Keep the in-memory session. */ }
      return session.token;
    }).finally(() => { pendingLogin = null; });
  return pendingLogin;
}

async function api(path, options = {}, { auth = true } = {}) {
  const token = auth ? await login() : (readSession() || {}).token;
  try { return await send(path, options, token); }
  catch (error) {
    if (error.status !== 401) throw error;
    if (!auth) {
      if (!token) throw error;
      clearSession(token);
      return send(path, options);
    }
    clearSession(token);
    // The server rejected authentication before processing the action. Retry once.
    return send(path, options, await login());
  }
}

module.exports = { api, login };
