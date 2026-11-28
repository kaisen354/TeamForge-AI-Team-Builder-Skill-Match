/**
 * Helper for the WEB app (apps/web, React + Vite). The glue lives in apps/web/src/lib/native.ts:
 *
 *   import { getNativeBoot, onNativeMessage, postToNative, isInNativeApp } from '@teamforge/shared/web-bridge';
 *
 * Works in a normal browser too: isInNativeApp() is false and postToNative is a no-op.
 */
import {
  NATIVE_BOOT_GLOBAL,
  parseNativeToWeb,
  type NativeBoot,
  type NativeToWeb,
  type WebToNative,
} from './bridge';

type RNWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void };
  [NATIVE_BOOT_GLOBAL]?: NativeBoot;
};

const w = (): RNWindow | null => (typeof window === 'undefined' ? null : (window as RNWindow));

export function isInNativeApp(): boolean {
  return !!w()?.ReactNativeWebView;
}

/** Session + theme injected by the native shell, or null in a normal browser. */
export function getNativeBoot(): NativeBoot | null {
  return w()?.[NATIVE_BOOT_GLOBAL] ?? null;
}

export function postToNative(msg: WebToNative): void {
  w()?.ReactNativeWebView?.postMessage(JSON.stringify(msg));
}

/** Subscribe to messages from the native shell. Returns an unsubscribe function. */
export function onNativeMessage(handler: (msg: NativeToWeb) => void): () => void {
  const win = w();
  if (!win) return () => {};
  const listener = (e: MessageEvent) => {
    const msg = parseNativeToWeb(e.data);
    if (msg) handler(msg);
  };
  win.addEventListener('message', listener);
  // Android WebView dispatches on document as well
  document.addEventListener('message', listener as EventListener);
  return () => {
    win.removeEventListener('message', listener);
    document.removeEventListener('message', listener as EventListener);
  };
}
