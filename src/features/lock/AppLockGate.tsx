import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus, InteractionManager, StyleSheet, View } from 'react-native';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { useFinanceStore } from '../../store/useFinanceStore';
import { LockScreen } from './LockScreen';
import {
  cancelBiometricPrompt,
  getLockConfig,
  getLockoutRemainingSeconds,
  hasStoredPin,
  promptBiometric,
  verifyPin,
} from './pinStore';

type GatePhase = 'checking' | 'locked' | 'open';

export function AppLockGate({ children }: { children: React.ReactNode }) {
  const storeLockEnabled = useFinanceStore((state) => state.settings.appLockEnabled);
  const storeBiometric = useFinanceStore((state) => state.settings.appLockBiometric);
  const updateSettings = useFinanceStore((state) => state.updateSettings);

  // Siempre iniciar en 'checking' (fail-closed) hasta consultar SecureStore directamente.
  const [phase, setPhase] = useState<GatePhase>('checking');
  const [appState, setAppState] = useState<AppStateStatus>(AppState.currentState);
  const [lockEnabled, setLockEnabled] = useState(false);
  const [biometricAllowed, setBiometricAllowed] = useState(false);
  const [privacyShield, setPrivacyShield] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);

  const initialCheckDoneRef = useRef(false);
  const lockEnabledRef = useRef(false);
  const biometricInFlightRef = useRef(false);
  const autoPromptedRef = useRef(false);
  const { theme } = useAppTheme();

  useEffect(() => {
    let cancelled = false;
    const lockIfEnabled = !initialCheckDoneRef.current;

    void (async () => {
      try {
        const [config, storedPin, remaining] = await Promise.all([
          getLockConfig(),
          hasStoredPin(),
          getLockoutRemainingSeconds(),
        ]);
        if (cancelled) return;

        const active = storedPin && config.enabled;
        const bio = active && config.biometric;
        lockEnabledRef.current = active;
        setLockEnabled(active);
        setBiometricAllowed(bio);
        setLockoutSeconds(remaining);

        // Alinea Zustand solo como reflejo UI; la fuente de verdad es SecureStore.
        const currentSettings = useFinanceStore.getState().settings;
        if (currentSettings.appLockEnabled !== active || currentSettings.appLockBiometric !== bio) {
          updateSettings({ appLockEnabled: active, appLockBiometric: bio });
        }

        initialCheckDoneRef.current = true;
        if (!active) {
          setError(null);
          setPhase('open');
        } else if (lockIfEnabled) {
          autoPromptedRef.current = false;
          setPhase('locked');
        }
      } catch {
        if (cancelled) return;
        initialCheckDoneRef.current = true;
        lockEnabledRef.current = true;
        setLockEnabled(true);
        setPhase('locked');
        setError('No se pudo verificar el estado de seguridad. Introduce tu PIN.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [storeLockEnabled, storeBiometric, updateSettings]);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = setInterval(() => {
      setLockoutSeconds((prev) => {
        if (prev <= 1) {
          setError(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutSeconds]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      setAppState(nextState);
      if (!lockEnabledRef.current) {
        setPrivacyShield(false);
        return;
      }
      if (nextState === 'inactive') {
        if (!biometricInFlightRef.current) {
          setPrivacyShield(true);
        }
        return;
      }
      if (nextState === 'background') {
        setPrivacyShield(true);
        autoPromptedRef.current = false;
        biometricInFlightRef.current = false;
        void cancelBiometricPrompt();
        setError(null);
        setPhase('locked');
        return;
      }
      if (nextState === 'active') {
        setPrivacyShield(false);
      }
    });
    return () => subscription.remove();
  }, []);

  const handleBiometricUnlock = useCallback(
    async (manual = false) => {
      if (!biometricAllowed || lockoutSeconds > 0) return;
      if (AppState.currentState !== 'active') return;
      if (biometricInFlightRef.current) {
        if (!manual) return;
        await cancelBiometricPrompt();
        biometricInFlightRef.current = false;
      }

      biometricInFlightRef.current = true;
      if (manual) setError(null);
      try {
        const outcome = await promptBiometric();
        if (outcome.status === 'success') {
          setError(null);
          setPhase('open');
          return;
        }
        if (outcome.status === 'lockout' || outcome.status === 'failed' || outcome.status === 'unavailable') {
          setError(outcome.message);
        }
      } finally {
        biometricInFlightRef.current = false;
      }
    },
    [biometricAllowed, lockoutSeconds],
  );

  // Solo disparar BiometricPrompt cuando la Activity está realmente en foreground ('active') y con foco.
  useEffect(() => {
    if (
      phase !== 'locked' ||
      appState !== 'active' ||
      !biometricAllowed ||
      autoPromptedRef.current ||
      lockoutSeconds > 0
    ) {
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const interaction = InteractionManager.runAfterInteractions(() => {
      timer = setTimeout(() => {
        if (cancelled || AppState.currentState !== 'active') return;
        autoPromptedRef.current = true;
        void handleBiometricUnlock(false);
      }, 280);
    });

    return () => {
      cancelled = true;
      interaction.cancel();
      if (timer) clearTimeout(timer);
    };
  }, [appState, biometricAllowed, handleBiometricUnlock, lockoutSeconds, phase]);

  const handlePinComplete = useCallback(async (pin: string) => {
    const result = await verifyPin(pin);
    if (result.status === 'ok') {
      setError(null);
      setLockoutSeconds(0);
      setPhase('open');
      return;
    }
    if (result.status === 'locked_out') {
      setLockoutSeconds(result.retryAfterSeconds);
      setError(`Demasiados intentos. Espera ${result.retryAfterSeconds}s.`);
      return;
    }
    if (result.status === 'invalid') {
      setError(
        result.attemptsRemaining > 0
          ? `PIN incorrecto (${result.attemptsRemaining} intentos restantes).`
          : 'PIN incorrecto.',
      );
      return;
    }
    setError(result.message);
  }, []);

  if (phase === 'checking') {
    return <View style={[styles.cover, { backgroundColor: theme.background }]} />;
  }

  if (phase === 'locked' && lockEnabled) {
    return (
      <LockScreen
        title="ExpenseApp"
        subtitle={
          lockoutSeconds > 0
            ? `Bloqueo temporal activo (${lockoutSeconds}s).`
            : 'Introduce tu PIN para ver saldos y movimientos.'
        }
        biometric={biometricAllowed && lockoutSeconds === 0}
        disabled={lockoutSeconds > 0}
        error={error}
        onBiometricPress={() => {
          void handleBiometricUnlock(true);
        }}
        onComplete={(pin) => {
          void handlePinComplete(pin);
        }}
      />
    );
  }

  return (
    <View style={styles.root}>
      {children}
      {privacyShield ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.background }]} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  cover: { flex: 1 },
});
