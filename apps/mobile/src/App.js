import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, SafeAreaView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import * as ScreenCapture from 'expo-screen-capture';
import { WebView } from 'react-native-webview';
import { parseMessage, toNative } from '@teamforge/trust-bridge';
import { beginTrust, demoPolicy, evaluate, isFresh, standardPolicy } from './auth/trustPolicy';
import { forgetSession, restoreSession, signIn } from './auth/session';

const demo = process.env.EXPO_PUBLIC_DEMO_FAST === 'true';
const policy = demo ? demoPolicy : standardPolicy;
const webUrl = process.env.EXPO_PUBLIC_WEB_URL;
const apiUrl = process.env.EXPO_PUBLIC_API_URL;

function originOf(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || (__DEV__ && url.protocol === 'http:') ? url.origin : null;
  } catch {
    return null;
  }
}

const webOrigin = originOf(webUrl);
const apiOrigin = originOf(apiUrl);

async function api(path, token, method = 'GET') {
  if (!apiOrigin) throw new Error('Configure the HTTPS TeamForge API URL.');
  const response = await fetch(`${apiOrigin}${path}`, {
    method, headers: { Authorization: `Bearer ${token}` }, redirect: 'error',
  });
  if (!response.ok) throw new Error(response.status === 401 ? 'Sign in again.' : 'Action unavailable. Review again.');
  return response.json();
}

