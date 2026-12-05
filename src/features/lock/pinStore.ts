import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';

const SECRET_KEY = 'expenseapp.appLock.pinHash';

let secureAvailable: boolean | null = null;

const readSecret = async (): Promise<string | null> => {
  if (secureAvailable !== false) {
    try {
      const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
      const value = await SecureStore.getItemAsync(SECRET_KEY);
      secureAvailable = true;
      return value;
    } catch {
      secureAvailable = false;
    }
  }
  return AsyncStorage.getItem(SECRET_KEY);
};

const writeSecret = async (value: string | null): Promise<void> => {
  if (secureAvailable !== false) {
    try {
      const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
      if (value == null) await SecureStore.deleteItemAsync(SECRET_KEY);
      else await SecureStore.setItemAsync(SECRET_KEY, value);
      secureAvailable = true;
      await AsyncStorage.removeItem(SECRET_KEY);
      return;
    } catch {
      secureAvailable = false;
    }
  }
  if (value == null) await AsyncStorage.removeItem(SECRET_KEY);
  else await AsyncStorage.setItem(SECRET_KEY, value);
};

const hashPin = (pin: string) =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `expenseapp:${pin}`);

export const hasStoredPin = async (): Promise<boolean> => Boolean(await readSecret());

export const savePin = async (pin: string): Promise<void> => {
  await writeSecret(await hashPin(pin));
};

export const clearPin = async (): Promise<void> => {
  await writeSecret(null);
};

export const verifyPin = async (pin: string): Promise<boolean> => {
  const stored = await readSecret();
  if (!stored) return false;
  return (await hashPin(pin)) === stored;
};

export const biometricAvailability = async (): Promise<boolean> => {
  try {
    const LocalAuthentication = require('expo-local-authentication') as typeof import('expo-local-authentication');
    const hardware = await LocalAuthentication.hasHardwareAsync();
    const enrolled = await LocalAuthentication.isEnrolledAsync();
    return hardware && enrolled;
  } catch {
    return false;
  }
};

export const promptBiometric = async (): Promise<boolean> => {
  try {
    const LocalAuthentication = require('expo-local-authentication') as typeof import('expo-local-authentication');
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Desbloquea tus finanzas',
      cancelLabel: 'Usar PIN',
      disableDeviceFallback: true,
    });
    return result.success;
  } catch {
    return false;
  }
};
