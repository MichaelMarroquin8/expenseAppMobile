import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  capDetections,
  extractCardLast4,
  isTransactionalSms,
  parseSms,
  isLikelyDuplicate,
  isSameAmountAndInstant,
  matchesSavedMovement,
  reconcileDetections,
  SmsRawInput,
} from '../domain/smsParser';
import {
  isTransactionalNotification,
  NotificationRawInput,
  parseWalletNotification,
} from '../domain/notificationParser';
import {
  clampAccountBalance,
  isInvestmentKind,
  isLiabilityKind,
  isReceivableKind,
  normalizeAccountKind,
  resolveDetectionAccountId,
} from '../domain/accounts';
import {
  learnMerchantRule,
  matchMerchantRule,
  mergeMerchantRules,
  sanitizeMerchantRule,
} from '../domain/merchantRules';
import type { SanitizedFinanceBackup } from '../domain/exportFinance';
import { entityTombstoneId, isDeletedByTombstone, sanitizeTombstone } from '../domain/syncMerge';
import {
  applyMonthlyGoalContributions,
  carryOverMonthlyBudgets,
  catchUpRecurring,
} from '../domain/automations';
import { skipMissedPeriodsBefore } from '../domain/recurring';
import {
  absorbLegacyPositions,
  normalizeInvestmentHolding,
  sanitizeInvestmentHolding,
  syncInvestmentAccount,
} from '../domain/investments';
import {
  AccountKind,
  AppSettings,
  Budget,
  FinanceAccount,
  InvestmentHolding,
  MerchantRule,
  NetWorthSnapshot,
  PaymentCard,
  ReceivableDebt,
  ReceivablePayment,
  SavingsGoal,
  SmsDetection,
  Transaction,
  TransactionTombstone,
} from '../domain/models';
import {
  mergeNetWorthSnapshots,
  sanitizeNetWorthSnapshot,
  shouldUpdateNetWorthSnapshot,
  upsertNetWorthSnapshot,
} from '../domain/netWorthHistory';
import { normalizeInstallmentCount } from '../domain/installments';
import {
  debtOutstanding,
  debtsForAccount,
  normalizeReceivableDebt,
  reconcileReceivableBalance,
  roundMoney,
  sanitizeReceivableDebt,
  sumOutstanding,
} from '../domain/receivables';
import {
  DEFAULT_BANK_SMS_SHORT_CODES,
  DEFAULT_ENABLED_BANK_SOURCE_IDS,
  DEFAULT_NOTIFICATION_PACKAGES,
  mergeWatchedPackages,
  mergeWatchedShortCodes,
  resolveBankSources,
} from '../domain/bankSources';

const KNOWN_ACCOUNT_KINDS = new Set<AccountKind>([
  'default',
  'cash',
  'debit_card',
  'credit_card',
  'virtual',
  'investment',
  'receivable',
  'payable',
  'bank',
  'wallet',
  'broker',
]);

const unionById = <T extends { id: string }>(primary: T[], secondary: T[]): T[] => {
  const map = new Map<string, T>();
  for (const item of secondary) {
    if (item && typeof item.id === 'string') map.set(item.id, item);
  }
  for (const item of primary) {
    if (item && typeof item.id === 'string') map.set(item.id, item);
  }
  return Array.from(map.values());
};

const addTombstones = (
  existing: TransactionTombstone[],
  ids: string[],
  deletedAt = new Date().toISOString(),
): TransactionTombstone[] => {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (uniqueIds.length === 0) return existing;
  const idSet = new Set(uniqueIds);
  return [
    ...uniqueIds.map((id) => ({ id, deletedAt })),
    ...existing.filter((item) => !idSet.has(item.id)),
  ].slice(0, 400);
};

const removeTombstone = (existing: TransactionTombstone[], id: string): TransactionTombstone[] =>
  existing.some((item) => item.id === id) ? existing.filter((item) => item.id !== id) : existing;

const sanitizeAccount = (raw: unknown): FinanceAccount | null => {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<FinanceAccount>;
  if (typeof item.id !== 'string' || typeof item.name !== 'string') return null;
  const kind =
    typeof item.kind === 'string' && KNOWN_ACCOUNT_KINDS.has(item.kind as AccountKind)
      ? (item.kind as AccountKind)
      : 'default';
  return {
    id: item.id,
    name: item.name,
    provider: typeof item.provider === 'string' ? item.provider : '',
    kind,
    balance: typeof item.balance === 'number' && Number.isFinite(item.balance) ? item.balance : 0,
    currency: typeof item.currency === 'string' && item.currency ? item.currency : 'COP',
    color: typeof item.color === 'string' && item.color ? item.color : '#2563EB',
    icon: typeof item.icon === 'string' ? item.icon : undefined,
    note: typeof item.note === 'string' ? item.note : undefined,
    last4: typeof item.last4 === 'string' && /^\d{4}$/.test(item.last4) ? item.last4 : undefined,
    excludeFromTotal: typeof item.excludeFromTotal === 'boolean' ? item.excludeFromTotal : undefined,
    symbol: typeof item.symbol === 'string' ? item.symbol : undefined,
    quantity: typeof item.quantity === 'number' && Number.isFinite(item.quantity) ? item.quantity : undefined,
    lastPrice: typeof item.lastPrice === 'number' && Number.isFinite(item.lastPrice) ? item.lastPrice : undefined,
    priceCurrency: typeof item.priceCurrency === 'string' ? item.priceCurrency : undefined,
    priceUpdatedAt: typeof item.priceUpdatedAt === 'string' ? item.priceUpdatedAt : undefined,
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined,
  };
};

const mergeDetections = (
  incoming: SmsDetection[],
  existing: SmsDetection[],
  transactions: Transaction[],
  tombstones: TransactionTombstone[] = [],
): SmsDetection[] => {
  const existingMap = new Map(existing.map((item) => [item.id, item]));
  const processedIncoming = incoming.map((item) => {
    if (isDeletedByTombstone(tombstones, 'sms', item.id)) {
      return {
        ...item,
        status: 'discarded' as const,
        duplicate: false,
        resolvedAt: item.resolvedAt ?? new Date().toISOString(),
      };
    }
    const prev = existingMap.get(item.id);
    if (!prev) return item;
    // Descartado se queda descartado: el mismo SMS no vuelve a pedir aprobación en cada sync.
    if (prev.status === 'discarded') return prev;
    // Pendiente conserva las ediciones del usuario (comercio, categoría, cuenta, monto).
    if (prev.status === 'pending') return prev;
    // Aceptado solo sigue oculto si el gasto sigue en el registro (mismo aviso, o mismo monto y hora).
    if (prev.status === 'accepted' && matchesSavedMovement(prev, transactions)) return prev;
    return { ...item, status: 'pending' as const, duplicate: false };
  });

  const merged = [...processedIncoming, ...existing];
  const unique = merged.filter(
    (item, index) => merged.findIndex((other) => other.id === item.id) === index,
  );
  return capDetections(reconcileDetections(unique, transactions));
};

const categoryFromMerchant = (
  rules: MerchantRule[],
  merchant: string | undefined,
  direction: SmsDetection['direction'],
  fallback?: string,
): string | undefined => {
  const kind = direction === 'in' ? 'income' : 'expense';
  return matchMerchantRule(rules, merchant, kind)?.category ?? fallback;
};

