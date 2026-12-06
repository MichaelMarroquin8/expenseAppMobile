import {
  collection,
  deleteDoc,
  doc,
  type Firestore,
  getDoc,
  getDocs,
  runTransaction,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { firebaseDb } from './firebase';
import type {
  AppSettings,
  Budget,
  EntryType,
  FinanceAccount,
  InvestmentHolding,
  MerchantRule,
  NetWorthSnapshot,
  PaymentCard,
  ReceivableDebt,
  SavingsGoal,
  SmsDetection,
  Transaction,
  TransactionTombstone,
} from '../domain/models';

export interface FinanceCloudSnapshot {
  onboardingDone: boolean;
  transactionCategories: string[];
  incomeCategories?: string[];
  categoryIcons: Record<string, string>;
  accounts: FinanceAccount[];
  /** Desglose de cuentas por cobrar. Ausente en documentos anteriores a esta versión. */
  receivables?: ReceivableDebt[];
  /** Acciones dentro de cuentas de inversión. Ausente en documentos anteriores a esta versión. */
  holdings?: InvestmentHolding[];
  budgets: Budget[];
  goals: SavingsGoal[];
  cards: PaymentCard[];
  smsDetections: SmsDetection[];
  /** Reglas aprendidas de comercio. Ausente en documentos anteriores. */
  merchantRules?: MerchantRule[];
  /** Borrados que el otro teléfono no debe volver a crear. */
  transactionTombstones?: TransactionTombstone[];
  /** Snapshots mensuales del patrimonio neto. */
  netWorthSnapshots?: NetWorthSnapshot[];
  settings: AppSettings;
}

/** Documento antiguo: los movimientos vivían dentro del snapshot. */
export type StoredFinanceSnapshot = FinanceCloudSnapshot & {
  transactions?: Transaction[];
};

export interface CloudSnapshotRecord {
  snapshot: StoredFinanceSnapshot | null;
  updatedAtMs: number | null;
}

/** Qué escritura falló, para poder decirle al usuario qué dato rechazó la nube. */
export type CloudWriteTarget =
  | { kind: 'profile'; field?: string }
  | { kind: 'transaction'; label: string; field?: string };

const VALID_ENTRY_TYPES: ReadonlySet<string> = new Set<EntryType>([
  'income',
  'expense',
  'transfer',
  'card_payment',
]);
const VALID_PAYMENT_METHODS: ReadonlySet<string> = new Set(['cash', 'transfer', 'card', 'wallet']);
const VALID_SOURCES: ReadonlySet<string> = new Set(['manual', 'sms', 'notification']);
const VALID_RECURRING_RULES: ReadonlySet<string> = new Set(['daily', 'weekly', 'monthly']);

const getDb = (): Firestore | null => firebaseDb;
const getSnapshotRef = (db: Firestore, uid: string) => doc(db, 'users', uid, 'finance', 'main');
const transactionsCollection = (db: Firestore, uid: string) => collection(db, 'users', uid, 'transactions');
const transactionDoc = (db: Firestore, uid: string, id: string) => doc(db, 'users', uid, 'transactions', id);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isStringUpTo = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;

const isSafeTransactionId = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.length <= 700 && !id.includes('/');

const readUpdatedAtMs = (value: unknown): number | null => {
  if (isRecord(value) && typeof value.toMillis === 'function') {
    const millis = (value.toMillis as () => unknown)();
    return isFiniteNumber(millis) ? millis : null;
  }
  return null;
};

const omitUndefined = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(omitUndefined);
  if (isRecord(value)) {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue;
      output[key] = omitUndefined(entry);
    }
    return output;
  }
  return value;
};

const withTarget = (error: unknown, target: CloudWriteTarget): unknown => {
  if (error && typeof error === 'object') {
    (error as { cloudTarget?: CloudWriteTarget }).cloudTarget = target;
  }
  return error;
};

