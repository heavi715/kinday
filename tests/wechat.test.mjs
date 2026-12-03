import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authorizationUrl, exchangeWeChatCode, safeReturnTo, wechatConfig } from '../lib/wechat.ts';

const config = { appId: 'wx1234567890abcdef', appSecret: 'server-only-secret', origin: 'https://kinday.example' };

test('微信配置要求完整凭证和纯 HTTPS origin', () => {
  const keys = ['KINDAY_WECHAT_APP_ID', 'KINDAY_WECHAT_APP_SECRET', 'KINDAY_PUBLIC_ORIGIN'];
  const previous = keys.map((key) => process.env[key]);
  try {
    Object.assign(process.env, {
      KINDAY_WECHAT_APP_ID: config.appId,
      KINDAY_WECHAT_APP_SECRET: config.appSecret,
      KINDAY_PUBLIC_ORIGIN: config.origin,
    });
    assert.deepEqual(wechatConfig(), config);
    for (const origin of ['http://kinday.example', 'https://kinday.example/', 'https://kinday.example/path',
      'https://kinday.example?x=1', 'https://kinday.example#x', 'https://user:pass@kinday.example', 'invalid']) {
      process.env.KINDAY_PUBLIC_ORIGIN = origin;
      assert.equal(wechatConfig(), null, origin);
    }
    process.env.KINDAY_PUBLIC_ORIGIN = config.origin;
    for (const key of keys) {
      const current = process.env[key];
      delete process.env[key];
      assert.equal(wechatConfig(), null, key);
      process.env[key] = current;
    }
    process.env.KINDAY_WECHAT_APP_ID = 'invalid';
    assert.equal(wechatConfig(), null);
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
});

test('授权地址只申请 openid 并回到固定服务端回调', () => {
  const url = new URL(authorizationUrl(config, 'random-state'));
  assert.equal(url.origin, 'https://open.weixin.qq.com');
  assert.equal(url.pathname, '/connect/oauth2/authorize');
  assert.equal(url.searchParams.get('appid'), config.appId);
  assert.equal(url.searchParams.get('scope'), 'snsapi_base');
  assert.equal(url.searchParams.get('redirect_uri'), config.origin + '/api/v1/auth/wechat/callback');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('state'), 'random-state');
  assert.equal(url.hash, '#wechat_redirect');
  assert.equal(url.href.includes(config.appSecret), false);
});

test('服务端换取 openid，不向调用者返回微信 token', async (context) => {
  context.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://api.weixin.qq.com');
    assert.equal(url.pathname, '/sns/oauth2/access_token');
    assert.equal(url.searchParams.get('secret'), config.appSecret);
    assert.equal(url.searchParams.get('code'), 'one-time-code');
    assert.equal(url.searchParams.get('grant_type'), 'authorization_code');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.ok(init.signal instanceof AbortSignal);
    return Response.json({ openid: 'wechat-user', access_token: 'private-token' });
  });
  assert.equal(await exchangeWeChatCode(config, 'one-time-code'), 'wechat-user');
});

test('微信业务错误、HTTP 错误、坏数据和网络失败只返回通用错误', async (context) => {
  const responses = [
    () => Response.json({ errcode: 40029, errmsg: 'invalid code ' + config.appSecret }),
    () => new Response('upstream ' + config.appSecret, { status: 500 }),
    () => Response.json({ openid: 'wechat-user' }),
    () => Response.json({ openid: '', access_token: 'token' }),
    () => Response.json({ openid: {}, access_token: 'token' }),
    () => Response.json(null),
    () => new Response('not json'),
    () => { throw new Error('network ' + config.appSecret); },
  ];
  const mock = context.mock.method(globalThis, 'fetch');
  for (const response of responses) {
    mock.mock.mockImplementation(async () => response());
    await assert.rejects(exchangeWeChatCode(config, 'code'), { message: '微信授权失败，请重新登录' });
  }
  await assert.rejects(exchangeWeChatCode(config, ''), { message: '微信授权失败，请重新登录' });
});

test('登录后只返回站内首页、广场或有效分享路径，剔除错误参数', () => {
  const share = '/share/' + 'a'.repeat(32);
  assert.equal(safeReturnTo('/'), '/');
  assert.equal(safeReturnTo('/?tab=square&auth_error=denied'), '/?tab=square');
  assert.equal(safeReturnTo('/?auth_error=denied'), '/');
  assert.equal(safeReturnTo(share + '?auth_error=denied#section'), share);
  for (const value of [null, undefined, '', 'https://evil.example', '//evil.example', '/\\evil.example',
    '/admin/reports', '/api/v1/auth/wechat', '/share/short', '/\n/evil.example']) {
    assert.equal(safeReturnTo(value), '/', String(value));
  }
});