export type CategoryKind = 'expense' | 'income';

interface FinanceState {
  onboardingDone: boolean;
  transactions: Transaction[];
  transactionCategories: string[];
  incomeCategories: string[];
  categoryIcons: Record<string, string>;
  /** Migración local: evita volver a insertar el catálogo si el usuario borra una categoría. */
  categoryCatalogVersion: number;
  accounts: FinanceAccount[];
  receivables: ReceivableDebt[];
  holdings: InvestmentHolding[];
  budgets: Budget[];
  goals: SavingsGoal[];
  cards: PaymentCard[];
  smsDetections: SmsDetection[];
  merchantRules: MerchantRule[];
  transactionTombstones: TransactionTombstone[];
  netWorthSnapshots: NetWorthSnapshot[];
  settings: AppSettings;
  finishOnboarding: () => void;
  /** Genera recurrencias vencidas y aplica el aporte mensual de las metas. */
  catchUpAutomations: () => void;
  addTransaction: (payload: Omit<Transaction, 'id'>) => void;
  addTransactionCategory: (category: string, kind?: CategoryKind) => void;
  removeTransactionCategory: (category: string, kind?: CategoryKind) => void;
  setCategoryIcon: (category: string, icon: string) => void;
  upsertAccount: (account: FinanceAccount) => void;
  deleteAccount: (id: string) => void;
  upsertHolding: (holding: InvestmentHolding) => void;
  deleteHolding: (id: string) => void;
  alignInvestmentBalance: (accountId: string, targetBalance: number) => void;
  applyMarketQuotes: (
    quotes: Array<{ symbol: string; price: number; currency: string; asOf: string }>,
  ) => void;
  upsertReceivableDebt: (debt: ReceivableDebt) => void;
  splitExpenseToReceivable: (payload: {
    transactionId: string;
    personName: string;
    amount: number;
    lentAt: string;
    note?: string;
    accountId?: string;
  }) => void;
  deleteReceivableDebt: (id: string) => void;
  addReceivablePayment: (
    debtId: string,
    payment: Omit<ReceivablePayment, 'id'>,
  ) => void;
  deleteReceivablePayment: (debtId: string, paymentId: string) => void;
  alignReceivableBalance: (accountId: string) => void;
  updateTransaction: (id: string, payload: Partial<Transaction>) => void;
  setRecurringPaused: (id: string, paused: boolean) => void;
  deleteTransaction: (id: string) => void;
  deleteMerchantRule: (id: string) => void;
  setBudget: (budget: Budget) => void;
  deleteBudget: (id: string) => void;
  upsertGoal: (goal: SavingsGoal) => void;
  deleteGoal: (id: string) => void;
  addGoalContribution: (goalId: string, amount: number) => void;
  upsertCard: (card: PaymentCard) => void;
  deleteCard: (id: string) => void;
  processSmsBatch: (messages: SmsRawInput[]) => void;
  processNotificationBatch: (notifications: NotificationRawInput[]) => void;
  updateSmsDetection: (
    detectionId: string,
    payload: Partial<
      Pick<
        SmsDetection,
        | 'amount'
        | 'merchant'
        | 'categoryGuess'
        | 'categoryEdited'
        | 'accountId'
        | 'accountCleared'
        | 'direction'
        | 'originalMerchant'
        | 'installmentCount'
      >
    >,
  ) => void;
  acceptSms: (detectionId: string, accountId?: string) => void;
  discardSms: (detectionId: string) => void;
  updateSettings: (settings: Partial<AppSettings>) => void;
  /** Registra o actualiza el snapshot mensual del patrimonio neto solo si hubo cambios reales. */
  recordNetWorthSnapshot: (snapshot: NetWorthSnapshot) => void;
  /** Restaura un respaldo JSON validado en modo reemplazar o combinar sin alterar PIN/biometría local. */
  restoreFromBackup: (backup: SanitizedFinanceBackup, mode: 'replace' | 'merge') => void;
  /** Limpia los datos locales al cambiar a otro uid en el mismo dispositivo. */
  resetLocalDataForAccountSwitch: () => void;
}

const CATEGORY_CATALOG_VERSION = 1;

/** Categorías copiadas de la cuenta de Money Tracker, en el orden de la grilla. */
const personalExpenseCatalog: Array<{ name: string; icon: string }> = [
  { name: 'Yo', icon: 'person-outline' },
  { name: 'Tarjetas', icon: 'card-outline' },
  { name: 'Regalos', icon: 'gift-outline' },
  { name: 'Gasolina', icon: 'speedometer-outline' },
  { name: 'Hogar', icon: 'home-outline' },
  { name: 'gym', icon: 'body-outline' },
  { name: 'uber', icon: 'bus-outline' },
  { name: 'Social', icon: 'people-outline' },
  { name: 'internet', icon: 'wifi-outline' },
  { name: 'Educación', icon: 'school-outline' },
  { name: 'plan móvil', icon: 'chatbubble-outline' },
  { name: 'ayudas', icon: 'happy-outline' },
  { name: 'flores', icon: 'leaf-outline' },
  { name: 'regalos lu', icon: 'calendar-outline' },
  { name: 'consolas', icon: 'game-controller-outline' },
  { name: 'Ropa', icon: 'shirt-outline' },
  { name: 'steam', icon: 'logo-steam' },
  { name: 'comida callejera', icon: 'fast-food-outline' },
  { name: 'arepa de choclo', icon: 'nutrition-outline' },
  { name: 'Hamburguesa', icon: 'fast-food-outline' },
  { name: 'Salchi papa', icon: 'fast-food-outline' },
  { name: 'Viajes', icon: 'airplane-outline' },
  { name: 'aliexpress', icon: 'bag-handle-outline' },
  { name: 'Temu', icon: 'bag-outline' },
  { name: 'Olimpica', icon: 'basket-outline' },
  { name: 'Super inter', icon: 'storefront-outline' },
  { name: 'Bebidas', icon: 'wine-outline' },
  { name: 'D1', icon: 'bag-outline' },
  { name: 'Amazom', icon: 'bag-handle-outline' },
  { name: 'Electrónicos', icon: 'desktop-outline' },
  { name: 'Compras', icon: 'cart-outline' },
  { name: 'Peluqueada', icon: 'cut-outline' },
  { name: 'Mascotas', icon: 'paw-outline' },
  { name: 'Cine', icon: 'film-outline' },
  { name: 'reparación moto', icon: 'bicycle-outline' },
];

const legacyExpenseCategories = [
  'Comida',
  'Transporte',
  'Supermercado',
  'Entretenimiento',
  'Servicios',
  'Otros',
];

const appendMissingCategories = (current: string[], incoming: string[]): string[] => {
  const next = current.filter((item) => typeof item === 'string' && item.trim().length > 0);
  const seen = new Set(next.map((item) => item.toLowerCase()));
  for (const name of incoming) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(name);
  }
  return next;
};

const defaultTransactionCategories = appendMissingCategories(
  personalExpenseCatalog.map((item) => item.name),
  legacyExpenseCategories,
);

const defaultIncomeCategories = [
  'Salario',
  'Freelance',
  'Inversiones',
  'Ventas',
  'Regalo',
  'Otros ingresos',
];

