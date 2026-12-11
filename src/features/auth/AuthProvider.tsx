import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  User,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  cacheCloudTransactions,
  clearCloudTransactionCache,
  CloudWriteTarget,
  FinanceCloudSnapshot,
  hasCachedCloudTransactions,
  loadCloudRecord,
  loadCloudTransactions,
  saveCloudSnapshotAtomic,
  StoredFinanceSnapshot,
  syncCloudTransactions,
} from '../../backend/cloudSync';
import { firebaseAuth, firebaseDb, isFirebaseConfigured } from '../../backend/firebase';
import { absorbLegacyPositions, sanitizeInvestmentHolding } from '../../domain/investments';
import {
  InvestmentHolding,
  MerchantRule,
  NetWorthSnapshot,
  ReceivableDebt,
  Transaction,
  TransactionTombstone,
} from '../../domain/models';
import { sanitizeMerchantRule } from '../../domain/merchantRules';
import { mergeNetWorthSnapshots, sanitizeNetWorthSnapshot } from '../../domain/netWorthHistory';
import { sanitizeReceivableDebt } from '../../domain/receivables';
import { capDetections, reconcileDetections } from '../../domain/smsParser';
import {
  filterOutDeletedEntities,
  mergeBalancesHidden,
  mergeBudgets,
  mergeReceivables,
  mergeSmsDetections,
  reconcileSharedLedger,
  sanitizeTombstone,
} from '../../domain/syncMerge';
import { mergeSyncedShortCodes } from '../../domain/bankSources';
import { useFinanceStore } from '../../store/useFinanceStore';

export type CloudSyncStatus = 'unknown' | 'checking' | 'synced' | 'out-of-sync' | 'error';

const LAST_CLOUD_UID_KEY = 'expenseapp.lastCloudUid';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  isConfigured: boolean;
  syncStatus: CloudSyncStatus;
  syncError: string | null;
  lastSyncedAt: number | null;
  checkAndSync: () => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  signUpEmail: (email: string, password: string) => Promise<void>;
  signOutCurrent: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  isConfigured: false,
  syncStatus: 'unknown',
  syncError: null,
  lastSyncedAt: null,
  checkAndSync: async () => {},
  signInEmail: async () => {},
  signUpEmail: async () => {},
  signOutCurrent: async () => {},
});

const waitForLocalHydration = () =>
  new Promise<void>((resolve) => {
    if (useFinanceStore.persist.hasHydrated()) {
      resolve();
      return;
    }
    const unsub = useFinanceStore.persist.onFinishHydration(() => {
      unsub();
      resolve();
    });
  });

const mergeById = <T extends { id: string }>(cloudList: T[] | undefined, localList: T[]): T[] => {
  const safeCloud = Array.isArray(cloudList) ? cloudList : [];
  const map = new Map<string, T>();
  for (const item of safeCloud) {
    if (item && typeof item.id === 'string') map.set(item.id, item);
  }
  for (const item of localList) {
    if (item && typeof item.id === 'string' && !map.has(item.id)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
};

const mergeStringLists = (
  cloudList: string[] | undefined,
  localList: string[],
  exclude: string[] = [],
): string[] => {
  const combined = [...(Array.isArray(cloudList) ? cloudList : []), ...localList];
  const unique: string[] = [];
  for (const raw of combined) {
    if (typeof raw !== 'string') continue;
    const item = raw.trim();
    if (!item || exclude.includes(item)) continue;
    if (!unique.some((u) => u.toLowerCase() === item.toLowerCase())) {
      unique.push(item);
    }
  }
  return unique;
};

const extractSnapshot = (): FinanceCloudSnapshot => {
  const state = useFinanceStore.getState();
  return {
    onboardingDone: state.onboardingDone,
    transactionCategories: state.transactionCategories,
    incomeCategories: state.incomeCategories,
    categoryIcons: state.categoryIcons,
    accounts: state.accounts,
    receivables: state.receivables,
    holdings: state.holdings,
    budgets: state.budgets,
    goals: state.goals,
    cards: state.cards,
    smsDetections: state.smsDetections,
    merchantRules: state.merchantRules,
    transactionTombstones: state.transactionTombstones,
    netWorthSnapshots: state.netWorthSnapshots,
    settings: state.settings,
  };
};

const legacyTransactions = (snapshot: StoredFinanceSnapshot | null): Transaction[] => {
  if (!snapshot || !Array.isArray(snapshot.transactions)) return [];
  return snapshot.transactions.filter((item) => item && typeof item.id === 'string');
};

const profileOf = (snapshot: StoredFinanceSnapshot): FinanceCloudSnapshot => {
  const profile = { ...snapshot };
  delete profile.transactions;
  return profile;
};

const sortValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, sortValue(entry)]),
    );
  }
  return value;
};