/** Sanitiza documentos crudos de Firestore para evitar crashes si un campo remoto viene corrupto. */
const sanitizeRemoteTransaction = (raw: unknown, fallbackId: string): Transaction | null => {
  if (!isRecord(raw)) return null;
  const id = isSafeTransactionId(raw.id) ? raw.id : isSafeTransactionId(fallbackId) ? fallbackId : null;
  if (!id) return null;
  if (typeof raw.type !== 'string' || !VALID_ENTRY_TYPES.has(raw.type)) return null;
  if (!isFiniteNumber(raw.amount)) return null;

  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 20)
    : [];

  const tx: Transaction = {
    id,
    type: raw.type as EntryType,
    amount: raw.amount,
    currency: isStringUpTo(raw.currency, 4) && raw.currency.length >= 3 ? raw.currency : 'COP',
    category: isStringUpTo(raw.category, 80) && raw.category.length > 0 ? raw.category : 'Otros',
    tags,
    paymentMethod:
      typeof raw.paymentMethod === 'string' && VALID_PAYMENT_METHODS.has(raw.paymentMethod)
        ? (raw.paymentMethod as Transaction['paymentMethod'])
        : 'cash',
    merchant: isStringUpTo(raw.merchant, 200) ? raw.merchant : '',
    occurredAt:
      isStringUpTo(raw.occurredAt, 40) && raw.occurredAt.length > 0
        ? raw.occurredAt
        : new Date().toISOString(),
    recurring: typeof raw.recurring === 'boolean' ? raw.recurring : false,
    source:
      typeof raw.source === 'string' && VALID_SOURCES.has(raw.source)
        ? (raw.source as Transaction['source'])
        : 'manual',
  };

  if (isFiniteNumber(raw.originalAmount)) tx.originalAmount = raw.originalAmount;
  if (isStringUpTo(raw.originalCurrency, 4) && raw.originalCurrency.length >= 3) {
    tx.originalCurrency = raw.originalCurrency;
  }
  if (isFiniteNumber(raw.exchangeRate)) tx.exchangeRate = raw.exchangeRate;
  if (isStringUpTo(raw.subcategory, 80)) tx.subcategory = raw.subcategory;
  if (isStringUpTo(raw.note, 2000)) tx.note = raw.note;
  if (isStringUpTo(raw.cardId, 80)) tx.cardId = raw.cardId;
  if (isStringUpTo(raw.accountId, 80)) tx.accountId = raw.accountId;
  if (isStringUpTo(raw.destinationAccountId, 80)) tx.destinationAccountId = raw.destinationAccountId;
  if (isStringUpTo(raw.detectionId, 500)) tx.detectionId = raw.detectionId;
  if (typeof raw.recurringRule === 'string' && VALID_RECURRING_RULES.has(raw.recurringRule)) {
    tx.recurringRule = raw.recurringRule as Transaction['recurringRule'];
  }
  if (typeof raw.recurringPaused === 'boolean') tx.recurringPaused = raw.recurringPaused;
  if (isStringUpTo(raw.recurringSourceId, 80)) tx.recurringSourceId = raw.recurringSourceId;
  if (Array.isArray(raw.generatedPeriods)) {
    tx.generatedPeriods = raw.generatedPeriods.filter((item): item is string => typeof item === 'string');
  }
  if (
    typeof raw.installmentCount === 'number' &&
    Number.isInteger(raw.installmentCount) &&
    raw.installmentCount >= 2 &&
    raw.installmentCount <= 60
  ) {
    tx.installmentCount = raw.installmentCount;
  }
  if (isStringUpTo(raw.updatedAt, 40)) tx.updatedAt = raw.updatedAt;
  return tx;
};

