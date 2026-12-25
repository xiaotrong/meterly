import React, { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack, router } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import * as Localization from 'expo-localization';
import { StatusBar } from 'expo-status-bar';
import { ThemeProvider, useTheme } from '../ui/theme';
import { useAppStore } from '../data/store';
import { defineBackgroundTask, registerBackgroundSync } from '../data/background';
import { DebugLog } from '../domain/redact';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 30000 } },
});

export default function RootLayout() {
  const initPrefs = useAppStore((s) => s.initPrefs);
  const seedDemo = useAppStore((s) => s.seedDemo);
  const prefsLoaded = useAppStore((s) => s.prefsLoaded);
  const backgroundSyncEnabled = useAppStore((s) => s.prefs.backgroundSyncEnabled);

  useEffect(() => {
    (async () => {
      try {
        const locales = Localization.getLocales();
        DebugLog.info('app', `start locale=${locales[0]?.languageCode ?? 'unknown'}`);
      } catch { /* noop */ }
      await initPrefs();
      try { await SplashScreen.hideAsync(); } catch { /* noop */ }
      await seedDemo();
      // Dev-only screenshot deep-link: never honour EXPO_PUBLIC_SCREENSHOT_ROUTE in release builds.
      const shotRoute = __DEV__ ? (process.env.EXPO_PUBLIC_SCREENSHOT_ROUTE ?? '').trim() : '';
      if (shotRoute) setTimeout(() => { try { router.replace(shotRoute as any); } catch { /* noop */ } }, 900);
      defineBackgroundTask();
    })();
  }, [initPrefs, seedDemo]);

  useEffect(() => {
    if (prefsLoaded) void registerBackgroundSync(backgroundSyncEnabled);
  }, [prefsLoaded, backgroundSyncEnabled]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <ThemedStatusBar />
            <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="service/[type]" />
              <Stack.Screen name="credential/[type]" />
              <Stack.Screen name="codex-oauth" />
              <Stack.Screen name="tips" />
              <Stack.Screen name="debug-log" />
              <Stack.Screen name="onboarding" />
              <Stack.Screen name="usage/overview" />
              <Stack.Screen name="usage/data" />
            </Stack>
          </ThemeProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function ThemedStatusBar() {
  const { scheme } = useTheme();
  return <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />;
}