export default function App() {
  const web = useRef(null);
  const trust = useRef(null);
  const session = useRef(null);
  const review = useRef(null);
  const foreground = useRef(AppState.currentState === 'active');
  const prompting = useRef(false);
  const working = useRef(false);
  const [shield, setShield] = useState(!foreground.current);
  const [snapshot, setSnapshot] = useState(() => evaluate(null, Date.now(), policy));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const send = useCallback((message) => web.current?.postMessage(JSON.stringify(message)), []);

  const lock = useCallback(() => {
    review.current = null;
    session.current = null;
    trust.current = null;
    setPassword('');
    send({ type: 'LOCK' });
    setSnapshot(evaluate(null, Date.now(), policy));
  }, [send]);

  const check = useCallback((activity = false) => {
    const current = trust.current;
    if (!current) return false;
    const now = Date.now();
    let next = evaluate(current, now, policy);
    if (next.state === 'LOCKED') {
      lock();
      return false;
    }
    current.observedAt = now;
    if (activity && foreground.current) {
      current.lastActivityAt = now;
      next = evaluate(current, now, policy);
    }
    setSnapshot((previous) => previous.state === next.state
      && Math.ceil(previous.remainingMs / 1000) === Math.ceil(next.remainingMs / 1000) ? previous : next);
    return true;
  }, [lock]);

  useEffect(() => {
    const state = AppState.addEventListener('change', (next) => {
      foreground.current = next === 'active';
      setShield(!foreground.current);
      const current = trust.current;
      if (!current) return;
      if (!foreground.current) {
        if (!prompting.current || next === 'background') current.backgroundedAt ??= Date.now();
        return;
      }
      if (check()) {
        current.backgroundedAt = null;
        send({ type: 'UNLOCKED' });
      }
    });
    const timer = setInterval(() => check(), 250);
    return () => { clearInterval(timer); state.remove(); };
  }, [check, send]);

  useEffect(() => {
    const enable = Platform.OS === 'ios'
      ? ScreenCapture.enableAppSwitcherProtectionAsync : ScreenCapture.preventScreenCaptureAsync;
    const disable = Platform.OS === 'ios'
      ? ScreenCapture.disableAppSwitcherProtectionAsync : ScreenCapture.allowScreenCaptureAsync;
    const protection = enable().catch(() => {});
    return () => { void protection.then(() => disable()).catch(() => {}); };
  }, []);

  async function run(operation) {
    if (working.current || !foreground.current) return;
    working.current = true;
    setBusy(true);
    setNotice('');
    try {
      await operation();
    } catch (error) {
      setNotice(error.message);
      if (trust.current) send({ type: 'APPROVAL_STATUS', message: error.message });
    } finally {
      setBusy(false);
      working.current = false;
    }
  }

  async function biometric(promptMessage) {
    if (!await LocalAuthentication.hasHardwareAsync() || !await LocalAuthentication.isEnrolledAsync()) {
      throw new Error('Set up a fingerprint or Face ID in device settings. You can sign in by email for browsing.');
    }
    let result;
    prompting.current = true;
    try {
      result = await LocalAuthentication.authenticateAsync({
        promptMessage, disableDeviceFallback: true, biometricsSecurityLevel: 'strong',
      });
    } finally {
      prompting.current = false;
    }
    if (!result.success) {
      throw new Error(result.error === 'lockout'
        ? 'Biometrics are temporarily locked. Sign in by email for browsing.' : 'Biometric check was canceled or unsuccessful.');
    }
  }

  function unlock(nextSession) {
    if (!foreground.current) return;
    const now = Date.now();
    session.current = nextSession;
    trust.current = beginTrust(now);
    setPassword('');
    setSnapshot(evaluate(trust.current, now, policy));
  }

  function requireActive(expected) {
    if (!foreground.current || expected !== trust.current || !check()) {
      throw new Error('Workspace locked. Unlock and review again.');
    }
  }

  async function accessToken(expected) {
    requireActive(expected);
    if (session.current.expiresAt - Date.now() < 30_000) {
      const refreshed = await restoreSession();
      requireActive(expected);
      session.current = refreshed;
    }
    return session.current.token;
  }

  function onMessage(event) {
    if (originOf(event.nativeEvent.url) !== webOrigin || !foreground.current || !check()) return;
    const message = parseMessage(toNative, event.nativeEvent.data);
    if (!message) return;
    if (message.type === 'READY') send({ type: 'UNLOCKED' });
    if (message.type === 'ACTIVITY') check(true);

    if (message.type === 'REVIEW') void run(async () => {
      review.current = null;
      const expected = trust.current;
      const { action } = await api('/actions/pending', await accessToken(expected));
      requireActive(expected);
      if (!action) return send({ type: 'APPROVAL_STATUS', message: 'No invitations awaiting approval.' });
      review.current = { actionId: action.id, reviewedAt: Date.now() };
      send({ type: 'APPROVAL_CARD', actionId: action.id, body: action.payload.body,
        reason: action.reason ?? '', reviewExpiresAt: review.current.reviewedAt + policy.reviewMs });
    });

    if (message.type === 'APPROVE') void run(async () => {
      const card = review.current;
      if (card?.actionId !== message.actionId || card.reviewedAt + policy.reviewMs !== message.reviewExpiresAt
        || !isFresh(card.reviewedAt, Date.now(), policy.reviewMs)) {
        throw new Error('Approval card expired. Review again.');
      }
      review.current = null;
      const expected = trust.current;
      await biometric('Confirm this TeamForge invitation');
      const confirmedAt = Date.now();
      const token = await accessToken(expected);
      if (!isFresh(card.reviewedAt, confirmedAt, policy.reviewMs)) throw new Error('Approval card expired. Review again.');
      const { grant_id: grant } = await api(`/actions/${card.actionId}/step-up`, token, 'POST');
      requireActive(expected);
      if (!isFresh(confirmedAt, Date.now(), policy.stepUpMs)) throw new Error('Approval expired. Review again.');
      await api(`/actions/${card.actionId}/approve/${grant}`, token, 'POST');
      requireActive(expected);
      send({ type: 'APPROVAL_STATUS', message: 'Invite approved.' });
    });
  }

  const seconds = Math.ceil(snapshot.remainingMs / 1000);
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

  return (
    <SafeAreaView style={styles.root} onTouchStart={() => check(true)}>
      {snapshot.state === 'LOCKED' ? (
        <View style={styles.gate}>
          <Text style={styles.heading}>TeamForge locked</Text>
          <Button title="Unlock with biometrics" disabled={busy} action={() => run(async () => {
            await biometric('Unlock TeamForge');
            if (foreground.current) unlock(await restoreSession());
          })} />
          <TextInput style={styles.input} accessibilityLabel="Email" placeholder="Email" placeholderTextColor="#8e9ba9"
            value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
          <TextInput style={styles.input} accessibilityLabel="Password" placeholder="Password" placeholderTextColor="#8e9ba9"
            value={password} onChangeText={setPassword} secureTextEntry />
          <Button title="Sign in with email" disabled={busy || !email.trim() || !password} action={() => run(async () => {
            const credential = password;
            setPassword('');
            unlock(await signIn(email.trim(), credential));
          })} />
          <Button title="Forget this login" disabled={busy} action={() => run(async () => {
            await forgetSession();
            setEmail('');
            setPassword('');
            setNotice('Saved login removed from this device.');
          })} />
          {notice ? <Text style={styles.text} accessibilityLiveRegion="polite">{notice}</Text> : null}
        </View>
      ) : (
        <>
          <View style={styles.bar}>
            <View style={[styles.trustRing, snapshot.state === 'WARNING' && styles.warningRing]}><Text style={styles.text}>{time}</Text></View>
            <Text style={styles.text} accessibilityLiveRegion={snapshot.state === 'WARNING' ? 'polite' : 'none'}>
              {snapshot.state === 'WARNING' ? `Locking in ${seconds}s` : 'Trusted'}
            </Text>
            <Button title="Lock" action={lock} />
          </View>
          {webOrigin ? <WebView ref={web} source={{ uri: webUrl }} originWhitelist={['*']}
            onShouldStartLoadWithRequest={({ url }) => originOf(url) === webOrigin} onMessage={onMessage}
            onLoadStart={({ nativeEvent }) => { if (originOf(nativeEvent.url) !== webOrigin) lock(); }}
            cacheEnabled={false} incognito allowFileAccess={false} mixedContentMode="never" setSupportMultipleWindows={false} />
            : <Text style={styles.text}>Configure the TeamForge web URL.</Text>}
        </>
      )}
      {shield && <View style={styles.shield} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />}
    </SafeAreaView>
  );
}

function Button({ title, disabled, action }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={action}
    style={[styles.button, disabled && styles.disabled]}><Text style={styles.text}>{title}</Text></Pressable>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#111822' },
  bar: { padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  trustRing: { width: 54, height: 54, borderRadius: 27, borderWidth: 2, borderColor: '#67e8c4', alignItems: 'center', justifyContent: 'center' },
  warningRing: { borderColor: '#f7c76d' },
  gate: { flex: 1, justifyContent: 'center', gap: 12, padding: 24 },
  heading: { color: '#fff', fontSize: 28, fontWeight: '700' },
  text: { color: '#fff', fontSize: 15 },
  input: { borderWidth: 1, borderColor: '#536378', color: '#fff', padding: 10, borderRadius: 8 },
  button: { padding: 12, backgroundColor: '#283b52', borderRadius: 8, alignSelf: 'flex-start' },
  disabled: { opacity: 0.5 },
  shield: { ...StyleSheet.absoluteFillObject, backgroundColor: '#111822' },
});
