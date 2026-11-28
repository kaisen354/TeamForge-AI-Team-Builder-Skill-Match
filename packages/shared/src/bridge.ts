/**
 * Native shell <-> WebView bridge contract.
 *
 * Owned jointly by the mobile (Expo) and web (React + Vite) apps.
 * Change this file in one PR for both sides, never one side alone.
 */

export type ThemeMode = 'light' | 'dark';

/** Data the native shell injects before the web page's own JS runs. */
export interface NativeBoot {
  accessToken: string | null;
  theme: ThemeMode;
  platform: 'ios' | 'android';
  appVersion: string;
}

/** The global the native shell sets via injectedJavaScriptBeforeContentLoaded. */
export const NATIVE_BOOT_GLOBAL = '__TF_NATIVE__';

// ---------- Native -> Web ----------
export type NativeToWeb =
  | { type: 'AUTH'; accessToken: string }
  | { type: 'LOCK' }
  | { type: 'UNLOCKED' }
  | { type: 'SIGNED_OUT' }
  | { type: 'THEME'; mode: ThemeMode }
  | { type: 'NAVIGATE'; path: string }
  | { type: 'VOICE_RESULT'; text: string; final: boolean }
  | { type: 'TEAM_JOINED'; teamId: string }
  | { type: 'NETWORK'; online: boolean };

// ---------- Web -> Native ----------
export type HapticKind = 'success' | 'warning' | 'error' | 'light';

export type WebToNative =
  | { type: 'READY' }
  | { type: 'ACTIVITY' }
  | { type: 'OPEN_QR_SCAN' }
  | { type: 'SHOW_TEAM'; teamId: string }
  | { type: 'START_VOICE' }
  | { type: 'STOP_VOICE' }
  | { type: 'HAPTIC'; kind: HapticKind }
  | { type: 'OPEN_PROFILE'; userId: string }
  | { type: 'OPEN_EXTERNAL'; url: string }
  | { type: 'ACTION_APPROVED'; actionId: string }
  | { type: 'LOGOUT' };

const NATIVE_TYPES = new Set<NativeToWeb['type']>([
  'AUTH', 'LOCK', 'UNLOCKED', 'SIGNED_OUT', 'THEME', 'NAVIGATE', 'VOICE_RESULT', 'TEAM_JOINED', 'NETWORK',
]);
const WEB_TYPES = new Set<WebToNative['type']>([
  'READY', 'ACTIVITY', 'OPEN_QR_SCAN', 'SHOW_TEAM', 'START_VOICE', 'STOP_VOICE', 'HAPTIC',
  'OPEN_PROFILE', 'OPEN_EXTERNAL', 'ACTION_APPROVED', 'LOGOUT',
]);

function parse(raw: unknown): { type?: unknown } | null {
  try {
    if (typeof raw === 'string' && raw.length > 100_000) return null;
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return v && typeof v === 'object' ? (v as { type?: unknown }) : null;
  } catch {
    return null;
  }
}

/** Validate a message received by the native shell. Returns null if unknown. */
export function parseWebToNative(raw: unknown): WebToNative | null {
  const v = parse(raw);
  if (v?.type === 'ACTIVITY' && Object.keys(v).length !== 1) return null;
  return v && WEB_TYPES.has(v.type as WebToNative['type']) ? (v as WebToNative) : null;
}

/** Validate a message received by the web app. Returns null if unknown. */
export function parseNativeToWeb(raw: unknown): NativeToWeb | null {
  const v = parse(raw);
  if ((v?.type === 'LOCK' || v?.type === 'UNLOCKED') && Object.keys(v).length !== 1) return null;
  return v && NATIVE_TYPES.has(v.type as NativeToWeb['type']) ? (v as NativeToWeb) : null;
}
