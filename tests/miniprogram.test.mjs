import assert from 'node:assert/strict';
import { test } from 'node:test';
import { miniProgramConfig, exchangeMiniProgramCode } from '../lib/miniprogram.ts';

const config = { appId: 'wx1234567890abcdef', appSecret: 'private-secret', origin: 'https://kinday.example' };

test('小程序配置独立于公众号，要求合法AppID及纯HTTPS origin', () => {
  const keys = ['KINDAY_MINIPROGRAM_APP_ID', 'KINDAY_MINIPROGRAM_APP_SECRET', 'KINDAY_PUBLIC_ORIGIN'];
  const previous = keys.map((key) => process.env[key]);
  try {
    Object.assign(process.env, { KINDAY_MINIPROGRAM_APP_ID: config.appId, KINDAY_MINIPROGRAM_APP_SECRET: config.appSecret, KINDAY_PUBLIC_ORIGIN: config.origin });
    assert.deepEqual(miniProgramConfig(), config);
    for (const origin of ['http://kinday.example', 'https://kinday.example/', 'https://kinday.example/path', 'https://user:pass@kinday.example', 'https://kinday.example?x=1']) {
      process.env.KINDAY_PUBLIC_ORIGIN = origin;
      assert.equal(miniProgramConfig(), null);
    }
    process.env.KINDAY_PUBLIC_ORIGIN = config.origin;
    process.env.KINDAY_MINIPROGRAM_APP_ID = 'invalid';
    assert.equal(miniProgramConfig(), null);
  } finally { keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; }); }
});

test('code换取openid，仅在服务端持有session_key，固定微信端点并禁用缓存与重定向', async (context) => {
  context.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url.origin + url.pathname, 'https://api.weixin.qq.com/sns/jscode2session');
    assert.equal(url.searchParams.get('js_code'), 'login-code');
    assert.equal(url.searchParams.get('grant_type'), 'authorization_code');
    assert.equal(url.searchParams.get('secret'), config.appSecret);
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    return Response.json({ openid: 'mini-openid', session_key: 'private-session-key' });
  });
  assert.equal(await exchangeMiniProgramCode(config, 'login-code'), 'mini-openid');
});

test('小程序登录HTTP、业务、格式和网络错误均不泄露上游凭证', async (context) => {
  const fetchMock = context.mock.method(globalThis, 'fetch');
  for (const response of [Response.json({ errcode: 40029, errmsg: 'private-detail' }), Response.json({ openid: 'id' }), Response.json({ openid: 'bad/id', session_key: 'key' }), Response.json({ openid: 'id', session_key: 'key' }, { status: 500 }), Response.json(null)]) {
    fetchMock.mock.mockImplementation(async () => response);
    await assert.rejects(exchangeMiniProgramCode(config, 'code'), { message: '微信小程序登录失败，请重试' });
  }
  fetchMock.mock.mockImplementation(async () => { throw new Error('private-secret'); });
  await assert.rejects(exchangeMiniProgramCode(config, 'code'), { message: '微信小程序登录失败，请重试' });
  await assert.rejects(exchangeMiniProgramCode(config, 'bad code'), { message: '微信小程序登录失败，请重试' });
});