/** Valida límites y estructura contra `isValidFinanceDoc` en firestore.rules antes de escribir. */
const snapshotRuleIssue = (snapshot: FinanceCloudSnapshot): string | null => {
  if ('transactions' in snapshot) return 'transactions';
  if (typeof snapshot.onboardingDone !== 'boolean') return 'onboardingDone';
  if (!Array.isArray(snapshot.transactionCategories) || snapshot.transactionCategories.length > 300) {
    return 'transactionCategories';
  }
  if (snapshot.incomeCategories && snapshot.incomeCategories.length > 300) return 'incomeCategories';
  if (!Array.isArray(snapshot.accounts) || snapshot.accounts.length > 500) return 'accounts';
  if (snapshot.receivables && snapshot.receivables.length > 2000) return 'receivables';
  if (snapshot.holdings && snapshot.holdings.length > 2000) return 'holdings';
  if (!Array.isArray(snapshot.budgets) || snapshot.budgets.length > 2000) return 'budgets';
  if (!Array.isArray(snapshot.goals) || snapshot.goals.length > 500) return 'goals';
  if (!Array.isArray(snapshot.cards) || snapshot.cards.length > 200) return 'cards';
  if (!Array.isArray(snapshot.smsDetections) || snapshot.smsDetections.length > 200) return 'smsDetections';
  if (snapshot.merchantRules && snapshot.merchantRules.length > 200) return 'merchantRules';
  if (snapshot.transactionTombstones && snapshot.transactionTombstones.length > 400) {
    return 'transactionTombstones';
  }
  if (snapshot.netWorthSnapshots && snapshot.netWorthSnapshots.length > 120) {
    return 'netWorthSnapshots';
  }
  return null;
};

/** Refleja `isValidTransaction` de firestore.rules; devuelve el primer campo inválido. */
const transactionRuleIssue = (data: Record<string, unknown>): string | null => {
  if (Object.keys(data).length > 32) return 'demasiados campos';
  if (typeof data.type !== 'string' || !VALID_ENTRY_TYPES.has(data.type)) return 'type';
  if (!isFiniteNumber(data.amount)) return 'amount';
  if (!isStringUpTo(data.currency, 4) || data.currency.length < 3) return 'currency';
  if (!isStringUpTo(data.category, 80) || data.category.length === 0) return 'category';
  if (!Array.isArray(data.tags) || data.tags.length > 20) return 'tags';
  if (typeof data.paymentMethod !== 'string' || !VALID_PAYMENT_METHODS.has(data.paymentMethod)) {
    return 'paymentMethod';
  }
  if (!isStringUpTo(data.merchant, 200)) return 'merchant';
  if (!isStringUpTo(data.occurredAt, 40)) return 'occurredAt';
  if (typeof data.recurring !== 'boolean') return 'recurring';
  if (typeof data.source !== 'string' || !VALID_SOURCES.has(data.source)) return 'source';

  const optionalStrings: Array<[string, number]> = [
    ['note', 2000],
    ['subcategory', 80],
    ['originalCurrency', 4],
    ['cardId', 80],
    ['accountId', 80],
    ['destinationAccountId', 80],
    ['detectionId', 500],
    ['updatedAt', 40],
  ];
  for (const [key, max] of optionalStrings) {
    if (key in data && !isStringUpTo(data[key], max)) return key;
  }
  for (const key of ['originalAmount', 'exchangeRate']) {
    if (key in data && !isFiniteNumber(data[key])) return key;
  }
  if (
    'recurringRule' in data &&
    (typeof data.recurringRule !== 'string' || !VALID_RECURRING_RULES.has(data.recurringRule))
  ) {
    return 'recurringRule';
  }
  if ('recurringPaused' in data && typeof data.recurringPaused !== 'boolean') {
    return 'recurringPaused';
  }
  if (
    'installmentCount' in data &&
    (typeof data.installmentCount !== 'number' ||
      !Number.isInteger(data.installmentCount) ||
      data.installmentCount < 1 ||
      data.installmentCount > 60)
  ) {
    return 'installmentCount';
  }
  return null;
};