const defaultCategoryIcons: Record<string, string> = {
  ...Object.fromEntries(personalExpenseCatalog.map((item) => [item.name, item.icon])),
  Comida: 'fast-food-outline',
  Transporte: 'car-outline',
  Supermercado: 'basket-outline',
  Entretenimiento: 'game-controller-outline',
  Servicios: 'flash-outline',
  Otros: 'apps-outline',
  Salario: 'cash-outline',
  Freelance: 'briefcase-outline',
  Inversiones: 'trending-up-outline',
  Ventas: 'storefront-outline',
  Regalo: 'gift-outline',
  'Otros ingresos': 'wallet-outline',
};

const initialSettings: AppSettings = {
  currency: 'COP',
  colorScheme: 'system',
  remindersEnabled: true,
  balancesHidden: false,
  enabledBankSourceIds: [...DEFAULT_ENABLED_BANK_SOURCE_IDS],
  bankSmsShortCodes: [...DEFAULT_BANK_SMS_SHORT_CODES],
  notificationPackages: [...DEFAULT_NOTIFICATION_PACKAGES],
  bridgeDebugEnabled: false,
  backgroundSyncEnabled: false,
  appLockEnabled: false,
  appLockBiometric: false,
};

let idSeq = 0;
const createId = (prefix: string) =>
  `${prefix}_${Date.now()}_${++idSeq}_${Math.floor(Math.random() * 1_000_000).toString(36)}`;

const syncReceivableAccounts = (
  accounts: FinanceAccount[],
  accountId: string,
  previous: ReceivableDebt[],
  next: ReceivableDebt[],
): FinanceAccount[] =>
  accounts.map((account) => {
    if (account.id !== accountId || !isReceivableKind(account.kind)) return account;
    const balance = reconcileReceivableBalance(account.balance, previous, next);
    if (balance === account.balance) return account;
    return {
      ...account,
      balance,
      updatedAt: new Date().toISOString(),
    };
  });

const coerceBoolean = (value: unknown, fallback: boolean): boolean => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.toLowerCase() === 'true';
  return fallback;
};

const applyAccountMovement = (
  accounts: FinanceAccount[],
  transaction: {
    accountId?: string;
    destinationAccountId?: string;
    type: Transaction['type'];
    amount: number;
  },
  mode: 'apply' | 'revert' = 'apply',
): FinanceAccount[] => {
  if (!Number.isFinite(transaction.amount) || transaction.amount <= 0) return accounts;

  if (transaction.type === 'transfer' || transaction.type === 'card_payment') {
    if (
      !transaction.accountId ||
      !transaction.destinationAccountId ||
      transaction.accountId === transaction.destinationAccountId
    ) {
      return accounts;
    }
    const factor = mode === 'apply' ? 1 : -1;
    const nowIso = new Date().toISOString();
    return accounts.map((account) => {
      if (account.id === transaction.accountId) {
        // Salida de pasivo = más deuda (avance); salida de activo = menos saldo.
        const delta = isLiabilityKind(account.kind)
          ? transaction.amount * factor
          : -transaction.amount * factor;
        return {
          ...account,
          balance: clampAccountBalance(account, account.balance + delta),
          updatedAt: nowIso,
        };
      }
      if (account.id === transaction.destinationAccountId) {
        // Entrada a pasivo = pago (menos deuda); entrada a activo = más saldo.
        const delta = isLiabilityKind(account.kind)
          ? -transaction.amount * factor
          : transaction.amount * factor;
        return {
          ...account,
          balance: clampAccountBalance(account, account.balance + delta),
          updatedAt: nowIso,
        };
      }
      return account;
    });
  }

  if (!transaction.accountId) return accounts;
  const nowIso = new Date().toISOString();
  return accounts.map((account) => {
    if (account.id !== transaction.accountId) return account;
    // En pasivos (TC), un gasto aumenta la deuda; un ingreso/pago la reduce.
    let direction = transaction.type === 'expense' ? -1 : 1;
    if (isLiabilityKind(account.kind)) {
      direction = transaction.type === 'expense' ? 1 : -1;
    }
    const signedAmount = direction * transaction.amount * (mode === 'apply' ? 1 : -1);
    return {
      ...account,
      balance: clampAccountBalance(account, account.balance + signedAmount),
      updatedAt: nowIso,
    };
  });
};

