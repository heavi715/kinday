export class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api/v1' + path, { cache: 'no-store', ...init });
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    if (value?.code === 'WECHAT_LOGIN_REQUIRED' && isWeChatBrowser(navigator.userAgent)) startWeChatLogin();
    throw new RequestError(value?.error ?? '操作失败，请重试', response.status);
  }
  return value;
}

function startWeChatLogin() {
  const current = new URL(window.location.href);
  if (current.searchParams.has('auth_error')) throw new Error('微信登录未完成，请重试。');
  const returnTo = current.pathname + current.search;
  window.location.assign('/api/v1/auth/wechat?returnTo=' + encodeURIComponent(returnTo));
  throw new Error('正在前往微信登录…');
}

export function retryWeChatLogin() {
  const current = new URL(window.location.href);
  current.searchParams.delete('auth_error');
  window.history.replaceState(null, '', current.pathname + current.search + current.hash);
}

export async function ensureSession(): Promise<boolean> {
  if (!isWeChatBrowser(navigator.userAgent)) {
    await api('/auth/guest', { method: 'POST' });
    return false;
  }
  const { authenticated, loginConfigured } = await api<{ authenticated: boolean; loginConfigured: boolean }>('/auth/session');
  if (!authenticated) {
    if (!loginConfigured) throw new Error('微信登录尚未配置，请联系管理员。');
    startWeChatLogin();
  }
  return true;
}

export function jsonBody(method: 'POST' | 'PUT', value: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
}
import { isWeChatBrowser } from '../lib/environment';

