import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const PIN_SECRET_KEY = 'expenseapp.appLock.pinHash';
const LOCK_CONFIG_KEY = 'expenseapp.appLock.config';
const LOCKOUT_KEY = 'expenseapp.appLock.lockout';

const KDF_PREFIX = 'v2';
const KDF_ITERATIONS = 1200;

const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export interface SecureLockConfig {
  enabled: boolean;
  biometric: boolean;
}

export interface LockoutState {
  attempts: number;
  lockedUntil: number;
}

export type VerifyPinResult =
  | { status: 'ok' }
  | { status: 'invalid'; attemptsRemaining: number }
  | { status: 'locked_out'; retryAfterSeconds: number }
  | { status: 'error'; message: string };

export type BiometricResult =
  | { status: 'success' }
  | { status: 'cancelled' }
  | { status: 'lockout'; message: string }
  | { status: 'unavailable'; message: string }
  | { status: 'failed'; message: string };

const assertSecurePlatform = (): void => {
  if (Platform.OS === 'web') {
    throw new Error('El bloqueo con PIN seguro solo está disponible en dispositivos móviles.');
  }
};

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

const timingSafeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
};

const legacyHashPin = (pin: string): Promise<string> =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `expenseapp:${pin}`);

const derivePinHash = async (pin: string, saltHex: string, iterations: number): Promise<string> => {
  let digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `${KDF_PREFIX}:${saltHex}:${pin}`,
  );
  for (let i = 1; i < iterations; i += 1) {
    digest = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      `${digest}:${saltHex}:${pin}`,
    );
  }
  return digest;
};

const createSaltedPinRecord = async (pin: string): Promise<string> => {
  const saltBytes = await Crypto.getRandomBytesAsync(16);
  const saltHex = bytesToHex(saltBytes);
  const hashHex = await derivePinHash(pin, saltHex, KDF_ITERATIONS);
  return `${KDF_PREFIX}:${saltHex}:${KDF_ITERATIONS}:${hashHex}`;
};

/** Migra cualquier hash heredado que hubiera caído en AsyncStorage y borra el texto plano. */
const migrateLegacyAsyncStorageSecret = async (): Promise<string | null> => {
  try {
    const legacy = await AsyncStorage.getItem(PIN_SECRET_KEY);
    if (!legacy) return null;
    await SecureStore.setItemAsync(PIN_SECRET_KEY, legacy, SECURE_OPTIONS);
    await AsyncStorage.removeItem(PIN_SECRET_KEY);
    return legacy;
  } catch {
    return null;
  }
};

const readStoredPinRecord = async (): Promise<string | null> => {
  if (Platform.OS === 'web') return null;
  const secure = await SecureStore.getItemAsync(PIN_SECRET_KEY, SECURE_OPTIONS);
  if (secure) return secure;
  return migrateLegacyAsyncStorageSecret();
};

const readLockout = async (): Promise<LockoutState> => {
  if (Platform.OS === 'web') return { attempts: 0, lockedUntil: 0 };
  try {
    const raw = await SecureStore.getItemAsync(LOCKOUT_KEY, SECURE_OPTIONS);
    if (!raw) return { attempts: 0, lockedUntil: 0 };
    const parsed = JSON.parse(raw) as Partial<LockoutState>;
    return {
      attempts: typeof parsed.attempts === 'number' && Number.isFinite(parsed.attempts) ? parsed.attempts : 0,
      lockedUntil:
        typeof parsed.lockedUntil === 'number' && Number.isFinite(parsed.lockedUntil) ? parsed.lockedUntil : 0,
    };
  } catch {
    return { attempts: 0, lockedUntil: 0 };
  }
};

const writeLockout = async (state: LockoutState): Promise<void> => {
  if (Platform.OS === 'web') return;
  if (state.attempts <= 0 && state.lockedUntil <= 0) {
    await SecureStore.deleteItemAsync(LOCKOUT_KEY, SECURE_OPTIONS);
    return;
  }
  await SecureStore.setItemAsync(LOCKOUT_KEY, JSON.stringify(state), SECURE_OPTIONS);
};

