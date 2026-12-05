import { initializeApp } from 'firebase/app';
import * as FirebaseAuth from 'firebase/auth';
import type { Auth, Persistence } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

interface ReactNativeAuthStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

const SECURE_CHUNK_SIZE = 1800;
const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/**
 * Convierte claves de Firebase (que incluyen `:`, `[`, `]`) en identificadores
 * válidos para expo-secure-store (`[A-Za-z0-9._-]`).
 */
const toSecureKey = async (rawKey: string): Promise<string> => {
  const digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    rawKey,
  );
  return `fb_auth_${digest.slice(0, 40)}`;
};

/**
 * Persistencia cifrada sobre Keystore/Keychain con fragmentación automática
 * para payloads de Firebase Auth que superan el límite de 2048 bytes por clave.
 */
const secureAuthStorage: ReactNativeAuthStorage = {
  async getItem(key: string): Promise<string | null> {
    const base = await toSecureKey(key);
    const countRaw = await SecureStore.getItemAsync(`${base}.n`, SECURE_OPTIONS);
    if (!countRaw) return null;
    const count = Number.parseInt(countRaw, 10);
    if (!Number.isFinite(count) || count <= 0 || count > 64) return null;

    const parts: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const chunk = await SecureStore.getItemAsync(`${base}.${i}`, SECURE_OPTIONS);
      if (chunk == null) return null;
      parts.push(chunk);
    }
    return parts.join('');
  },

  async setItem(key: string, value: string): Promise<void> {
    const base = await toSecureKey(key);
    const prevCountRaw = await SecureStore.getItemAsync(`${base}.n`, SECURE_OPTIONS);
    const prevCount = prevCountRaw ? Number.parseInt(prevCountRaw, 10) : 0;

    const chunks: string[] = [];
    for (let offset = 0; offset < value.length; offset += SECURE_CHUNK_SIZE) {
      chunks.push(value.slice(offset, offset + SECURE_CHUNK_SIZE));
    }
    if (chunks.length === 0) chunks.push('');

    for (let i = 0; i < chunks.length; i += 1) {
      await SecureStore.setItemAsync(`${base}.${i}`, chunks[i], SECURE_OPTIONS);
    }
    await SecureStore.setItemAsync(`${base}.n`, String(chunks.length), SECURE_OPTIONS);

    if (Number.isFinite(prevCount) && prevCount > chunks.length) {
      for (let i = chunks.length; i < prevCount; i += 1) {
        await SecureStore.deleteItemAsync(`${base}.${i}`, SECURE_OPTIONS);
      }
    }
  },

  async removeItem(key: string): Promise<void> {
    const base = await toSecureKey(key);
    const countRaw = await SecureStore.getItemAsync(`${base}.n`, SECURE_OPTIONS);
    const count = countRaw ? Number.parseInt(countRaw, 10) : 0;
    await SecureStore.deleteItemAsync(`${base}.n`, SECURE_OPTIONS);
    if (Number.isFinite(count) && count > 0 && count <= 64) {
      for (let i = 0; i < count; i += 1) {
        await SecureStore.deleteItemAsync(`${base}.${i}`, SECURE_OPTIONS);
      }
    }
  },
};

type ReactNativePersistenceFactory = (storage: ReactNativeAuthStorage) => Persistence;

const resolveReactNativePersistence = (): ReactNativePersistenceFactory | null => {
  if (Platform.OS === 'web') return null;
  if (!('getReactNativePersistence' in FirebaseAuth)) return null;
  const candidate = (
    FirebaseAuth as Record<string, unknown>
  ).getReactNativePersistence;
  return typeof candidate === 'function'
    ? (candidate as ReactNativePersistenceFactory)
    : null;
};

const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.storageBucket &&
    firebaseConfig.messagingSenderId &&
    firebaseConfig.appId,
);

const app = isFirebaseConfigured ? initializeApp(firebaseConfig) : null;

function createAuth(firebaseApp: NonNullable<typeof app>): Auth {
  const getRnPersistence = resolveReactNativePersistence();
  if (!getRnPersistence) {
    return FirebaseAuth.getAuth(firebaseApp);
  }
  try {
    return FirebaseAuth.initializeAuth(firebaseApp, {
      persistence: getRnPersistence(secureAuthStorage),
    });
  } catch {
    return FirebaseAuth.getAuth(firebaseApp);
  }
}

export const firebaseAuth = app ? createAuth(app) : null;
export const firebaseDb = app ? getFirestore(app) : null;
