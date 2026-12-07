import React, { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { OnboardingScreen } from '../features/onboarding/OnboardingScreen';
import { AuthProvider, useAuth } from '../features/auth/AuthProvider';
import { BootScreen, SPLASH_BACKGROUND } from './BootScreen';
import { MainNavigator } from './navigation/MainNavigator';
import { AppThemeProvider, useAppTheme } from '../core/theme/ThemeProvider';
import { CaptureBridgeProvider } from '../features/sms/CaptureBridgeProvider';
import { AppLockGate } from '../features/lock/AppLockGate';
import { AppAlertHost } from '../components/AppAlertHost';
import { useFinanceReminders } from '../features/reminders/useFinanceReminders';
import { useWidgetSync } from '../features/widget/useWidgetSync';
import { useInitWidgetDeepLinks } from '../features/widget/widgetDeepLink';
import { useFinanceStore } from '../store/useFinanceStore';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

function RootSwitch() {
  const onboardingDone = useFinanceStore((state) => state.onboardingDone);
  const { activeMode, theme } = useAppTheme();
  const { loading } = useAuth();
  const [hydrated, setHydrated] = useState(() => useFinanceStore.persist.hasHydrated());
  const [bootTimedOut, setBootTimedOut] = useState(false);

  const splashHiddenRef = useRef(false);
  const lastAppStateRef = useRef<AppStateStatus>(AppState.currentState);

  useEffect(() => {
    if (useFinanceStore.persist.hasHydrated()) {
      setHydrated(true);
      return;
    }
    return useFinanceStore.persist.onFinishHydration(() => setHydrated(true));
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setBootTimedOut(true), 4000);
    return () => clearTimeout(timer);
  }, []);

  const booting = (loading || !hydrated) && !bootTimedOut;

  useEffect(() => {
    if (booting || splashHiddenRef.current) return;
    splashHiddenRef.current = true;
    SplashScreen.hideAsync().catch(() => undefined);
  }, [booting]);

  useEffect(() => {
    if (!hydrated) return;
    useFinanceStore.getState().catchUpAutomations();
  }, [hydrated]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextStatus) => {
      const prev = lastAppStateRef.current;
      lastAppStateRef.current = nextStatus;
      if (prev !== 'active' && nextStatus === 'active' && useFinanceStore.persist.hasHydrated()) {
        useFinanceStore.getState().catchUpAutomations();
      }
    });
    return () => subscription.remove();
  }, []);

  useFinanceReminders(hydrated);
  useWidgetSync(hydrated);
  useInitWidgetDeepLinks();

  return (
    <View style={[styles.root, { backgroundColor: booting ? SPLASH_BACKGROUND : theme.background }]}>
      {booting ? (
        <BootScreen />
      ) : (
        <AppLockGate>{onboardingDone ? <MainNavigator /> : <OnboardingScreen />}</AppLockGate>
      )}
      <AppAlertHost />
      <StatusBar style={booting || activeMode === 'dark' ? 'light' : 'dark'} />
    </View>
  );
}

export function AppRoot() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <AppThemeProvider>
          <CaptureBridgeProvider>
            <RootSwitch />
          </CaptureBridgeProvider>
        </AppThemeProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