const cooldownMsForAttempts = (attempts: number): number => {
  if (attempts >= 10) return 5 * 60 * 1000;
  if (attempts >= 8) return 2 * 60 * 1000;
  if (attempts >= 5) return 30 * 1000;
  return 0;
};

export const getLockoutRemainingSeconds = async (): Promise<number> => {
  const state = await readLockout();
  const remaining = state.lockedUntil - Date.now();
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
};

export const getLockConfig = async (): Promise<SecureLockConfig> => {
  if (Platform.OS === 'web') return { enabled: false, biometric: false };
  try {
    const [raw, pinRecord] = await Promise.all([
      SecureStore.getItemAsync(LOCK_CONFIG_KEY, SECURE_OPTIONS),
      readStoredPinRecord(),
    ]);
    if (!pinRecord) return { enabled: false, biometric: false };
    if (!raw) {
      return { enabled: true, biometric: false };
    }
    const parsed = JSON.parse(raw) as Partial<SecureLockConfig>;
    return {
      enabled: parsed.enabled !== false,
      biometric: parsed.biometric === true,
    };
  } catch {
    return { enabled: true, biometric: false };
  }
};

export const setLockConfig = async (config: SecureLockConfig): Promise<void> => {
  assertSecurePlatform();
  await SecureStore.setItemAsync(LOCK_CONFIG_KEY, JSON.stringify(config), SECURE_OPTIONS);
};

export const hasStoredPin = async (): Promise<boolean> => {
  if (Platform.OS === 'web') return false;
  try {
    return Boolean(await readStoredPinRecord());
  } catch {
    return false;
  }
};

export const savePin = async (pin: string): Promise<void> => {
  assertSecurePlatform();
  if (!/^\d{4}$/.test(pin)) {
    throw new Error('El PIN debe tener exactamente 4 dígitos.');
  }
  const record = await createSaltedPinRecord(pin);
  await SecureStore.setItemAsync(PIN_SECRET_KEY, record, SECURE_OPTIONS);
  await AsyncStorage.removeItem(PIN_SECRET_KEY).catch(() => undefined);
  await writeLockout({ attempts: 0, lockedUntil: 0 });
};

export const clearPin = async (): Promise<void> => {
  if (Platform.OS === 'web') return;
  await Promise.all([
    SecureStore.deleteItemAsync(PIN_SECRET_KEY, SECURE_OPTIONS),
    SecureStore.deleteItemAsync(LOCK_CONFIG_KEY, SECURE_OPTIONS),
    SecureStore.deleteItemAsync(LOCKOUT_KEY, SECURE_OPTIONS),
    AsyncStorage.removeItem(PIN_SECRET_KEY).catch(() => undefined),
  ]);
};