const sortById = <T extends { id: string }>(list: T[] | undefined): T[] =>
  [...(Array.isArray(list) ? list : [])]
    .filter((item) => item && typeof item.id === 'string')
    .sort((left, right) => left.id.localeCompare(right.id));

const normalizeSettingsForCompare = (settings: FinanceCloudSnapshot['settings']) => ({
  ...settings,
  // Exclusivos del dispositivo: nunca disparan ni invalidan igualdad contra Firestore.
  appLockEnabled: false,
  appLockBiometric: false,
});

const snapshotsMatch = (cloud: StoredFinanceSnapshot | null, local: FinanceCloudSnapshot): boolean => {
  if (!cloud) return false;
  const normalize = (snapshot: FinanceCloudSnapshot) =>
    sortValue({
      ...snapshot,
      settings: normalizeSettingsForCompare(snapshot.settings),
      accounts: sortById(snapshot.accounts),
      receivables: sortById(snapshot.receivables).map((debt) => ({
        ...debt,
        payments: sortById(debt.payments ?? []),
      })),
      holdings: sortById(snapshot.holdings),
      budgets: sortById(snapshot.budgets),
      goals: sortById(snapshot.goals),
      cards: sortById(snapshot.cards),
      smsDetections: sortById(snapshot.smsDetections),
      merchantRules: sortById(snapshot.merchantRules),
      transactionTombstones: sortById(snapshot.transactionTombstones),
      netWorthSnapshots: [...(Array.isArray(snapshot.netWorthSnapshots) ? snapshot.netWorthSnapshots : [])]
        .filter((item): item is NetWorthSnapshot => Boolean(item && typeof item.monthKey === 'string'))
        .sort((left, right) => left.monthKey.localeCompare(right.monthKey)),
      transactionCategories: [...(snapshot.transactionCategories ?? [])].sort((a, b) => a.localeCompare(b)),
      incomeCategories: [...(snapshot.incomeCategories ?? [])].sort((a, b) => a.localeCompare(b)),
    });
  return JSON.stringify(normalize(profileOf(cloud))) === JSON.stringify(normalize(local));
};

const transactionsMatch = (cloud: Transaction[], local: Transaction[]): boolean =>
  JSON.stringify(sortValue(sortById(cloud))) === JSON.stringify(sortValue(sortById(local)));

const syncErrorMessage = (error: unknown): string => {
  const code =
    error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
  const raw = error instanceof Error ? error.message : '';
  if (raw.includes("Database '(default)' not found") || code === 'not-found') {
    return 'Firestore no tiene la base (default). Créala en Firebase y vuelve a intentar.';
  }
  const target =
    error && typeof error === 'object' && 'cloudTarget' in error
      ? (error as { cloudTarget?: CloudWriteTarget }).cloudTarget
      : undefined;
  if (code === 'invalid-transaction' && target?.kind === 'transaction') {
    return `El movimiento ${target.label} tiene un dato inválido (${target.field}). Edítalo o bórralo y vuelve a sincronizar.`;
  }
  if (code === 'permission-denied') {
    if (target?.kind === 'profile') {
      return 'La nube rechazó tus cuentas y ajustes. Revisa que las reglas de Firestore publicadas sean las del proyecto.';
    }
    if (target?.kind === 'transaction') {
      return `La nube rechazó el movimiento ${target.label}. Los demás se guardaron. Revisa que las reglas de Firestore publicadas sean las del proyecto.`;
    }
    return 'La nube rechazó el acceso. Revisa las reglas de Firestore.';
  }
  if (raw.includes('Unsupported field value: undefined') || code === 'invalid-argument') {
    return 'Hay un dato vacío o fuera de límite que la nube no acepta. Vuelve a intentar.';
  }
  if (code === 'unavailable' || code === 'auth/network-request-failed' || raw.includes('network')) {
    return 'Sin conexión. Se reintentará automáticamente al volver a tener red.';
  }
  return 'No se pudo sincronizar con la nube.';
};

