export type MiniProgramConfig = { appId: string; appSecret: string; origin: string };

export function miniProgramConfig(): MiniProgramConfig | null {
  const appId = process.env.KINDAY_MINIPROGRAM_APP_ID;
  const appSecret = process.env.KINDAY_MINIPROGRAM_APP_SECRET;
  const origin = process.env.KINDAY_PUBLIC_ORIGIN;
  if (!appId || !/^wx[A-Za-z0-9]{16}$/.test(appId) || !appSecret || /\s/.test(appSecret) || !origin) return null;
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' && url.origin === origin && !url.username && !url.password
      ? { appId, appSecret, origin } : null;
  } catch { return null; }
}

export async function exchangeMiniProgramCode(config: MiniProgramConfig, code: string): Promise<string> {
  try {
    if (!code || code.length > 512 || /\s/.test(code)) throw new Error();
    const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
    url.search = new URLSearchParams({
      appid: config.appId, secret: config.appSecret, js_code: code, grant_type: 'authorization_code',
    }).toString();
    const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error();
    const value: unknown = await response.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    const data = value as Record<string, unknown>;
    if ((data.errcode !== undefined && data.errcode !== 0) ||
        typeof data.openid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(data.openid) ||
        typeof data.session_key !== 'string' || !data.session_key.trim()) throw new Error();
    return data.openid;
  } catch {
    throw new Error('微信小程序登录失败，请重试');
  }
}
