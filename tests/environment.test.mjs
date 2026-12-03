import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isWeChatBrowser } from '../lib/environment.ts';

test('识别 iOS、Android 和桌面微信内置浏览器', () => {
  for (const agent of [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) MicroMessenger/8.0.55',
    'Mozilla/5.0 (Linux; Android 15) MicroMessenger/8.0.55 NetType/WIFI',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) MicroMessenger/3.9.12',
    'Mozilla/5.0 micromessenger/8.0.55',
  ]) assert.equal(isWeChatBrowser(agent), true);
});

test('普通浏览器和未知环境不展示微信内的个人功能', () => {
  for (const agent of [
    '',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1',
    'Mozilla/5.0 (Linux; Android 15) Chrome/130.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 wxwork/4.1.0',
    'NotMicroMessenger/8.0',
  ]) assert.equal(isWeChatBrowser(agent), false);
});