export const useFinanceStore = create<FinanceState>()(
  persist(
    (set, get) => ({
      onboardingDone: false,
      transactions: [],
      transactionCategories: defaultTransactionCategories,
      incomeCategories: defaultIncomeCategories,
      categoryIcons: defaultCategoryIcons,
      categoryCatalogVersion: CATEGORY_CATALOG_VERSION,
      accounts: [],
      receivables: [],
      holdings: [],
      budgets: [],
      goals: [],
      cards: [],
      smsDetections: [],
      merchantRules: [],
      transactionTombstones: [],
      netWorthSnapshots: [],
      settings: initialSettings,
      finishOnboarding: () => set({ onboardingDone: true }),
      catchUpAutomations: () =>
        set((state) => {
          const recurring = catchUpRecurring(state.transactions);
          let accounts = state.accounts;
          for (const tx of recurring.created) {
            accounts = applyAccountMovement(accounts, tx, 'apply');
          }
          const goals = applyMonthlyGoalContributions(state.goals);
          const budgets = carryOverMonthlyBudgets(state.budgets, state.transactionTombstones);
          if (
            recurring.created.length === 0 &&
            recurring.transactions === state.transactions &&
            goals === state.goals &&
            budgets === state.budgets
          ) {
            return state;
          }
          return {
            transactions: recurring.transactions,
            accounts,
            goals,
            budgets,
            smsDetections: reconcileDetections(state.smsDetections, recurring.transactions),
          };
        }),
      addTransaction: (payload) =>
        set((state) => {
          if (!Number.isFinite(payload.amount) || payload.amount < 0) return state;
          const stamped: Transaction = {
            ...payload,
            id: createId('tx'),
            updatedAt: new Date().toISOString(),
          };
          const transactions = [stamped, ...state.transactions];
          const merchantRules =
            stamped.type === 'expense' || stamped.type === 'income'
              ? learnMerchantRule(state.merchantRules, stamped.merchant, stamped.category, stamped.type, stamped.updatedAt)
              : state.merchantRules;
          return {
            transactions,
            merchantRules,
            accounts: applyAccountMovement(state.accounts, stamped, 'apply'),
            smsDetections: reconcileDetections(state.smsDetections, transactions),
          };
        }),
      addTransactionCategory: (category, kind = 'expense') =>
        set((state) => {
          const normalized = category.trim();
          if (!normalized) return state;
          const listKey = kind === 'income' ? 'incomeCategories' : 'transactionCategories';
          const currentList = state[listKey];
          const alreadyExists = currentList.some(
            (item) => item.toLowerCase() === normalized.toLowerCase(),
          );
          if (alreadyExists) return state;
          return {
            [listKey]: [...currentList, normalized],
            categoryIcons: {
              ...state.categoryIcons,
              [normalized]: state.categoryIcons[normalized] ?? (kind === 'income' ? 'cash-outline' : 'pricetag-outline'),
            },
          };
        }),
      removeTransactionCategory: (category, kind = 'expense') =>
        set((state) => {
          const protectedCategories = ['Otros', 'Salario', 'Otros ingresos'];
          if (protectedCategories.includes(category)) return state;
          const nextExpenses =
            kind === 'expense'
              ? state.transactionCategories.filter((item) => item !== category)
              : state.transactionCategories;
          const nextIncomes =
            kind === 'income'
              ? state.incomeCategories.filter((item) => item !== category)
              : state.incomeCategories;
          const stillUsed = nextExpenses.includes(category) || nextIncomes.includes(category);
          return {
            transactionCategories: nextExpenses,
            incomeCategories: nextIncomes,
            categoryIcons: stillUsed
              ? state.categoryIcons
              : Object.fromEntries(
                  Object.entries(state.categoryIcons).filter(([key]) => key !== category),
                ),
          };
        }),
      setCategoryIcon: (category, icon) =>
        set((state) => ({
          categoryIcons: {
            ...state.categoryIcons,
            [category]: icon,
          },
        })),
      upsertAccount: (account) =>
        set((state) => {
          const holdings = isInvestmentKind(account.kind)
            ? state.holdings
            : state.holdings.filter((item) => item.accountId !== account.id);
          const stored = isInvestmentKind(account.kind)
            ? syncInvestmentAccount({ ...account, updatedAt: new Date().toISOString() }, holdings)
            : { ...account, updatedAt: new Date().toISOString() };
          return {
            holdings,
            accounts: [...state.accounts.filter((item) => item.id !== account.id), stored],
            transactionTombstones: removeTombstone(
              state.transactionTombstones,
              entityTombstoneId('acc', account.id),
            ),
          };
        }),
      deleteAccount: (id) =>
        set((state) => {
          const target = state.accounts.find((item) => item.id === id);
          const isCreditCardAccount = target ? normalizeAccountKind(target.kind) === 'credit_card' : false;
          const removedCards = isCreditCardAccount
            ? state.cards.filter((card) => card.cardType === 'credit' && card.accountId === id)
            : [];
          const removedDebts = state.receivables.filter((debt) => debt.accountId === id);
          const removedHoldings = state.holdings.filter((holding) => holding.accountId === id);
          const tombstoneIds = [
            entityTombstoneId('acc', id),
            ...removedCards.map((card) => entityTombstoneId('card', card.id)),
            ...removedDebts.map((debt) => entityTombstoneId('debt', debt.id)),
            ...removedHoldings.map((holding) => entityTombstoneId('holding', holding.id)),
          ];
          return {
            accounts: state.accounts.filter((item) => item.id !== id),
            receivables: state.receivables.filter((debt) => debt.accountId !== id),
            holdings: state.holdings.filter((holding) => holding.accountId !== id),
            cards: isCreditCardAccount
              ? state.cards.filter((card) => !(card.cardType === 'credit' && card.accountId === id))
              : state.cards,
            transactionTombstones: addTombstones(state.transactionTombstones, tombstoneIds),
          };
        }),
      upsertHolding: (holding) =>
        set((state) => {
          const normalized = normalizeInvestmentHolding(holding);
          if (!normalized) return state;
          const account = state.accounts.find((item) => item.id === normalized.accountId);
          if (!account || !isInvestmentKind(account.kind)) return state;
          const holdings = [
            ...state.holdings.filter((item) => item.id !== normalized.id),
            normalized,
          ];
          return {
            holdings,
            accounts: state.accounts.map((item) =>
              item.id === account.id ? syncInvestmentAccount(item, holdings) : item,
            ),
            transactionTombstones: removeTombstone(
              state.transactionTombstones,
              entityTombstoneId('holding', normalized.id),
            ),
          };
        }),
      deleteHolding: (id) =>
        set((state) => {
          const holding = state.holdings.find((item) => item.id === id);
          if (!holding) return state;
          const holdings = state.holdings.filter((item) => item.id !== id);
          return {
            holdings,
            transactionTombstones: addTombstones(state.transactionTombstones, [
              entityTombstoneId('holding', id),
            ]),
          };
        }),
      alignInvestmentBalance: (accountId, targetBalance) =>
        set((state) => {
          if (!Number.isFinite(targetBalance) || targetBalance < 0) return state;
          const nextBalance = roundMoney(targetBalance);
          const updatedAt = new Date().toISOString();
          return {
            accounts: state.accounts.map((account) => {
              if (account.id !== accountId || !isInvestmentKind(account.kind)) return account;
              return { ...account, balance: nextBalance, updatedAt };
            }),
          };
        }),
      applyMarketQuotes: (quotes) =>
        set((state) => {
          const bySymbol = new Map(quotes.map((quote) => [quote.symbol.trim().toUpperCase(), quote]));
          const holdings = state.holdings.map((holding) => {
            const quote = bySymbol.get(holding.symbol.trim().toUpperCase());
            if (!quote) return holding;
            return {
              ...holding,
              symbol: quote.symbol.trim().toUpperCase(),
              lastPrice: quote.price,
              priceCurrency: quote.currency.toUpperCase(),
              priceUpdatedAt: quote.asOf,
            };
          });
          return {
            holdings,
            accounts: state.accounts.map((account) =>
              isInvestmentKind(account.kind) ? syncInvestmentAccount(account, holdings) : account,
            ),
          };
        }),
      upsertReceivableDebt: (debt) =>
        set((state) => {
          const normalized = normalizeReceivableDebt(debt);
          if (!normalized) return state;
          const stamped: ReceivableDebt = { ...normalized, updatedAt: new Date().toISOString() };
          const account = state.accounts.find((item) => item.id === stamped.accountId);
          if (!account || !isReceivableKind(account.kind)) return state;
          const previous = debtsForAccount(state.receivables, stamped.accountId);
          const next = [...previous.filter((item) => item.id !== stamped.id), stamped];
          return {
            receivables: [
              ...state.receivables.filter((item) => item.accountId !== stamped.accountId),
              ...next,
            ],
            accounts: syncReceivableAccounts(state.accounts, stamped.accountId, previous, next),
            transactionTombstones: removeTombstone(
              state.transactionTombstones,
              entityTombstoneId('debt', stamped.id),
            ),
          };
        }),
      splitExpenseToReceivable: (payload) =>
        set((state) => {
          const cleanName = payload.personName.trim();
          const amount = roundMoney(payload.amount);
          if (!cleanName || !(amount > 0)) return state;
          const nowIso = new Date().toISOString();

          let accounts = state.accounts;
          let targetAccount = payload.accountId
            ? accounts.find((item) => item.id === payload.accountId && isReceivableKind(item.kind))
            : accounts.find((item) => isReceivableKind(item.kind));

          if (!targetAccount) {
            targetAccount = {
              id: createId('acc'),
              name: 'Por cobrar',
              provider: 'Préstamos',
              kind: 'receivable',
              balance: 0,
              currency: state.settings.currency,
              color: '#10B981',
              icon: 'people-outline',
              updatedAt: nowIso,
            };
            accounts = [...accounts, targetAccount];
          }

          const debt = normalizeReceivableDebt({
            id: createId('debt'),
            accountId: targetAccount.id,
            personName: cleanName,
            principal: amount,
            lentAt: payload.lentAt || nowIso,
            note: payload.note?.trim() || undefined,
            sourceTransactionId: payload.transactionId,
            payments: [],
            updatedAt: nowIso,
          });
          if (!debt) return state;

          const previous = debtsForAccount(state.receivables, targetAccount.id);
          const next = [...previous, debt];

          return {
            accounts: syncReceivableAccounts(accounts, targetAccount.id, previous, next),
            receivables: [
              ...state.receivables.filter((item) => item.accountId !== targetAccount!.id),
              ...next,
            ],
            transactionTombstones: removeTombstone(
              state.transactionTombstones,
              entityTombstoneId('debt', debt.id),
            ),
          };
        }),
      deleteReceivableDebt: (id) =>
        set((state) => {
          const debt = state.receivables.find((item) => item.id === id);
          if (!debt) return state;
          const previous = debtsForAccount(state.receivables, debt.accountId);
          const next = previous.filter((item) => item.id !== id);
          return {
            receivables: state.receivables.filter((item) => item.id !== id),
            accounts: syncReceivableAccounts(state.accounts, debt.accountId, previous, next),
            transactionTombstones: addTombstones(state.transactionTombstones, [
              entityTombstoneId('debt', id),
            ]),
          };
        }),
      addReceivablePayment: (debtId, payment) =>
        set((state) => {
          const debt = state.receivables.find((item) => item.id === debtId);
          if (!debt) return state;
          const amount = roundMoney(payment.amount);
          const outstanding = debtOutstanding(debt);
          if (!(amount > 0) || amount - outstanding > 0.009) return state;
          if (typeof payment.occurredAt !== 'string' || Number.isNaN(new Date(payment.occurredAt).getTime())) {
            return state;
          }
          const stored: ReceivablePayment = {
            id: createId('abono'),
            amount,
            occurredAt: payment.occurredAt,
          };
          if (payment.note?.trim()) stored.note = payment.note.trim();
          const updated: ReceivableDebt = {
            ...debt,
            payments: [...debt.payments, stored],
            updatedAt: new Date().toISOString(),
          };
          const previous = debtsForAccount(state.receivables, debt.accountId);
          const next = previous.map((item) => (item.id === debt.id ? updated : item));
          return {
            receivables: [
              ...state.receivables.filter((item) => item.accountId !== debt.accountId),
              ...next,
            ],
            accounts: syncReceivableAccounts(state.accounts, debt.accountId, previous, next),
          };
        }),
      deleteReceivablePayment: (debtId, paymentId) =>
        set((state) => {
          const debt = state.receivables.find((item) => item.id === debtId);
          if (!debt || !debt.payments.some((item) => item.id === paymentId)) return state;
          const updated: ReceivableDebt = {
            ...debt,
            payments: debt.payments.filter((item) => item.id !== paymentId),
            updatedAt: new Date().toISOString(),
          };
          const previous = debtsForAccount(state.receivables, debt.accountId);
          const next = previous.map((item) => (item.id === debt.id ? updated : item));
          return {
            receivables: [
              ...state.receivables.filter((item) => item.accountId !== debt.accountId),
              ...next,
            ],
            accounts: syncReceivableAccounts(state.accounts, debt.accountId, previous, next),
          };
        }),
      alignReceivableBalance: (accountId) =>
        set((state) => ({
          accounts: state.accounts.map((account) => {
            if (account.id !== accountId || !isReceivableKind(account.kind)) return account;
            return {
              ...account,
              balance: sumOutstanding(debtsForAccount(state.receivables, accountId)),
              updatedAt: new Date().toISOString(),
            };
          }),
        })),
      updateTransaction: (id, payload) =>
        set((state) => {
          if (payload.amount !== undefined && (!Number.isFinite(payload.amount) || payload.amount < 0)) {
            return state;
          }
          const existing = state.transactions.find((tx) => tx.id === id);
          if (!existing) return state;
          const updated: Transaction = { ...existing, ...payload, updatedAt: new Date().toISOString() };
          const revertedAccounts = applyAccountMovement(state.accounts, existing, 'revert');
          const nextAccounts = applyAccountMovement(revertedAccounts, updated, 'apply');
          const transactions = state.transactions.map((tx) => (tx.id === id ? updated : tx));
          const merchantRules =
            updated.type === 'expense' || updated.type === 'income'
              ? learnMerchantRule(
                  state.merchantRules,
                  updated.merchant,
                  updated.category,
                  updated.type,
                  updated.updatedAt,
                )
              : state.merchantRules;
          return {
            transactions,
            merchantRules,
            accounts: nextAccounts,
            smsDetections: reconcileDetections(state.smsDetections, transactions),
          };
        }),
      setRecurringPaused: (id, paused) =>
        set((state) => {
          const target = state.transactions.find((tx) => tx.id === id);
          if (!target || !target.recurring || !target.recurringRule || target.recurringSourceId) {
            return state;
          }
          const updatedAt = new Date().toISOString();
          const generatedPeriods = paused
            ? target.generatedPeriods
            : skipMissedPeriodsBefore(target, new Date());
          const updated: Transaction = {
            ...target,
            recurringPaused: paused,
            generatedPeriods,
            updatedAt,
          };
          return {
            transactions: state.transactions.map((tx) => (tx.id === id ? updated : tx)),
          };
        }),
      deleteMerchantRule: (id) =>
        set((state) => ({
          merchantRules: state.merchantRules.map((rule) =>
            rule.id === id ? { ...rule, removed: true, updatedAt: new Date().toISOString() } : rule,
          ),
        })),
      deleteTransaction: (id) =>
        set((state) => {
          const target = state.transactions.find((tx) => tx.id === id);
          if (!target) return state;
          const remainingTransactions = state.transactions.filter((tx) => tx.id !== id);
          const reopened = state.smsDetections.map((det) => {
            const linkedById = Boolean(target.detectionId && det.id === target.detectionId);
            const linkedByInstant =
              target.type !== 'income' && det.status !== 'pending' && isSameAmountAndInstant(det, target);
            if (!(linkedById || linkedByInstant)) return det;
            if (matchesSavedMovement(det, remainingTransactions)) return det;
            return { ...det, status: 'pending' as const, duplicate: false };
          });
          return {
            transactions: remainingTransactions,
            transactionTombstones: [
              { id, deletedAt: new Date().toISOString() },
              ...state.transactionTombstones.filter((item) => item.id !== id),
            ].slice(0, 400),
            accounts: applyAccountMovement(state.accounts, target, 'revert'),
            smsDetections: reconcileDetections(reopened, remainingTransactions),
          };
        }),
      setBudget: (budget) =>
        set((state) => ({
          budgets: [
            ...state.budgets.filter((item) => item.id !== budget.id),
            { ...budget, updatedAt: new Date().toISOString() },
          ],
          transactionTombstones: removeTombstone(
            state.transactionTombstones,
            entityTombstoneId('budget', budget.id),
          ),
        })),
      deleteBudget: (id) =>
        set((state) => ({
          budgets: state.budgets.filter((item) => item.id !== id),
          transactionTombstones: addTombstones(state.transactionTombstones, [
            entityTombstoneId('budget', id),
          ]),
        })),
      upsertGoal: (goal) =>
        set((state) => ({
          goals: [...state.goals.filter((item) => item.id !== goal.id), goal],
          transactionTombstones: removeTombstone(
            state.transactionTombstones,
            entityTombstoneId('goal', goal.id),
          ),
        })),
      deleteGoal: (id) =>
        set((state) => ({
          goals: state.goals.filter((item) => item.id !== id),
          transactionTombstones: addTombstones(state.transactionTombstones, [
            entityTombstoneId('goal', id),
          ]),
        })),
      addGoalContribution: (goalId, amount) =>
        set((state) => ({
          goals: state.goals.map((goal) =>
            goal.id === goalId
              ? { ...goal, currentAmount: Math.min(goal.currentAmount + Math.max(0, amount), goal.targetAmount) }
              : goal,
          ),
        })),
      upsertCard: (card) =>
        set((state) => ({
          cards: [...state.cards.filter((item) => item.id !== card.id), card],
          transactionTombstones: removeTombstone(
            state.transactionTombstones,
            entityTombstoneId('card', card.id),
          ),
        })),
      deleteCard: (id) =>
        set((state) => {
          const target = state.cards.find((item) => item.id === id);
          const linkedAccount =
            target?.cardType === 'credit' && target.accountId
              ? state.accounts.find(
                  (acc) => acc.id === target.accountId && normalizeAccountKind(acc.kind) === 'credit_card',
                )
              : undefined;
          const tombstoneIds = [
            entityTombstoneId('card', id),
            ...(linkedAccount ? [entityTombstoneId('acc', linkedAccount.id)] : []),
          ];
          return {
            cards: state.cards.filter((item) => item.id !== id),
            accounts: linkedAccount
              ? state.accounts.filter((acc) => acc.id !== linkedAccount.id)
              : state.accounts,
            transactionTombstones: addTombstones(state.transactionTombstones, tombstoneIds),
          };
        }),
      processSmsBatch: (messages) =>
        set((state) => {
          const detections: SmsDetection[] = [];
          for (const input of messages) {
            if (!isTransactionalSms(input.message)) continue;
            const parsed = parseSms(input, state.settings.bankSmsShortCodes);
            if (!parsed.amount || parsed.amount <= 0) continue;
            const card = parsed.accountLast4
              ? undefined
              : state.cards.find((item) => item.last4 === parsed.last4);
            const candidate: SmsDetection = {
              ...parsed,
              categoryGuess: categoryFromMerchant(
                state.merchantRules,
                parsed.merchant,
                parsed.direction,
                parsed.categoryGuess,
              ),
              cardId: card?.id,
              status: 'pending',
              duplicate: false,
            };
            detections.push({
              ...candidate,
              duplicate: isLikelyDuplicate(candidate, state.transactions, state.smsDetections),
            });
          }

          if (detections.length === 0) return state;
          return {
            smsDetections: mergeDetections(
              detections,
              state.smsDetections,
              state.transactions,
              state.transactionTombstones,
            ),
          };
        }),
      processNotificationBatch: (notifications) =>
        set((state) => {
          const detections: SmsDetection[] = [];
          for (const input of notifications) {
            if (!isTransactionalNotification(input)) continue;
            const parsed = parseWalletNotification(input);
            if (!parsed.amount || parsed.amount <= 0) continue;
            const card = state.cards.find((item) => item.last4 === parsed.last4);
            const candidate: SmsDetection = {
              ...parsed,
              categoryGuess: categoryFromMerchant(
                state.merchantRules,
                parsed.merchant,
                parsed.direction,
                parsed.categoryGuess,
              ),
              cardId: card?.id,
              status: 'pending',
              duplicate: false,
            };
            detections.push({
              ...candidate,
              duplicate: isLikelyDuplicate(candidate, state.transactions, state.smsDetections),
            });
          }

          if (detections.length === 0) return state;
          return {
            smsDetections: mergeDetections(
              detections,
              state.smsDetections,
              state.transactions,
              state.transactionTombstones,
            ),
          };
        }),
      updateSmsDetection: (detectionId, payload) =>
        set((state) => ({
          smsDetections: reconcileDetections(
            state.smsDetections.map((item) => {
              if (item.id !== detectionId) return item;
              const next: SmsDetection = { ...item, ...payload };
              if (
                typeof payload.merchant === 'string' &&
                !item.originalMerchant &&
                item.merchant &&
                item.merchant.trim() !== payload.merchant.trim()
              ) {
                next.originalMerchant = item.merchant;
              }
              if (typeof payload.categoryGuess === 'string' && payload.categoryEdited === undefined) {
                next.categoryEdited = true;
              }
              if (payload.accountCleared === true) {
                next.accountId = undefined;
              } else if (typeof payload.accountId === 'string' && payload.accountId) {
                next.accountCleared = false;
              }
              return next;
            }),
            state.transactions,
          ),
        })),
      acceptSms: (detectionId, explicitAccountId) =>
        set((state) => {
          const detection = state.smsDetections.find((item) => item.id === detectionId);
          if (!detection || !detection.amount || detection.amount <= 0) return state;

          const resolvedLast4 = detection.accountLast4
            ? undefined
            : detection.last4 ?? extractCardLast4(detection.rawMessage);
          const linkedCard = detection.accountLast4
            ? undefined
            : (detection.cardId
                ? state.cards.find((card) => card.id === detection.cardId)
                : undefined) ??
              (resolvedLast4
                ? state.cards.find((card) => card.last4 === resolvedLast4)
                : undefined);
          const resolvedAccountId =
            explicitAccountId !== undefined
              ? resolveDetectionAccountId({
                  accounts: state.accounts,
                  cards: state.cards,
                  explicitAccountId,
                })
              : detection.accountCleared
                ? undefined
                : resolveDetectionAccountId({
                    accounts: state.accounts,
                    cards: state.cards,
                    explicitAccountId: detection.accountId,
                    accountLast4: detection.accountLast4,
                    last4: resolvedLast4,
                    cardId: linkedCard?.id,
                    bank: detection.bank,
                  });

          const resolvedAccount = resolvedAccountId
            ? state.accounts.find((account) => account.id === resolvedAccountId)
            : undefined;
          const normalizedAccountKind = resolvedAccount
            ? normalizeAccountKind(resolvedAccount.kind)
            : undefined;
          const paymentMethod: Transaction['paymentMethod'] =
            normalizedAccountKind === 'cash'
              ? 'cash'
              : normalizedAccountKind === 'credit_card' ||
                  normalizedAccountKind === 'debit_card' ||
                  (!detection.accountId && !detection.accountCleared && Boolean(linkedCard))
                ? 'card'
                : normalizedAccountKind === 'virtual'
                  ? 'wallet'
                  : 'transfer';

          const fromNotification = detection.channel === 'notification';
          const kind = detection.direction === 'in' ? 'income' : 'expense';
          const category =
            detection.categoryEdited && detection.categoryGuess
              ? detection.categoryGuess
              : matchMerchantRule(state.merchantRules, detection.merchant, kind)?.category ??
                detection.categoryGuess ??
                'Otros';
          const updatedAt = new Date().toISOString();
          const transaction: Transaction = {
            id: createId('tx'),
            type: kind,
            amount: detection.amount,
            currency: state.settings.currency,
            category,
            tags: [
              ...(fromNotification ? [detection.bank ?? 'wallet', 'notification'] : ['sms']),
              ...(detection.accountLast4 ? ['transferencia'] : []),
            ],
            paymentMethod,
            cardId:
              !detection.accountCleared &&
              (!detection.accountId || linkedCard?.accountId === resolvedAccountId)
                ? linkedCard?.id
                : undefined,
            accountId: resolvedAccountId,
            merchant: detection.merchant?.trim() || 'Comercio detectado',
            occurredAt: detection.occurredAt ?? new Date().toISOString(),
            recurring: false,
            installmentCount:
              kind === 'expense' &&
              (normalizedAccountKind === 'credit_card' || linkedCard?.cardType === 'credit')
                ? normalizeInstallmentCount(detection.installmentCount)
                : undefined,
            source: fromNotification ? 'notification' : 'sms',
            detectionId: detection.id,
            updatedAt,
          };

          const nextTransactions = [transaction, ...state.transactions];
          let nextRules = learnMerchantRule(
            state.merchantRules,
            transaction.merchant,
            transaction.category,
            kind,
            updatedAt,
          );
          if (
            detection.originalMerchant &&
            detection.originalMerchant.trim() !== transaction.merchant
          ) {
            nextRules = learnMerchantRule(
              nextRules,
              detection.originalMerchant,
              transaction.category,
              kind,
              updatedAt,
            );
          }

          return {
            transactions: nextTransactions,
            merchantRules: nextRules,
            accounts: applyAccountMovement(state.accounts, transaction, 'apply'),
            smsDetections: reconcileDetections(
              state.smsDetections.map((item) =>
                item.id === detectionId
                  ? { ...item, status: 'accepted' as const, duplicate: false, resolvedAt: updatedAt }
                  : item,
              ),
              nextTransactions,
            ),
          };
        }),
      discardSms: (detectionId) =>
        set((state) => {
          const nowIso = new Date().toISOString();
          const target = state.smsDetections.find((item) => item.id === detectionId);
          const discardedIds: string[] = [entityTombstoneId('sms', detectionId)];
          const next = state.smsDetections.map((item) => {
            if (item.id === detectionId) {
              return { ...item, status: 'discarded' as const, duplicate: false, resolvedAt: nowIso };
            }
            if (target && item.status === 'pending' && isSameAmountAndInstant(item, target)) {
              discardedIds.push(entityTombstoneId('sms', item.id));
              return { ...item, status: 'discarded' as const, duplicate: false, resolvedAt: nowIso };
            }
            return item;
          });
          return {
            smsDetections: reconcileDetections(next, state.transactions),
            transactionTombstones: addTombstones(state.transactionTombstones, discardedIds, nowIso),
          };
        }),
      updateSettings: (partial) =>
        set((state) => {
          const next = { ...state.settings, ...partial };
          if (partial.enabledBankSourceIds) {
            const resolved = resolveBankSources(partial.enabledBankSourceIds);
            next.enabledBankSourceIds = resolved.enabledIds;
            if (!partial.bankSmsShortCodes) {
              next.bankSmsShortCodes = mergeWatchedShortCodes(
                resolved.enabledIds,
                state.settings.bankSmsShortCodes,
              );
            }
            if (!partial.notificationPackages) next.notificationPackages = resolved.packages;
          }
          const previousCodes = state.settings.bankSmsShortCodes.join('\u0000');
          const nextCodes = next.bankSmsShortCodes.join('\u0000');
          if (previousCodes !== nextCodes) {
            next.bankSmsShortCodesUpdatedAt = new Date().toISOString();
          }
          if (
            typeof partial.balancesHidden === 'boolean' &&
            partial.balancesHidden !== state.settings.balancesHidden
          ) {
            next.balancesHiddenUpdatedAt = new Date().toISOString();
          }
          return { settings: next };
        }),
      recordNetWorthSnapshot: (snapshot) =>
        set((state) => {
          const clean = sanitizeNetWorthSnapshot(snapshot);
          if (!clean) return state;
          if (!shouldUpdateNetWorthSnapshot(state.netWorthSnapshots, clean)) return state;
          return {
            netWorthSnapshots: upsertNetWorthSnapshot(state.netWorthSnapshots, clean),
          };
        }),
      restoreFromBackup: (backup, mode) =>
        set((state) => {
          if (mode === 'merge') {
            const transactions = unionById(state.transactions, backup.transactions).sort(
              (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
            );
            const accounts = unionById(state.accounts, backup.accounts);
            const receivables = unionById(state.receivables, backup.receivables);
            const holdings = unionById(state.holdings, backup.holdings);
            const budgets = unionById(state.budgets, backup.budgets);
            const goals = unionById(state.goals, backup.goals);
            const cards = unionById(state.cards, backup.cards);
            const transactionCategories = [
              ...new Set([...state.transactionCategories, ...backup.transactionCategories]),
            ].slice(0, 300);
            const incomeCategories = [
              ...new Set([...state.incomeCategories, ...backup.incomeCategories]),
            ].slice(0, 300);
            const categoryIcons = { ...backup.categoryIcons, ...state.categoryIcons };
            const merchantRules = mergeMerchantRules(state.merchantRules, backup.merchantRules);
            const netWorthSnapshots = mergeNetWorthSnapshots(
              state.netWorthSnapshots,
              backup.netWorthSnapshots ?? [],
            );
            return {
              onboardingDone: true,
              transactions,
              accounts,
              receivables,
              holdings,
              budgets,
              goals,
              cards,
              transactionCategories,
              incomeCategories,
              categoryIcons,
              merchantRules,
              netWorthSnapshots,
              smsDetections: reconcileDetections(state.smsDetections, transactions),
            };
          }

          const transactions = [...backup.transactions].sort(
            (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
          );
          const nextSettings: AppSettings = {
            ...state.settings,
            ...backup.settings,
            // Proteger configuración local de seguridad del dispositivo
            appLockEnabled: state.settings.appLockEnabled,
            appLockBiometric: state.settings.appLockBiometric,
          };
          if (backup.settings.enabledBankSourceIds) {
            const resolved = resolveBankSources(backup.settings.enabledBankSourceIds);
            nextSettings.enabledBankSourceIds = resolved.enabledIds;
            if (!backup.settings.bankSmsShortCodes) nextSettings.bankSmsShortCodes = resolved.shortCodes;
            if (!backup.settings.notificationPackages) nextSettings.notificationPackages = resolved.packages;
          }

          return {
            onboardingDone: backup.onboardingDone ?? true,
            transactions,
            transactionCategories:
              backup.transactionCategories.length > 0
                ? backup.transactionCategories
                : state.transactionCategories,
            incomeCategories:
              backup.incomeCategories.length > 0
                ? backup.incomeCategories
                : state.incomeCategories,
            categoryIcons:
              Object.keys(backup.categoryIcons).length > 0
                ? { ...state.categoryIcons, ...backup.categoryIcons }
                : state.categoryIcons,
            accounts: backup.accounts,
            receivables: backup.receivables,
            holdings: backup.holdings,
            budgets: backup.budgets,
            goals: backup.goals,
            cards: backup.cards,
            merchantRules:
              backup.merchantRules.length > 0 ? backup.merchantRules : state.merchantRules,
            netWorthSnapshots:
              backup.netWorthSnapshots && backup.netWorthSnapshots.length > 0
                ? backup.netWorthSnapshots
                : [],
            transactionTombstones: [],
            smsDetections: reconcileDetections(state.smsDetections, transactions),
            settings: nextSettings,
          };
        }),
      resetLocalDataForAccountSwitch: () =>
        set((state) => ({
          onboardingDone: false,
          transactions: [],
          transactionCategories: defaultTransactionCategories,
          incomeCategories: defaultIncomeCategories,
          categoryIcons: defaultCategoryIcons,
          categoryCatalogVersion: CATEGORY_CATALOG_VERSION,
          accounts: [],
          receivables: [],
          holdings: [],
          budgets: [],
          goals: [],
          cards: [],
          smsDetections: [],
          merchantRules: [],
          transactionTombstones: [],
          netWorthSnapshots: [],
          settings: {
            ...initialSettings,
            colorScheme: state.settings.colorScheme,
            appLockEnabled: state.settings.appLockEnabled,
            appLockBiometric: state.settings.appLockBiometric,
          },
        })),
    }),
    {
      // v2: arranque sin datos demo (v1 traía semillas USD/cuentas/tarjetas).
      name: 'expenseapp-storage-v2',
      storage: createJSONStorage(() => AsyncStorage),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<FinanceState>;
        const persistedSettings = (persisted.settings ?? {}) as Partial<AppSettings>;
        const enabledIds = Array.isArray(persistedSettings.enabledBankSourceIds)
          ? persistedSettings.enabledBankSourceIds.filter((id) => typeof id === 'string')
          : currentState.settings.enabledBankSourceIds;
        const resolved = resolveBankSources(
          enabledIds.length > 0 ? enabledIds : DEFAULT_ENABLED_BANK_SOURCE_IDS,
        );
        const safeSettings: AppSettings = {
          currency:
            typeof persistedSettings.currency === 'string'
              ? persistedSettings.currency
              : currentState.settings.currency,
          colorScheme:
            persistedSettings.colorScheme === 'light' ||
            persistedSettings.colorScheme === 'dark' ||
            persistedSettings.colorScheme === 'system'
              ? persistedSettings.colorScheme
              : currentState.settings.colorScheme,
          remindersEnabled: coerceBoolean(
            persistedSettings.remindersEnabled,
            currentState.settings.remindersEnabled,
          ),
          balancesHidden: coerceBoolean(persistedSettings.balancesHidden, false),
          balancesHiddenUpdatedAt:
            typeof persistedSettings.balancesHiddenUpdatedAt === 'string' &&
            Number.isFinite(Date.parse(persistedSettings.balancesHiddenUpdatedAt))
              ? persistedSettings.balancesHiddenUpdatedAt
              : undefined,
          enabledBankSourceIds: resolved.enabledIds,
          bankSmsShortCodes:
            Array.isArray(persistedSettings.bankSmsShortCodes) &&
            persistedSettings.bankSmsShortCodes.length > 0
              ? persistedSettings.bankSmsShortCodes.filter((c) => typeof c === 'string')
              : resolved.shortCodes.length > 0
                ? resolved.shortCodes
                : [...DEFAULT_BANK_SMS_SHORT_CODES],
          bankSmsShortCodesUpdatedAt:
            typeof persistedSettings.bankSmsShortCodesUpdatedAt === 'string' &&
            Number.isFinite(Date.parse(persistedSettings.bankSmsShortCodesUpdatedAt))
              ? persistedSettings.bankSmsShortCodesUpdatedAt
              : undefined,
          notificationPackages: mergeWatchedPackages(
            resolved.enabledIds,
            persistedSettings.notificationPackages,
          ),
          bridgeDebugEnabled: coerceBoolean(
            persistedSettings.bridgeDebugEnabled,
            currentState.settings.bridgeDebugEnabled,
          ),
          backgroundSyncEnabled: coerceBoolean(
            persistedSettings.backgroundSyncEnabled,
            currentState.settings.backgroundSyncEnabled,
          ),
          appLockEnabled: coerceBoolean(persistedSettings.appLockEnabled, false),
          appLockBiometric: coerceBoolean(persistedSettings.appLockBiometric, false),
        };

        const rawExpenseCategories =
          Array.isArray(persisted.transactionCategories) && persisted.transactionCategories.length > 0
            ? persisted.transactionCategories.filter((item) => item !== 'Salario')
            : currentState.transactionCategories;
        const storedCatalogVersion =
          typeof persisted.categoryCatalogVersion === 'number' ? persisted.categoryCatalogVersion : 0;
        const seededExpenseCategories =
          storedCatalogVersion < CATEGORY_CATALOG_VERSION
            ? appendMissingCategories(
                rawExpenseCategories,
                personalExpenseCatalog.map((item) => item.name),
              )
            : rawExpenseCategories;
        const rawIncomeCategories =
          Array.isArray(persisted.incomeCategories) && persisted.incomeCategories.length > 0
            ? persisted.incomeCategories
            : currentState.incomeCategories;

        const persistedTransactions = Array.isArray(persisted.transactions)
          ? persisted.transactions
          : currentState.transactions;
        const persistedDetections = Array.isArray(persisted.smsDetections)
          ? reconcileDetections(persisted.smsDetections, persistedTransactions)
          : currentState.smsDetections;

        return {
          ...currentState,
          ...persisted,
          transactions: persistedTransactions,
          smsDetections: persistedDetections,
          onboardingDone: coerceBoolean(persisted.onboardingDone, currentState.onboardingDone),
          transactionCategories:
            seededExpenseCategories.length > 0 ? seededExpenseCategories : currentState.transactionCategories,
          categoryCatalogVersion: Math.max(storedCatalogVersion, CATEGORY_CATALOG_VERSION),
          incomeCategories: rawIncomeCategories,
          categoryIcons: {
            ...defaultCategoryIcons,
            ...((persisted.categoryIcons as Record<string, string> | undefined) ?? {}),
          },
          ...(() => {
            const portfolio = absorbLegacyPositions(
              unionById(
                currentState.accounts,
                Array.isArray(persisted.accounts)
                  ? persisted.accounts
                      .map(sanitizeAccount)
                      .filter((item): item is FinanceAccount => item != null)
                  : [],
              ),
              Array.isArray(persisted.holdings)
                ? persisted.holdings
                    .map((item) => sanitizeInvestmentHolding(item))
                    .filter((item): item is InvestmentHolding => item != null)
                : [],
            );
            return {
              accounts: portfolio.accounts,
              holdings: portfolio.holdings,
            };
          })(),
          receivables: Array.isArray(persisted.receivables)
            ? persisted.receivables
                .map((item) => sanitizeReceivableDebt(item))
                .filter((item): item is ReceivableDebt => item != null)
            : [],
          merchantRules: Array.isArray(persisted.merchantRules)
            ? persisted.merchantRules
                .map((item) => sanitizeMerchantRule(item))
                .filter((item): item is MerchantRule => item != null)
                .slice(0, 200)
            : [],
          transactionTombstones: Array.isArray(persisted.transactionTombstones)
            ? persisted.transactionTombstones
                .map((item) => sanitizeTombstone(item))
                .filter((item): item is TransactionTombstone => item != null)
                .slice(0, 400)
            : [],
          netWorthSnapshots: Array.isArray(persisted.netWorthSnapshots)
            ? persisted.netWorthSnapshots
                .map((item) => sanitizeNetWorthSnapshot(item))
                .filter((item): item is NetWorthSnapshot => item != null)
                .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
                .slice(-120)
            : [],
          settings: safeSettings,
        };
      },
      partialize: (state) => ({
        onboardingDone: state.onboardingDone,
        transactions: state.transactions,
        transactionCategories: state.transactionCategories,
        incomeCategories: state.incomeCategories,
        categoryIcons: state.categoryIcons,
        categoryCatalogVersion: state.categoryCatalogVersion,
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
      }),
    },
  ),
);