export const verifyPin = async (pin: string): Promise<VerifyPinResult> => {
  if (!/^\d{4}$/.test(pin)) {
    return { status: 'invalid', attemptsRemaining: 0 };
  }
  try {
    const lockout = await readLockout();
    const now = Date.now();
    if (lockout.lockedUntil > now) {
      return {
        status: 'locked_out',
        retryAfterSeconds: Math.ceil((lockout.lockedUntil - now) / 1000),
      };
    }

    const stored = await readStoredPinRecord();
    if (!stored) {
      return { status: 'error', message: 'No se encontró un PIN configurado en el almacén seguro.' };
    }

    let matched = false;
    let needsUpgrade = false;

    if (stored.startsWith(`${KDF_PREFIX}:`)) {
      const parts = stored.split(':');
      if (parts.length === 4) {
        const [, saltHex, iterRaw, expectedHash] = parts;
        const iterations = Number.parseInt(iterRaw, 10);
        if (saltHex && expectedHash && Number.isFinite(iterations) && iterations > 0) {
          const candidate = await derivePinHash(pin, saltHex, iterations);
          matched = timingSafeEqual(candidate, expectedHash);
        }
      }
    } else {
      const legacyCandidate = await legacyHashPin(pin);
      matched = timingSafeEqual(legacyCandidate, stored);
      needsUpgrade = matched;
    }

    if (matched) {
      await writeLockout({ attempts: 0, lockedUntil: 0 });
      if (needsUpgrade) {
        const upgraded = await createSaltedPinRecord(pin);
        await SecureStore.setItemAsync(PIN_SECRET_KEY, upgraded, SECURE_OPTIONS);
      }
      return { status: 'ok' };
    }

    const nextAttempts = lockout.attempts + 1;
    const cooldownMs = cooldownMsForAttempts(nextAttempts);
    await writeLockout({
      attempts: nextAttempts,
      lockedUntil: cooldownMs > 0 ? now + cooldownMs : 0,
    });

    if (cooldownMs > 0) {
      return { status: 'locked_out', retryAfterSeconds: Math.ceil(cooldownMs / 1000) };
    }
    return { status: 'invalid', attemptsRemaining: Math.max(5 - nextAttempts, 0) };
  } catch {
    return { status: 'error', message: 'No fue posible verificar el PIN de forma segura.' };
  }
};

export const biometricAvailability = async (): Promise<boolean> => {
  if (Platform.OS === 'web') return false;
  try {
    const [hardware, enrolled] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
    ]);
    return hardware && enrolled;
  } catch {
    return false;
  }
};

export const cancelBiometricPrompt = async (): Promise<void> => {
  if (Platform.OS === 'web') return;
  try {
    await LocalAuthentication.cancelAuthenticate();
  } catch {
    // Ignorar si no hay ningún prompt activo.
  }
};

const runNativeBiometricPrompt = () =>
  LocalAuthentication.authenticateAsync({
    promptMessage: 'Desbloquea tus finanzas',
    promptSubtitle: 'Usa tu huella o biometría',
    cancelLabel: 'Usar PIN',
    disableDeviceFallback: true,
    biometricsSecurityLevel: 'weak',
    requireConfirmation: false,
  });

export const promptBiometric = async (): Promise<BiometricResult> => {
  if (Platform.OS === 'web') {
    return { status: 'unavailable', message: 'Biometría no disponible en web.' };
  }
  try {
    const available = await biometricAvailability();
    if (!available) {
      return { status: 'unavailable', message: 'Biometría no configurada en este dispositivo.' };
    }

    let result = await runNativeBiometricPrompt();

    // Si quedó una instancia previa detaching en AndroidX BiometricPrompt, cancelar y reintentar una vez.
    if (!result.success && result.error === 'app_cancel') {
      await cancelBiometricPrompt();
      await new Promise<void>((resolve) => setTimeout(resolve, 180));
      result = await runNativeBiometricPrompt();
    }

    if (result.success) return { status: 'success' };

    const code = result.error;
    if (code === 'user_cancel' || code === 'user_fallback' || code === 'system_cancel') {
      return { status: 'cancelled' };
    }
    if (code === 'app_cancel') {
      return { status: 'failed', message: 'El lector biométrico está ocupado. Intenta de nuevo o usa tu PIN.' };
    }
    if (code === 'lockout') {
      return { status: 'lockout', message: 'Biometría bloqueada temporalmente. Usa tu PIN.' };
    }
    if (code === 'not_enrolled' || code === 'not_available' || code === 'passcode_not_set') {
      return { status: 'unavailable', message: 'Biometría no disponible. Usa tu PIN.' };
    }
    return { status: 'failed', message: 'No se pudo validar tu identidad. Intenta de nuevo o usa tu PIN.' };
  } catch {
    return { status: 'failed', message: 'Error al iniciar la autenticación biométrica.' };
  }
};