const cleanRules = (rules: MerchantRule[] | undefined): MerchantRule[] =>
  (Array.isArray(rules) ? rules : [])
    .map((item) => sanitizeMerchantRule(item))
    .filter((item): item is MerchantRule => item != null);

const cleanTombstones = (tombstones: TransactionTombstone[] | undefined): TransactionTombstone[] =>
  (Array.isArray(tombstones) ? tombstones : [])
    .map((item) => sanitizeTombstone(item))
    .filter((item): item is TransactionTombstone => item != null);

const buildMergedState = (
  current: ReturnType<typeof useFinanceStore.getState>,
  cloud: StoredFinanceSnapshot | null,
  transactions: Transaction[],
) => {
  const ledger = reconcileSharedLedger({
    localTransactions: current.transactions,
    remoteTransactions: transactions,
    localTombstones: current.transactionTombstones,
    remoteTombstones: cleanTombstones(cloud?.transactionTombstones),
    localAccounts: current.accounts,
    remoteAccounts: Array.isArray(cloud?.accounts) ? cloud.accounts : null,
    localRules: current.merchantRules,
    remoteRules: cleanRules(cloud?.merchantRules),
  });
  const mergedExpenseCategories = mergeStringLists(cloud?.transactionCategories, current.transactionCategories, [
    'Salario',
  ]);
  const mergedIncomeCategories = mergeStringLists(cloud?.incomeCategories, current.incomeCategories);
  const portfolio = absorbLegacyPositions(
    ledger.accounts,
    filterOutDeletedEntities(
      mergeById(
        Array.isArray(cloud?.holdings)
          ? cloud.holdings
              .map((item) => sanitizeInvestmentHolding(item))
              .filter((item): item is InvestmentHolding => item != null)
          : [],
        current.holdings ?? [],
      ),
      'holding',
      ledger.transactionTombstones,
    ),
  );
  const receivables = filterOutDeletedEntities(
    mergeReceivables(
      Array.isArray(cloud?.receivables)
        ? cloud.receivables
            .map((item) => sanitizeReceivableDebt(item))
            .filter((item): item is ReceivableDebt => item != null)
        : [],
      current.receivables ?? [],
    ),
    'debt',
    ledger.transactionTombstones,
  );

  return {
    onboardingDone: Boolean(cloud?.onboardingDone || current.onboardingDone),
    transactions: ledger.transactions,
    transactionTombstones: ledger.transactionTombstones,
    merchantRules: ledger.merchantRules,
    netWorthSnapshots: mergeNetWorthSnapshots(
      current.netWorthSnapshots ?? [],
      Array.isArray(cloud?.netWorthSnapshots)
        ? cloud.netWorthSnapshots
            .map((item) => sanitizeNetWorthSnapshot(item))
            .filter((item): item is NetWorthSnapshot => item != null)
        : [],
    ),
    transactionCategories:
      mergedExpenseCategories.length > 0 ? mergedExpenseCategories : current.transactionCategories,
    incomeCategories: mergedIncomeCategories.length > 0 ? mergedIncomeCategories : current.incomeCategories,
    categoryIcons: {
      ...current.categoryIcons,
      ...(cloud?.categoryIcons ?? {}),
    },
    accounts: portfolio.accounts,
    holdings: portfolio.holdings,
    receivables,
    budgets: filterOutDeletedEntities(
      mergeBudgets(cloud?.budgets, current.budgets),
      'budget',
      ledger.transactionTombstones,
    ),
    goals: filterOutDeletedEntities(
      mergeById(cloud?.goals, current.goals),
      'goal',
      ledger.transactionTombstones,
    ),
    cards: filterOutDeletedEntities(
      mergeById(cloud?.cards, current.cards),
      'card',
      ledger.transactionTombstones,
    ),
    smsDetections: capDetections(
      reconcileDetections(
        mergeSmsDetections(cloud?.smsDetections, current.smsDetections, ledger.transactionTombstones),
        ledger.transactions,
      ),
    ),
    settings: (() => {
      const shortCodes = mergeSyncedShortCodes(
        current.settings.bankSmsShortCodes,
        current.settings.bankSmsShortCodesUpdatedAt,
        cloud?.settings?.bankSmsShortCodes,
        cloud?.settings?.bankSmsShortCodesUpdatedAt,
      );
      const visibility = mergeBalancesHidden(
        current.settings.balancesHidden,
        current.settings.balancesHiddenUpdatedAt,
        cloud?.settings?.balancesHidden,
        cloud?.settings?.balancesHiddenUpdatedAt,
      );
      return {
        ...current.settings,
        ...(cloud?.settings ?? {}),
        bankSmsShortCodes: shortCodes.codes,
        bankSmsShortCodesUpdatedAt: shortCodes.updatedAt,
        balancesHidden: visibility.hidden,
        balancesHiddenUpdatedAt: visibility.updatedAt,
        // El bloqueo por PIN/biometría pertenece exclusivamente a este dispositivo (SecureStore).
        appLockEnabled: current.settings.appLockEnabled,
        appLockBiometric: current.settings.appLockBiometric,
      };
    })(),
  };
};

