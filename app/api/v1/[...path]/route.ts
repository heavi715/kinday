import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { businessDate } from '../../../../lib/date';
import {
  createGuest, identify, readDay, drawToday, saveNote, history, moods, sessionAge, readZodiac, saveZodiac, type Note,
  previewPublication, publishNote, ownPublication, publicPublication, listSquare, revokePublication, setBlessing,
  reportPublication, listReports, decideReports, loginWithWeChat, isWeChatUser, loginWithMiniProgram, identifyMiniProgram,
} from '../../../../lib/store';
import { blessings, visibilities, type Blessing, type Visibility } from '../../../../lib/publication-contract';
import { zodiacs, type Zodiac } from '../../../../lib/rules';

import { reportReasons, type ReportReason } from '../../../../lib/report-contract';
import { isWeChatBrowser } from '../../../../lib/environment';
import { wechatConfig, authorizationUrl, exchangeWeChatCode, safeReturnTo } from '../../../../lib/wechat';
import { miniProgramConfig, exchangeMiniProgramCode } from '../../../../lib/miniprogram';
import { createWeChatState, consumeWeChatState, oauthStateAge } from '../../../../lib/wechat-state';

export const runtime = 'nodejs';
const cookie = 'kinday_guest';
const stateCookie = 'kinday_wechat_state';
function json(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function handle(request: NextRequest) {
  const host = request.headers.get('host') ?? '';
  const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/;
  const config = wechatConfig();
  const miniConfig = miniProgramConfig();
  const publicOrigin = config?.origin ?? miniConfig?.origin;
  const local = loopbackHost.test(host);
  if (!local && (!publicOrigin || host !== new URL(publicOrigin).host)) return json({ error: '当前访问域名未配置' }, 503);
  const origin = local ? 'http://' + host : publicOrigin!;
  const { pathname, searchParams } = request.nextUrl;
  const route = pathname.slice('/api/v1'.length);
  const method = request.method;
  const token = request.cookies.get(cookie)?.value;
  const authorization = request.headers.get('authorization');
  const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization ?? '')?.[1];
  const miniId = miniConfig ? identifyMiniProgram(bearer, miniConfig.appId) : null;
  // Authorization never falls back to browser cookies; channels cannot be mixed.
  const id = authorization ? miniId : identify(token);
  const date = businessDate();
  const authenticated = !!id && isWeChatUser(id);
  const inWeChat = isWeChatBrowser(request.headers.get('user-agent') ?? '');

  if (method === 'GET' && route === '/auth/wechat') {
    if (!inWeChat) return json({ error: '请在微信中打开后登录' }, 403);
    if (!config || origin !== config.origin) return json({ error: '微信登录尚未配置，请联系管理员' }, 503);
    const returnTo = safeReturnTo(searchParams.get('returnTo'));
    if (authenticated) return NextResponse.redirect(new URL(returnTo, origin));
    const state = createWeChatState(returnTo);
    const response = NextResponse.redirect(authorizationUrl(config, state));
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.set(stateCookie, state, {
      httpOnly: true, secure: true, sameSite: 'lax', path: '/api/v1/auth/wechat', maxAge: oauthStateAge,
    });
    return response;
  }
  if (method === 'GET' && route === '/auth/wechat/callback') {
    if (!config || origin !== config.origin) return json({ error: '微信登录尚未配置' }, 503);
    const returnTo = consumeWeChatState(searchParams.get('state') ?? '', request.cookies.get(stateCookie)?.value);
    let session: string | undefined;
    const destination = new URL(returnTo ?? '/', origin);
    try {
      const code = searchParams.get('code');
      if (!returnTo || !code || code.length > 512) throw new Error('授权未完成');
      session = loginWithWeChat(config.appId, await exchangeWeChatCode(config, code), token);
    } catch {
      destination.searchParams.set('auth_error', 'wechat');
    }
    const response = NextResponse.redirect(destination);
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.cookies.set(stateCookie, '', { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/v1/auth/wechat', maxAge: 0 });
    if (session) response.cookies.set(cookie, session, {
      httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: sessionAge,
    });
    return response;
  }
  if (method === 'GET' && route === '/auth/session') return json({ authenticated, loginConfigured: !!config && origin === config.origin });

  const adminRoute = route === '/admin/reports' || route.startsWith('/admin/reports/');
  if (authorization && !miniId && !adminRoute) return json({ error: '小程序会话已失效，请重新登录', code: 'MINIPROGRAM_LOGIN_REQUIRED' }, 401);
  if (method !== 'GET' && (!miniId || adminRoute) && route !== '/auth/miniprogram' && request.headers.get('origin') !== origin) {
    return json({ error: '请求来源不匹配' }, 403);
  }
  if (route === '/admin/reports' || route.startsWith('/admin/reports/')) {
    if (miniId) return json({ error: '小程序会话不能访问运营接口' }, 403);
    if (!local) return json({ error: '运营接口仅供本地使用' }, 403);
    const secret = process.env.KINDAY_ADMIN_TOKEN;
    if (!secret || !/^[A-Za-z0-9_-]{32,128}$/.test(secret)) {
      return json({ error: '请先配置本地运营密钥 KINDAY_ADMIN_TOKEN' }, 503);
    }
    const authorization = request.headers.get('authorization') ?? '';
    const digest = (value: string) => createHash('sha256').update(value).digest();
    if (!timingSafeEqual(digest(authorization), digest('Bearer ' + secret))) {
      return json({ error: '运营密钥无效' }, 401);
    }
    if (method === 'GET' && route === '/admin/reports') return json({ reports: listReports() });
    const match = /^\/admin\/reports\/([A-Za-z0-9_-]{32})\/decision$/.exec(route);
    if (method === 'POST' && match) {
      const input = await readBody(request, 256) as { decision?: unknown } | null;
      if (input?.decision !== 'hide' && input?.decision !== 'dismiss') {
        return json({ error: '请选择有效的处理结果' }, 400);
      }
      return decideReports(match[1], input.decision)
        ? json({ ok: true })
        : json({ error: '这条内容已撤回或举报已处理' }, 409);
    }
    return json({ error: '接口不存在' }, 404);
  }
  if (route === '/auth/miniprogram' && method === 'POST') {
    // wx.request does not send Origin. Browser requests still require our origin;
    // Cookie credentials are never imported into a native login.
    const requestOrigin = request.headers.get('origin');
    if (requestOrigin && requestOrigin !== origin) return json({ error: '请求来源不匹配' }, 403);
    if (!miniConfig) return json({ error: '微信小程序登录尚未配置' }, 503);
    const input = await readBody(request, 2048) as { code?: unknown } | null;
    if (!input || typeof input.code !== 'string' || !input.code || input.code.length > 512 || /\s/.test(input.code)) {
      return json({ error: '微信登录凭证无效' }, 400);
    }
    try {
      const openId = await exchangeMiniProgramCode(miniConfig, input.code);
      return json({ accessToken: loginWithMiniProgram(miniConfig.appId, openId), expiresIn: sessionAge });
    } catch {
      return json({ error: '微信小程序登录失败，请重试' }, 502);
    }
  }
  if (method === 'POST' && route === '/auth/guest') {
    if (inWeChat && !authenticated) return json({ error: '请先使用微信登录', code: 'WECHAT_LOGIN_REQUIRED' }, 401);
    const response = json({ date });
    if (!id) response.cookies.set(cookie, createGuest(), {
      httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:'), path: '/', maxAge: sessionAge,
    });
    return response;
  }
  if (route === '/square' && method === 'GET') {
    return json({ posts: listSquare(id) });
  }
  const publicationRoute = /^\/publications\/([A-Za-z0-9_-]{32})(\/blessing|\/reports)?$/.exec(route);
  if (publicationRoute && method === 'GET' && !publicationRoute[2]) {
    const post = publicPublication(publicationRoute[1], id);
    return post ? json(post) : json({ error: '这条分享已撤回或不存在' }, 404);
  }
  if (!id) return inWeChat
    ? json({ error: '请先使用微信登录', code: 'WECHAT_LOGIN_REQUIRED' }, 401)
    : json({ error: '会话已失效，请刷新页面' }, 401);
  const guestDraw = route === '/draws/today' || (method === 'GET' && route.startsWith('/days/'));
  if (!guestDraw && !authenticated) return json({ error: '请先使用微信登录', code: 'WECHAT_LOGIN_REQUIRED' }, 401);
  const visibleDay = (day: ReturnType<typeof readDay>) => authenticated ? day : { ...day, note: null };
  if (method === 'GET' && (route === '/publications/preview' || route === '/me/publications')) {
    const requested = searchParams.get('date');
    if (!validDay(requested, date)) return json({ error: '日期无效' }, 400);
    if (route === '/me/publications') return json({ post: ownPublication(id, requested) });
    const preview = previewPublication(id, requested);
    return preview ? json(preview) : json({ error: '请先保存当天的记录' }, 404);
  }
  if (route === '/publications' && method === 'POST') {
    const input = await readBody(request, 8192) as { date?: string; body?: string; visibility?: Visibility } | null;
    if (!input || !validDay(input.date, date) || typeof input.body !== 'string' ||
        !input.visibility || !visibilities.includes(input.visibility) ||
        !input.body || [...input.body].length > 1000) {
      return json({ error: '请重新预览并选择公开范围' }, 400);
    }
    const post = publishNote(id, input.date, input.body, input.visibility);
    if (post === 'moderated') return json({ error: '这条日记的分享已下架，日记仍可私密保存' }, 403);
    if (post === 'changed') return json({ error: '记录已修改，请重新预览' }, 409);
    return post ? json(post) : json({ error: '请先保存当天的记录' }, 404);
  }
  if (publicationRoute && !publicationRoute[2] && method === 'DELETE') {
    return revokePublication(id, publicationRoute[1])
      ? json({ ok: true })
      : json({ error: '这条分享不存在' }, 404);
  }
  if (publicationRoute?.[2] === '/reports' && method === 'POST') {
    const input = await readBody(request, 256) as { reason?: ReportReason } | null;
    if (!input?.reason || !reportReasons.includes(input.reason)) {
      return json({ error: '请选择举报原因' }, 400);
    }
    const result = reportPublication(id, publicationRoute[1], input.reason);
    if (result === 'own') return json({ error: '可以通过撤回管理自己的分享' }, 403);
    if (result === 'missing') return json({ error: '这条分享已撤回或不存在' }, 404);
    return json({ ok: true });
  }
  if (publicationRoute?.[2] === '/blessing' && method === 'PUT') {
    const input = await readBody(request, 256) as { type?: Blessing } | null;
    if (!input?.type || !blessings.includes(input.type)) return json({ error: '请选择一种祝福' }, 400);
    const post = setBlessing(id, publicationRoute[1], input.type);
    if (post === 'own') return json({ error: '可以把这份祝福送给其他人' }, 403);
    return post ? json(post) : json({ error: '这条分享已撤回或不存在' }, 404);
  }
  if (route === '/draws/today') {
    if (method === 'GET') return json(visibleDay(readDay(id, date)));
    if (method === 'POST') {
      const day = drawToday(id, date);
      return json(visibleDay(day), day.pending ? 202 : 200);
    }
  }
  if (route === '/calendar' && method === 'GET') {
    const month = searchParams.get('month') ?? date.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ error: '月份无效' }, 400);
    return json({ days: history(id, month) });
  }
  if (route.startsWith('/days/') && method === 'GET') {
    const day = route.slice(6);
    if (!validDay(day, date)) return json({ error: '日期无效' }, 400);
    return json(visibleDay(readDay(id, day)));
  }
  if (route === '/me/profile') {
    if (method === 'GET') return json({ zodiac: readZodiac(id), options: zodiacs });
    if (method === 'PUT') {
      const profile = await readBody(request, 256) as { zodiac?: Zodiac | null } | null;
      if (!profile || (profile.zodiac !== null && (!profile.zodiac || !zodiacs.includes(profile.zodiac)))) {
        return json({ error: '请选择有效星座' }, 400);
      }
      saveZodiac(id, profile.zodiac);
      return json({ zodiac: readZodiac(id), options: zodiacs });
    }
  }
  if (route === '/journal/today' && method === 'PUT') {
    const body = await readBody(request, 16384) as Partial<Note> | null;
    if (!body || typeof body.body !== 'string' || !body.body.trim() ||
        body.body.length > 2000 || !body.mood || !moods.includes(body.mood)) {
      return json({ error: '请选择心情并填写 1–2000 字的记录' }, 400);
    }
    if (searchParams.get('date') !== date) {
      return json({ error: '日期已更新，请刷新后保存' }, 409);
    }
    return json(saveNote(id, date, { mood: body.mood, body: body.body.trim() }));
  }
  return json({ error: '接口不存在' }, 404);
}

function validDay(value: unknown, current: string): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > current || value.startsWith('0000')) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

async function readBody(request: NextRequest, limit: number): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  try {
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
