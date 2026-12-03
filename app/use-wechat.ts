'use client';

import { useSyncExternalStore } from 'react';
import { isWeChatBrowser } from '../lib/environment';

const subscribe = () => () => {};
const getSnapshot = () => isWeChatBrowser(navigator.userAgent);
const getServerSnapshot = () => false;

export function useWeChat() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
