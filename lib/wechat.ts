export type WeChatConfig = { appId: string; appSecret: string; origin: string };

export function wechatConfig(): WeChatConfig | null {
  const appId = process.env.KINDAY_WECHAT_APP_ID;
  const appSecret = process.env.KINDAY_WECHAT_APP_SECRET;
  const origin = process.env.KINDAY_PUBLIC_ORIGIN;
  if (!appId || !/^wx[A-Za-z0-9]{16}$/.test(appId) || !appSecret || /\s/.test(appSecret) || !origin) return null;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password) return null;
    return { appId, appSecret, origin };
  } catch {
    return null;
  }
}

export function authorizationUrl(config: WeChatConfig, state: string): string {
  const url = new URL('https://open.weixin.qq.com/connect/oauth2/authorize');
  url.search = new URLSearchParams({
    appid: config.appId,
    redirect_uri: config.origin + '/api/v1/auth/wechat/callback',
    response_type: 'code',
    scope: 'snsapi_base',
    state,
  }).toString();
  url.hash = 'wechat_redirect';
  return url.href;
}

export async function exchangeWeChatCode(config: WeChatConfig, code: string): Promise<string> {
  try {
    if (!code || code.length > 512 || /\s/.test(code)) throw new Error();
    const url = new URL('https://api.weixin.qq.com/sns/oauth2/access_token');
    url.search = new URLSearchParams({
      appid: config.appId, secret: config.appSecret, code, grant_type: 'authorization_code',
    }).toString();
    const response = await fetch(url, {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error();
    const value: unknown = await response.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    const data = value as Record<string, unknown>;
    if ((data.errcode !== undefined && data.errcode !== 0) ||
        typeof data.openid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(data.openid) ||
        typeof data.access_token !== 'string' || !data.access_token.trim()) throw new Error();
    return data.openid;
  } catch {
    // Never expose upstream responses or request URLs containing the app secret.
    throw new Error('微信授权失败，请重新登录');
  }
}

export function safeReturnTo(value?: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\s]/.test(value)) return '/';
  try {
    const url = new URL(value, 'https://kinday.invalid');
    if (url.origin !== 'https://kinday.invalid') return '/';
    if (url.pathname === '/') return url.searchParams.get('tab') === 'square' ? '/?tab=square' : '/';
    if (/^\/share\/[A-Za-z0-9_-]{32}$/.test(url.pathname)) return url.pathname;
    return '/';
  } catch {
    return '/';
  }
}