export const loadCloudRecord = async (uid: string): Promise<CloudSnapshotRecord | null> => {
  const db = getDb();
  if (!db) return null;
  const snap = await getDoc(getSnapshotRef(db, uid));
  if (!snap.exists()) return { snapshot: null, updatedAtMs: null };
  const data = snap.data();
  return {
    snapshot: isRecord(data?.snapshot) ? (data.snapshot as unknown as StoredFinanceSnapshot) : null,
    updatedAtMs: readUpdatedAtMs(data?.updatedAt),
  };
};

export const loadCloudSnapshot = async (uid: string): Promise<StoredFinanceSnapshot | null> => {
  const record = await loadCloudRecord(uid);
  return record?.snapshot ?? null;
};

/**
 * Guarda `users/{uid}/finance/main` dentro de una transacción Firestore para evitar
 * sobrescrituras silenciosas cuando dos dispositivos sincronizan en paralelo.
 */
export const saveCloudSnapshotAtomic = async (
  uid: string,
  buildNextSnapshot: (remoteSnapshot: StoredFinanceSnapshot | null) => FinanceCloudSnapshot,
): Promise<FinanceCloudSnapshot | null> => {
  const db = getDb();
  if (!db) return null;
  const ref = getSnapshotRef(db, uid);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists() ? snap.data() : null;
      const remoteSnapshot = isRecord(data?.snapshot)
        ? (data.snapshot as unknown as StoredFinanceSnapshot)
        : null;
      const nextSnapshot = buildNextSnapshot(remoteSnapshot);
      const issue = snapshotRuleIssue(nextSnapshot);
      if (issue) {
        throw withTarget(Object.assign(new Error('invalid-snapshot'), { code: 'invalid-argument' }), {
          kind: 'profile',
          field: issue,
        });
      }
      tx.set(ref, {
        snapshot: omitUndefined(nextSnapshot),
        updatedAt: serverTimestamp(),
        schemaVersion: 2,
      });
      return nextSnapshot;
    });
  } catch (error) {
    throw withTarget(error, { kind: 'profile' });
  }
};

export const saveCloudSnapshot = async (uid: string, snapshot: FinanceCloudSnapshot): Promise<void> => {
  await saveCloudSnapshotAtomic(uid, () => snapshot);
};

const transactionLabel = (transaction: Transaction) =>
  `${transaction.merchant || transaction.category || 'Movimiento'} (${String(transaction.occurredAt ?? '').slice(0, 10)})`;

const stableValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stableValue);
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, stableValue(entry)]),
    );
  }
  return value;
};

const transactionFingerprint = (transaction: Transaction) =>
  JSON.stringify(stableValue(omitUndefined(transaction)));

const fingerprintMap = (transactions: Transaction[]): Map<string, string> => {
  const map = new Map<string, string>();
  for (const transaction of transactions) {
    if (!transaction || !isSafeTransactionId(transaction.id)) continue;
    map.set(transaction.id, transactionFingerprint(transaction));
  }
  return map;
};

const cloudTransactionCache = new Map<string, Map<string, string>>();

export const hasCachedCloudTransactions = (uid: string): boolean => cloudTransactionCache.has(uid);

export const cacheCloudTransactions = (uid: string, transactions: Transaction[]): void => {
  cloudTransactionCache.set(uid, fingerprintMap(transactions));
};

export const clearCloudTransactionCache = (uid?: string): void => {
  if (uid) cloudTransactionCache.delete(uid);
  else cloudTransactionCache.clear();
};

export const loadCloudTransactions = async (uid: string): Promise<Transaction[]> => {
  const db = getDb();
  if (!db) return [];
  const snap = await getDocs(transactionsCollection(db, uid));
  const transactions: Transaction[] = [];
  snap.forEach((item) => {
    const clean = sanitizeRemoteTransaction(item.data(), item.id);
    if (clean) transactions.push(clean);
  });
  return transactions;
};

const BATCH_LIMIT = 400;

