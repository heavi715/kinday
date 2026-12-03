import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';

const token = 'a'.repeat(32);
const post = { token, date: '2026-12-03', body: '只主动公开的正文', visibility: 'link_only', blessingCount: 0, isOwner: false };
function page(name, api) {
  let definition;
  const calls = [];
  const wx = Object.fromEntries(['hideShareMenu', 'showShareMenu', 'navigateTo', 'switchTab', 'setClipboardData'].map((name) => [name, (options) => calls.push({ name, options })]));
  wx.showModal = (options) => { calls.push({ name: 'showModal', options }); };
  wx.showActionSheet = (options) => { calls.push({ name: 'showActionSheet', options }); };
  runInNewContext(readFileSync(new URL(`../miniprogram/pages/${name}/index.js`, import.meta.url), 'utf8'), {
    require: (path) => path.includes('config') ? { apiBase: 'https://kinday.test/api/v1' } : { api },
    Page: (value) => { definition = value; }, wx,
    setInterval: () => 1, clearInterval: () => {},
  });
  definition.data = structuredClone(definition.data);
  definition.setData = (value) => Object.assign(definition.data, value);
  definition._visible = true;
  return { app: definition, calls };
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));

test('全部已注册小程序页面有完整资源且事件绑定存在', () => {
  const config = JSON.parse(readFileSync(new URL('../miniprogram/app.json', import.meta.url)));
  for (const name of config.pages) {
    for (const ext of ['js', 'json', 'wxml', 'wxss']) assert.ok(existsSync(new URL(`../miniprogram/${name}.${ext}`, import.meta.url)), `${name}.${ext}`);
    const js = readFileSync(new URL(`../miniprogram/${name}.js`, import.meta.url), 'utf8');
    const wxml = readFileSync(new URL(`../miniprogram/${name}.wxml`, import.meta.url), 'utf8');
    for (const match of wxml.matchAll(/(?:bind|catch)[a-z]+="([A-Za-z]+)"/g)) assert.match(js, new RegExp(`\\b${match[1]}\\s*\\(`), `${name}: ${match[1]}`);
    JSON.parse(readFileSync(new URL(`../miniprogram/${name}.json`, import.meta.url)));
  }
});

test('分享详情匿名读取，卡片只含公开token，失效时清除正文和分享入口', async () => {
  const requests = [];
  let missing = false;
  const { app, calls } = page('share', async (...args) => {
    requests.push(args);
    if (missing) throw Object.assign(new Error('不存在'), { status: 404 });
    return post;
  });
  app.onLoad({ token });
  await app.load();
  assert.equal(requests[0][2].auth, false);
  assert.equal(app.data.post.body, post.body);
  assert.equal(app.onShareAppMessage().path, '/pages/share/index?token=' + token);
  assert.ok(!JSON.stringify(app.onShareAppMessage()).includes(post.body));
  missing = true;
  await app.load();
  assert.equal(app.data.post, null);
  assert.equal(app.onShareAppMessage().path, '/pages/today/index');
  assert.equal(calls.at(-1).name, 'hideShareMenu');
});

test('分享详情拒绝坏token，迟到响应不在离开后写入', async () => {
  const pending = deferred();
  let count = 0;
  const { app } = page('share', () => { count++; return pending.promise; });
  app.onLoad({ token: '../private' });
  await app.load();
  assert.equal(count, 0);
  app.onLoad({ token });
  const loading = app.load();
  app.onHide();
  pending.resolve(post);
  await loading;
  assert.equal(app.data.post, null);
});

test('祝福防重复提交，作品消失时清屏；举报只提交枚举原因', async () => {
  const pending = deferred();
  const requests = [];
  const { app, calls } = page('share', (path, options) => {
    requests.push({ path, options });
    return path.endsWith('/blessing') ? pending.promise : Promise.resolve({ ok: true });
  });
  app.onLoad({ token }); app.data.post = post;
  const first = app.bless({ currentTarget: { dataset: { type: '愿你顺利' } } });
  await app.bless({ currentTarget: { dataset: { type: '今天辛苦了' } } });
  assert.equal(requests.length, 1);
  pending.resolve({ ...post, blessingCount: 1 });
  await first;
  app.report();
  calls.at(-1).options.success({ tapIndex: 2 });
  await flush();
  assert.equal(requests[1].options.data.reason, '泄露隐私');
  assert.equal(app.data.reported, true);
  app.report();
  assert.equal(requests.length, 2);
  const missing = page('share', async () => { throw Object.assign(new Error('撤回'), { status: 404 }); }).app;
  missing.onLoad({ token }); missing.data.post = post;
  await missing.bless({ currentTarget: { dataset: { type: '愿你顺利' } } });
  assert.equal(missing.data.post, null);
});

test('分享管理必须预览后发布，冲突废弃预览，撤回须确认', async () => {
  const requests = [];
  let active = null;
  let conflict = true;
  const { app, calls } = page('publication', async (path, options = {}) => {
    requests.push({ path, options });
    if (path.startsWith('/me/publications')) return { post: active };
    if (path.startsWith('/publications/preview')) return { date: post.date, body: post.body };
    if (options.method === 'POST') {
      if (conflict) throw Object.assign(new Error('记录已修改'), { status: 409 });
      active = { ...post, isOwner: true, visibility: options.data.visibility }; return active;
    }
    if (options.method === 'DELETE') { active = null; return { ok: true }; }
  });
  app.onLoad({ date: post.date });
  await app.load();
  await app.publish();
  assert.equal(requests.length, 1);
  await app.preview();
  await app.publish();
  assert.equal(app.data.preview, null);
  assert.equal(app.data.post, null);
  assert.match(app.data.status, /修改/);
  conflict = false;
  await app.preview();
  app.choose({ detail: { value: 'square' } });
  await app.publish();
  assert.equal(app.data.post.visibility, 'square');
  assert.equal(app.onShareAppMessage().path, '/pages/share/index?token=' + token);
  assert.ok(!JSON.stringify(app.onShareAppMessage()).includes(post.body));
  app.copy();
  assert.equal(calls.at(-1).options.data, 'https://kinday.test/share/' + token);
  app.revoke();
  const confirmation = calls.at(-1);
  assert.equal(active.token, token);
  confirmation.options.success({ confirm: false });
  assert.equal(active.token, token);
  confirmation.options.success({ confirm: true });
  await flush();
  assert.equal(app.data.post, null);
  assert.equal(active, null);
  assert.equal(calls.at(-1).name, 'hideShareMenu');
});

test('分享管理拒绝无效日期且不读取私密接口', async () => {
  let count = 0;
  const { app } = page('publication', async () => { count++; });
  for (const date of ['2026-02-30', '../../private', '']) {
    app.onLoad({ date });
    await app.load();
    assert.equal(count, 0);
    assert.match(app.data.status, /日期无效/);
  }
});

test('后台期间迟到的加载结果被丢弃，返回前台后重新校验', async () => {
  for (const name of ['share', 'publication']) {
    const pending = deferred();
    let count = 0;
    const { app } = page(name, () => {
      count++;
      return count === 1 ? pending.promise : Promise.resolve(name === 'share' ? post : { post });
    });
    app.onLoad(name === 'share' ? { token } : { date: post.date });
    const initial = app.load();
    app.onHide();
    app.onShow();
    pending.resolve(name === 'share' ? { ...post, body: '旧响应' } : { post: { ...post, body: '旧响应' } });
    await initial;
    await flush();
    assert.equal(count, 2);
    assert.equal(app.data.post.body, post.body);
    app.onUnload();
  }
});
