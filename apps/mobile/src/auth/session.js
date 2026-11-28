import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';

const storageKey = 'teamforge.refresh';
const storageOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

function auth() {
  if (!url || !key || new URL(url).protocol !== 'https:') {
    throw new Error('Configure the HTTPS Supabase URL and publishable key.');
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth;
}

async function retain(result) {
  const { data, error } = await result;
  if (error || !data.session) throw new Error(error?.message ?? 'Sign in with your email to continue.');
  await SecureStore.setItemAsync(storageKey, data.session.refresh_token, storageOptions);
  return { token: data.session.access_token, expiresAt: data.session.expires_at * 1000 };
}

export function signIn(email, password) {
  return retain(auth().signInWithPassword({ email, password }));
}

export async function restoreSession() {
  const refreshToken = await SecureStore.getItemAsync(storageKey, storageOptions);
  if (!refreshToken) throw new Error('Sign in with your email to set up biometric unlock.');
  return retain(auth().refreshSession({ refresh_token: refreshToken }));
}

export function forgetSession() {
  return SecureStore.deleteItemAsync(storageKey, storageOptions);
}