export const syncCloudTransactions = async (
  uid: string,
  transactions: Transaction[],
  tombstones: TransactionTombstone[] = [],
): Promise<void> => {
  const db = getDb();
  if (!db) return;

  let known = cloudTransactionCache.get(uid);
  if (!known) {
    known = fingerprintMap(await loadCloudTransactions(uid));
    cloudTransactionCache.set(uid, known);
  }

  const local = fingerprintMap(transactions);
  const tombstoneIds = new Set(
    tombstones
      .filter((item) => item && isSafeTransactionId(item.id))
      .map((item) => item.id),
  );

  const writes = transactions.filter((transaction) => {
    if (!transaction || !isSafeTransactionId(transaction.id)) return false;
    if (tombstoneIds.has(transaction.id)) return false;
    return known.get(transaction.id) !== local.get(transaction.id);
  });
  const deletes = [...known.keys()].filter((id) => tombstoneIds.has(id) && !local.has(id));

  if (writes.length === 0 && deletes.length === 0) return;

  const operations: Array<
    { kind: 'set'; transaction: Transaction; payload: Record<string, unknown> } | { kind: 'delete'; id: string }
  > = [
    ...writes.map((transaction) => {
      const payload = omitUndefined(transaction) as Record<string, unknown>;
      return { kind: 'set' as const, transaction, payload };
    }),
    ...deletes.map((id) => ({ kind: 'delete' as const, id })),
  ];

  for (const operation of operations) {
    if (operation.kind !== 'set') continue;
    const field = transactionRuleIssue(operation.payload);
    if (field) {
      if (__DEV__) {
        console.warn('[cloudSync] movimiento rechazado por las reglas', {
          id: operation.transaction.id,
          field,
        });
      }
      throw withTarget(Object.assign(new Error('invalid-transaction'), { code: 'invalid-transaction' }), {
        kind: 'transaction',
        label: transactionLabel(operation.transaction),
        field,
      });
    }
  }

  const synced = new Map(known);
  const markApplied = (operation: (typeof operations)[number]) => {
    if (operation.kind === 'set') {
      const fp = local.get(operation.transaction.id);
      if (fp) synced.set(operation.transaction.id, fp);
    } else {
      synced.delete(operation.id);
    }
  };

  const rejected: Array<{ operation: (typeof operations)[number]; error: unknown }> = [];

  for (let index = 0; index < operations.length; index += BATCH_LIMIT) {
    const chunk = operations.slice(index, index + BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const operation of chunk) {
      if (operation.kind === 'set') {
        batch.set(transactionDoc(db, uid, operation.transaction.id), operation.payload);
      } else {
        batch.delete(transactionDoc(db, uid, operation.id));
      }
    }
    try {
      await batch.commit();
      chunk.forEach(markApplied);
    } catch {
      // Un lote es todo o nada: se reintenta uno por uno para guardar los válidos y aislar el rechazado.
      for (const operation of chunk) {
        try {
          if (operation.kind === 'set') {
            await setDoc(transactionDoc(db, uid, operation.transaction.id), operation.payload);
          } else {
            await deleteDoc(transactionDoc(db, uid, operation.id));
          }
          markApplied(operation);
        } catch (error) {
          rejected.push({ operation, error });
        }
      }
    }
  }

  cloudTransactionCache.set(uid, synced);

  if (rejected.length > 0) {
    const { operation, error } = rejected[0];
    if (__DEV__) {
      console.warn('[cloudSync] la nube rechazó movimientos', {
        count: rejected.length,
        firstId: operation.kind === 'set' ? operation.transaction.id : operation.id,
        kind: operation.kind,
      });
    }
    throw withTarget(error, {
      kind: 'transaction',
      label:
        operation.kind === 'set'
          ? `${transactionLabel(operation.transaction)}${rejected.length > 1 ? ` y ${rejected.length - 1} más` : ''}`
          : 'un movimiento eliminado',
    });
  }
};