const applyCloudMerge = (cloud: StoredFinanceSnapshot | null, transactions: Transaction[]) => {
  const merged = buildMergedState(useFinanceStore.getState(), cloud, transactions);
  useFinanceStore.setState(merged);
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>('unknown');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const mountedRef = useRef(true);
  const authGenRef = useRef(0);
  const syncPausedRef = useRef(false);
  const silentRef = useRef(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncGenRef = useRef(0);
  const syncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const userRef = useRef<User | null>(null);
  const syncStatusRef = useRef<CloudSyncStatus>('unknown');

  userRef.current = user;
  syncStatusRef.current = syncStatus;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, []);

  const markSynced = useCallback((at: number) => {
    if (!mountedRef.current) return;
    setSyncStatus('synced');
    setSyncError(null);
    setLastSyncedAt(at);
  }, []);

  const markSyncError = useCallback((error: unknown) => {
    if (!mountedRef.current) return;
    setSyncStatus('error');
    setSyncError(syncErrorMessage(error));
  }, []);

  /** Serializa todas las operaciones de nube para eliminar condiciones de carrera entre escrituras. */
  const enqueueSync = useCallback((task: () => Promise<void>): Promise<void> => {
    const next = syncQueueRef.current.then(task, task);
    syncQueueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  const persistCloud = useCallback(
    async (uid: string, options?: { skipRemoteFetch?: boolean }) => {
      let remoteTransactions: Transaction[] | null = null;
      if (!options?.skipRemoteFetch || !hasCachedCloudTransactions(uid)) {
        remoteTransactions = await loadCloudTransactions(uid);
        cacheCloudTransactions(uid, remoteTransactions);
      }

      const committedSnapshot = await saveCloudSnapshotAtomic(uid, (remoteSnapshot) => {
        const current = useFinanceStore.getState();
        if (!remoteSnapshot && !remoteTransactions) {
          return extractSnapshot();
        }
        const merged = buildMergedState(
          current,
          remoteSnapshot,
          mergeById(remoteTransactions ?? current.transactions, legacyTransactions(remoteSnapshot)),
        );
        return {
          onboardingDone: merged.onboardingDone,
          transactionCategories: merged.transactionCategories,
          incomeCategories: merged.incomeCategories,
          categoryIcons: merged.categoryIcons,
          accounts: merged.accounts,
          receivables: merged.receivables,
          holdings: merged.holdings,
          budgets: merged.budgets,
          goals: merged.goals,
          cards: merged.cards,
          smsDetections: merged.smsDetections,
          merchantRules: merged.merchantRules,
          transactionTombstones: merged.transactionTombstones,
          settings: merged.settings,
        };
      });

      if (committedSnapshot) {
        const current = useFinanceStore.getState();
        const remoteTxList = remoteTransactions ?? current.transactions;
        const ledger = reconcileSharedLedger({
          localTransactions: current.transactions,
          remoteTransactions: remoteTxList,
          localTombstones: current.transactionTombstones,
          remoteTombstones: cleanTombstones(committedSnapshot.transactionTombstones),
          localAccounts: current.accounts,
          remoteAccounts: committedSnapshot.accounts,
          localRules: current.merchantRules,
          remoteRules: cleanRules(committedSnapshot.merchantRules),
        });
        silentRef.current = true;
        try {
          useFinanceStore.setState({
            transactions: ledger.transactions,
            transactionTombstones: ledger.transactionTombstones,
            accounts: ledger.accounts,
            merchantRules: ledger.merchantRules,
          });
        } finally {
          silentRef.current = false;
        }
      }

      const latest = useFinanceStore.getState();
      await syncCloudTransactions(uid, latest.transactions, latest.transactionTombstones);
    },
    [],
  );

  const scheduleDebouncedSync = useCallback(
    (uid: string, gen: number) => {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      syncTimerRef.current = setTimeout(() => {
        if (syncPausedRef.current || syncGenRef.current !== gen || userRef.current?.uid !== uid) return;
        void enqueueSync(async () => {
          if (syncPausedRef.current || userRef.current?.uid !== uid) return;
          try {
            await persistCloud(uid, { skipRemoteFetch: true });
            if (syncGenRef.current === gen && userRef.current?.uid === uid) {
              markSynced(Date.now());
            }
          } catch (error) {
            if (syncGenRef.current === gen && userRef.current?.uid === uid) {
              markSyncError(error);
            }
          }
        });
      }, 900);
    },
    [enqueueSync, markSyncError, markSynced, persistCloud],
  );

  const checkAndSync = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser) {
      setSyncStatus('error');
      setSyncError('Inicia sesión para sincronizar tus finanzas.');
      return;
    }
    if (!firebaseDb) {
      setSyncStatus('error');
      setSyncError('La nube no está configurada en esta compilación.');
      return;
    }

    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    const uid = currentUser.uid;

    await enqueueSync(async () => {
      if (!mountedRef.current || userRef.current?.uid !== uid) return;
      const startGen = syncGenRef.current;
      syncPausedRef.current = true;
      setSyncStatus('checking');
      setSyncError(null);
      try {
        await waitForLocalHydration();
        const [record, remoteTransactions] = await Promise.all([
          loadCloudRecord(uid),
          loadCloudTransactions(uid),
        ]);
        if (!mountedRef.current || userRef.current?.uid !== uid) return;

        cacheCloudTransactions(uid, remoteTransactions);
        const cloudTransactions = mergeById(remoteTransactions, legacyTransactions(record?.snapshot ?? null));
        const localTransactions = useFinanceStore.getState().transactions;
        const legacyEmbedded = Array.isArray(record?.snapshot?.transactions);

        if (
          record?.snapshot &&
          !legacyEmbedded &&
          snapshotsMatch(record.snapshot, extractSnapshot()) &&
          transactionsMatch(cloudTransactions, localTransactions)
        ) {
          markSynced(record.updatedAtMs ?? Date.now());
          return;
        }

        silentRef.current = true;
        try {
          applyCloudMerge(record?.snapshot ?? null, cloudTransactions);
        } finally {
          silentRef.current = false;
        }

        await persistCloud(uid, { skipRemoteFetch: true });
        if (syncGenRef.current === startGen && userRef.current?.uid === uid) {
          markSynced(Date.now());
        }
      } catch (error) {
        if (userRef.current?.uid === uid) markSyncError(error);
      } finally {
        syncPausedRef.current = false;
        if (syncGenRef.current !== startGen && userRef.current?.uid === uid) {
          setSyncStatus((current) => (current === 'error' ? current : 'out-of-sync'));
          scheduleDebouncedSync(uid, syncGenRef.current);
        }
      }
    });
  }, [enqueueSync, markSyncError, markSynced, persistCloud, scheduleDebouncedSync]);

  useEffect(() => {
    if (!isFirebaseConfigured || !firebaseAuth) {
      setLoading(false);
      return;
    }

    const unsub = onAuthStateChanged(firebaseAuth, (nextUser) => {
      const authGen = ++authGenRef.current;
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      setUser(nextUser);

      if (!nextUser) {
        clearCloudTransactionCache();
        setSyncStatus('unknown');
        setSyncError(null);
        setLastSyncedAt(null);
        setLoading(false);
        return;
      }

      const uid = nextUser.uid;
      void enqueueSync(async () => {
        if (!mountedRef.current || authGenRef.current !== authGen) return;
        syncPausedRef.current = true;
        setSyncStatus('checking');
        setSyncError(null);
        try {
          await waitForLocalHydration();
          // Evita contaminación cruzada si inició sesión un usuario distinto en el mismo dispositivo.
          const previousUid = await AsyncStorage.getItem(LAST_CLOUD_UID_KEY).catch(() => null);
          if (previousUid && previousUid !== uid) {
            silentRef.current = true;
            try {
              useFinanceStore.getState().resetLocalDataForAccountSwitch();
            } finally {
              silentRef.current = false;
            }
            clearCloudTransactionCache();
          }
          await AsyncStorage.setItem(LAST_CLOUD_UID_KEY, uid).catch(() => undefined);
        } finally {
          if (mountedRef.current && authGenRef.current === authGen) {
            setLoading(false);
          }
        }

        if (!mountedRef.current || authGenRef.current !== authGen) {
          syncPausedRef.current = false;
          return;
        }

        try {
          const [record, remoteTransactions] = await Promise.all([
            loadCloudRecord(uid),
            loadCloudTransactions(uid),
          ]);
          if (!mountedRef.current || authGenRef.current !== authGen) return;

          cacheCloudTransactions(uid, remoteTransactions);
          const cloudTransactions = mergeById(remoteTransactions, legacyTransactions(record?.snapshot ?? null));
          if (record?.snapshot || cloudTransactions.length > 0) {
            silentRef.current = true;
            try {
              applyCloudMerge(record?.snapshot ?? null, cloudTransactions);
            } finally {
              silentRef.current = false;
            }
          }
          await persistCloud(uid, { skipRemoteFetch: true });
          if (authGenRef.current === authGen) {
            markSynced(Date.now());
          }
        } catch (error) {
          if (authGenRef.current === authGen) markSyncError(error);
        } finally {
          syncPausedRef.current = false;
        }
      });
    });

    return () => {
      authGenRef.current += 1;
      unsub();
    };
  }, [enqueueSync, markSyncError, markSynced, persistCloud]);

  useEffect(() => {
    if (!isFirebaseConfigured || !user) return;
    const uid = user.uid;
    const unsub = useFinanceStore.subscribe(() => {
      if (silentRef.current) return;
      syncGenRef.current += 1;
      if (syncPausedRef.current) return;
      const gen = syncGenRef.current;
      setSyncStatus('out-of-sync');
      setSyncError(null);
      scheduleDebouncedSync(uid, gen);
    });
    return () => {
      unsub();
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, [scheduleDebouncedSync, user]);

  // Reintenta sincronización automáticamente al volver a foreground tras fallo offline.
  useEffect(() => {
    if (!isFirebaseConfigured || !user) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (
        state === 'active' &&
        (syncStatusRef.current === 'error' || syncStatusRef.current === 'out-of-sync')
      ) {
        void checkAndSync();
      }
    });
    return () => sub.remove();
  }, [checkAndSync, user]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      isConfigured: isFirebaseConfigured,
      syncStatus,
      syncError,
      lastSyncedAt,
      checkAndSync,
      signInEmail: async (email, password) => {
        if (!firebaseAuth) throw new Error('auth/not-configured');
        await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
      },
      signUpEmail: async (email, password) => {
        if (!firebaseAuth) throw new Error('auth/not-configured');
        await createUserWithEmailAndPassword(firebaseAuth, email.trim(), password);
      },
      signOutCurrent: async () => {
        if (!firebaseAuth) return;
        if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
        authGenRef.current += 1;
        clearCloudTransactionCache();
        await signOut(firebaseAuth);
      },
    }),
    [checkAndSync, lastSyncedAt, loading, syncError, syncStatus, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
