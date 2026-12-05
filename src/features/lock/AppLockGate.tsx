import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { useFinanceStore } from '../../store/useFinanceStore';
import { LockScreen } from './LockScreen';
import { hasStoredPin, promptBiometric, verifyPin } from './pinStore';

export function AppLockGate({ children }: { children: React.ReactNode }) {
  const enabled = useFinanceStore((state) => state.settings.appLockEnabled);
  const biometricPreferred = useFinanceStore((state) => state.settings.appLockBiometric);
  const [phase, setPhase] = useState<'checking' | 'locked' | 'open'>(enabled ? 'checking' : 'open');
  const [error, setError] = useState<string | null>(null);
  const hasPin = useRef(false);
  const prompted = useRef(false);
  const { theme } = useAppTheme();

  useEffect(() => {
    if (!enabled) {
      setPhase('open');
      hasPin.current = false;
      return;
    }
    let cancelled = false;
    setPhase('checking');
    void hasStoredPin().then((stored) => {
      if (cancelled) return;
      hasPin.current = stored;
      setPhase(stored ? 'locked' : 'open');
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'background' && enabled && hasPin.current) {
        prompted.current = false;
        setError(null);
        setPhase('locked');
      }
    });
    return () => subscription.remove();
  }, [enabled]);

  useEffect(() => {
    if (phase !== 'locked' || !biometricPreferred || prompted.current) return;
    prompted.current = true;
    void promptBiometric().then((ok) => {
      if (ok) setPhase('open');
    });
  }, [biometricPreferred, phase]);

  const onComplete = useCallback((pin: string) => {
    if (pin === 'biometric') {
      setPhase('open');
      setError(null);
      return;
    }
    void verifyPin(pin).then((ok) => {
      if (ok) {
        setPhase('open');
        setError(null);
        return;
      }
      setError('PIN incorrecto');
    });
  }, []);

  if (phase === 'open') return <>{children}</>;
  if (phase === 'checking') return <View style={{ flex: 1, backgroundColor: theme.background }} />;
  return (
    <LockScreen
      title="ExpenseApp"
      subtitle="Introduce tu PIN para ver saldos y movimientos."
      biometric={biometricPreferred}
      error={error}
      onComplete={onComplete}
    />
  );
}
