import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import type * as NotificationsModule from 'expo-notifications';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import type { PushData } from '@teamforge/shared';
import { api } from './api';
import { config } from './config';

// Expo Go on Android has no remote push since SDK 53: everything below degrades quietly there.
const isExpoGo = Constants.executionEnvironment === 'storeClient';

// Native modules expo-notifications (and expo-application, which it imports) require at import time.
const REQUIRED_NATIVE = [
  'ExpoApplication',
  'ExpoNotificationsEmitter',
  'ExpoNotificationsHandlerModule',
  'ExpoNotificationPermissionsModule',
  'ExpoNotificationChannelManager',
  'ExpoNotificationChannelGroupManager',
  'ExpoNotificationPresenter',
  'ExpoNotificationScheduler',
  'ExpoNotificationCategoriesModule',
  'ExpoBackgroundNotificationTasksModule',
  'ExpoBadgeModule',
  'ExpoPushTokenManager',
  'NotificationsServerRegistrationModule',
];

let mod: typeof NotificationsModule | null | undefined;

/**
 * Loads expo-notifications only if its native side is present. A static import would throw while
 * loading the root layout when a native module is missing (seen in Expo Go), crashing the app.
 * A lazy require() that throws is reported by Metro as a fatal error, so check first.
 */
function load(): typeof NotificationsModule | null {
  if (mod !== undefined) return mod;
  if (REQUIRED_NATIVE.some((name) => !requireOptionalNativeModule(name))) return (mod = null);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('expo-notifications') as typeof NotificationsModule;
    mod.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
  } catch {
    mod = null;
  }
  return mod;
}

/** Ask permission, get the Expo push token and save it to push_tokens. */
export async function registerForPush(): Promise<string | null> {
  try {
    if (!Device.isDevice || (isExpoGo && Platform.OS === 'android')) return null;
    const Notifications = load();
    if (!Notifications) return null;
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Team invites',
        importance: Notifications.AndroidImportance.HIGH,
        lightColor: '#1D4ED8',
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return null;

    const { data: token } = await Notifications.getExpoPushTokenAsync(
      config.easProjectId ? { projectId: config.easProjectId } : undefined,
    );
    await api.savePushToken(token);
    return token;
  } catch (e) {
    console.warn('[push] registration skipped:', e);
    return null;
  }
}

/** Where a tapped notification should take the user. */
export function routeForPush(data: Partial<PushData> | undefined) {
  if (!data) return;
  if (data.screen === 'team') router.push('/(tabs)/team');
  else if (data.screen === 'profile') router.push('/(tabs)/profile');
  else if (data.path) {
    const tab = data.path.startsWith('/concierge') ? '/(tabs)/concierge' : '/(tabs)';
    router.push({ pathname: tab, params: { path: data.path } });
  }
}

/** Call once from the root layout. Returns a cleanup function. */
export function listenForPushTaps(): () => void {
  const Notifications = load();
  if (!Notifications) return () => {};
  const sub = Notifications.addNotificationResponseReceivedListener((res) =>
    routeForPush(res.notification.request.content.data as Partial<PushData>),
  );
  // App opened from a killed state by tapping a notification
  Notifications.getLastNotificationResponseAsync()
    .then((res) => res && routeForPush(res.notification.request.content.data as Partial<PushData>))
    .catch(() => {});
  return () => sub.remove();
}
