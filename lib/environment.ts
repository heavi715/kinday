export function isWeChatBrowser(userAgent: string): boolean {
  return /\bMicroMessenger\//i.test(userAgent);
}
