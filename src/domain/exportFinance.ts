import { sanitizeInvestmentHolding } from './investments';
import { sanitizeMerchantRule } from './merchantRules';
import { sanitizeNetWorthSnapshot } from './netWorthHistory';
import type {
  AccountKind,
  AppSettings,
  Budget,
  CardType,
  EntryType,
  FinanceAccount,
  InvestmentHolding,
  MerchantRule,
  NetWorthSnapshot,
  PaymentCard,
  ReceivableDebt,
  SavingsGoal,
  Transaction,
} from './models';
import { sanitizeReceivableDebt } from './receivables';

const cell = (value: string | number | undefined | null): string => {
  const text = value == null ? '' : String(value);
  if (/[",\n;]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
};

const accountName = (accounts: FinanceAccount[], id?: string): string =>
  accounts.find((account) => account.id === id)?.name ?? '';

export const transactionsToCsv = (transactions: Transaction[], accounts: FinanceAccount[]): string => {
  const header = [
    'fecha',
    'tipo',
    'monto',
    'moneda',
    'monto_original',
    'moneda_original',
    'categoria',
    'comercio',
    'cuenta',
    'cuenta_destino',
    'nota',
    'origen',
    'recurrente',
  ];
  const rows = [...transactions]
    .sort((a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime())
    .map((tx) =>
      [
        tx.occurredAt,
        tx.type,
        tx.amount,
        tx.currency,
        tx.originalAmount ?? '',
        tx.originalCurrency ?? '',
        tx.category,
        tx.merchant,
        accountName(accounts, tx.accountId),
        accountName(accounts, tx.destinationAccountId),
        tx.note ?? '',
        tx.source,
        tx.recurring ? tx.recurringRule ?? 'si' : '',
      ]
        .map(cell)
        .join(','),
    );
  return [header.join(','), ...rows].join('\n');
};

export type FinanceBackup = {
  exportedAt: string;
  onboardingDone: boolean;
  transactionCategories: string[];
  incomeCategories: string[];
  categoryIcons: Record<string, string>;
  accounts: FinanceAccount[];
  receivables: ReceivableDebt[];
  holdings: InvestmentHolding[];
  budgets: Budget[];
  goals: SavingsGoal[];
  cards: PaymentCard[];
  merchantRules?: MerchantRule[];
  netWorthSnapshots?: NetWorthSnapshot[];
  transactions: Transaction[];
  settings: Partial<AppSettings>;
};

export type PortableSettingsPatch = Partial<
  Pick<
    AppSettings,
    | 'currency'
    | 'colorScheme'
    | 'remindersEnabled'
    | 'balancesHidden'
    | 'balancesHiddenUpdatedAt'
    | 'enabledBankSourceIds'
    | 'bankSmsShortCodes'
    | 'bankSmsShortCodesUpdatedAt'
    | 'notificationPackages'
  >
>;

export interface SanitizedFinanceBackup {
  exportedAt: string | null;
  onboardingDone?: boolean;
  transactionCategories: string[];
  incomeCategories: string[];
  categoryIcons: Record<string, string>;
  accounts: FinanceAccount[];
  receivables: ReceivableDebt[];
  holdings: InvestmentHolding[];
  budgets: Budget[];
  goals: SavingsGoal[];
  cards: PaymentCard[];
  merchantRules: MerchantRule[];
  netWorthSnapshots: NetWorthSnapshot[];
  transactions: Transaction[];
  settings: PortableSettingsPatch;
}

export type BackupParseResult =
  | { ok: true; backup: SanitizedFinanceBackup; skippedCount: number }
  | { ok: false; error: string };

export const backupToJson = (backup: FinanceBackup): string => JSON.stringify(backup, null, 2);

const VALID_ACCOUNT_KINDS = new Set<AccountKind>([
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
const VALID_ENTRY_TYPES = new Set<EntryType>(['income', 'expense', 'transfer', 'card_payment']);
const VALID_PAYMENT_METHODS = new Set<Transaction['paymentMethod']>(['cash', 'transfer', 'card', 'wallet']);
const VALID_SOURCES = new Set<Transaction['source']>(['manual', 'sms', 'notification']);
const VALID_RECURRING_RULES = new Set<NonNullable<Transaction['recurringRule']>>([
  'daily',
  'weekly',
  'monthly',
]);
const VALID_CARD_TYPES = new Set<CardType>(['credit', 'debit']);
const VALID_COLOR_SCHEMES = new Set<AppSettings['colorScheme']>(['light', 'dark', 'system']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const safeStr = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.length <= max ? value : undefined;

const sanitizeAccountEntry = (raw: unknown): FinanceAccount | null => {
  if (!isRecord(raw)) return null;
  const id = safeStr(raw.id, 80);
  const name = safeStr(raw.name, 120)?.trim();
  if (!id || !name) return null;
  const kind =
    typeof raw.kind === 'string' && VALID_ACCOUNT_KINDS.has(raw.kind as AccountKind)
      ? (raw.kind as AccountKind)
      : 'default';
  const currency = safeStr(raw.currency, 4);
  return {
    id,
    name,
    provider: safeStr(raw.provider, 120) ?? '',
    kind,
    balance: isFiniteNumber(raw.balance) ? raw.balance : 0,
    currency: currency && currency.length >= 3 ? currency.toUpperCase() : 'COP',
    color: safeStr(raw.color, 30) || '#2B5CE6',
    icon: safeStr(raw.icon, 60),
    note: safeStr(raw.note, 500),
    last4: typeof raw.last4 === 'string' && /^\d{4}$/.test(raw.last4) ? raw.last4 : undefined,
    excludeFromTotal: typeof raw.excludeFromTotal === 'boolean' ? raw.excludeFromTotal : undefined,
    symbol: safeStr(raw.symbol, 24),
    quantity: isFiniteNumber(raw.quantity) ? raw.quantity : undefined,
    lastPrice: isFiniteNumber(raw.lastPrice) ? raw.lastPrice : undefined,
    priceCurrency: safeStr(raw.priceCurrency, 4),
    priceUpdatedAt: safeStr(raw.priceUpdatedAt, 40),
    updatedAt: safeStr(raw.updatedAt, 40),
  };
};

const sanitizeTransactionEntry = (raw: unknown): Transaction | null => {
  if (!isRecord(raw)) return null;
  const id = safeStr(raw.id, 200);
  if (!id || id.includes('/')) return null;
  if (typeof raw.type !== 'string' || !VALID_ENTRY_TYPES.has(raw.type as EntryType)) return null;
  if (!isFiniteNumber(raw.amount) || raw.amount < 0) return null;
  const currency = safeStr(raw.currency, 4);
  const category = safeStr(raw.category, 80)?.trim();
  const occurredAt = safeStr(raw.occurredAt, 40);
  if (!occurredAt || Number.isNaN(Date.parse(occurredAt))) return null;

  const tx: Transaction = {
    id,
    type: raw.type as EntryType,
    amount: raw.amount,
    currency: currency && currency.length >= 3 ? currency.toUpperCase() : 'COP',
    category: category || 'Otros',
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter((tag): tag is string => typeof tag === 'string' && tag.length <= 40).slice(0, 20)
      : [],
    paymentMethod:
      typeof raw.paymentMethod === 'string' &&
      VALID_PAYMENT_METHODS.has(raw.paymentMethod as Transaction['paymentMethod'])
        ? (raw.paymentMethod as Transaction['paymentMethod'])
        : 'cash',
    merchant: safeStr(raw.merchant, 200) ?? '',
    occurredAt,
    recurring: typeof raw.recurring === 'boolean' ? raw.recurring : false,
    source:
      typeof raw.source === 'string' && VALID_SOURCES.has(raw.source as Transaction['source'])
        ? (raw.source as Transaction['source'])
        : 'manual',
  };

  if (isFiniteNumber(raw.originalAmount)) tx.originalAmount = raw.originalAmount;
  const originalCurrency = safeStr(raw.originalCurrency, 4);
  if (originalCurrency && originalCurrency.length >= 3) tx.originalCurrency = originalCurrency.toUpperCase();
  if (isFiniteNumber(raw.exchangeRate) && raw.exchangeRate > 0) tx.exchangeRate = raw.exchangeRate;
  if (safeStr(raw.subcategory, 80)) tx.subcategory = safeStr(raw.subcategory, 80);
  if (safeStr(raw.note, 2000)) tx.note = safeStr(raw.note, 2000);
  if (safeStr(raw.cardId, 80)) tx.cardId = safeStr(raw.cardId, 80);
  if (safeStr(raw.accountId, 80)) tx.accountId = safeStr(raw.accountId, 80);
  if (safeStr(raw.destinationAccountId, 80)) tx.destinationAccountId = safeStr(raw.destinationAccountId, 80);
  if (safeStr(raw.detectionId, 500)) tx.detectionId = safeStr(raw.detectionId, 500);
  if (
    typeof raw.recurringRule === 'string' &&
    VALID_RECURRING_RULES.has(raw.recurringRule as NonNullable<Transaction['recurringRule']>)
  ) {
    tx.recurringRule = raw.recurringRule as Transaction['recurringRule'];
  }
  if (typeof raw.recurringPaused === 'boolean') tx.recurringPaused = raw.recurringPaused;
  if (safeStr(raw.recurringSourceId, 80)) tx.recurringSourceId = safeStr(raw.recurringSourceId, 80);
  if (Array.isArray(raw.generatedPeriods)) {
    tx.generatedPeriods = raw.generatedPeriods
      .filter((item): item is string => typeof item === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item))
      .slice(0, 200);
  }
  if (
    typeof raw.installmentCount === 'number' &&
    Number.isInteger(raw.installmentCount) &&
    raw.installmentCount >= 2 &&
    raw.installmentCount <= 60
  ) {
    tx.installmentCount = raw.installmentCount;
  }
  if (safeStr(raw.updatedAt, 40)) tx.updatedAt = safeStr(raw.updatedAt, 40);
  return tx;
};

const sanitizeBudgetEntry = (raw: unknown): Budget | null => {
  if (!isRecord(raw)) return null;
  const id = safeStr(raw.id, 100);
  const category = safeStr(raw.category, 80)?.trim();
  const monthKey = safeStr(raw.monthKey, 10);
  if (!id || !category || !monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) return null;
  if (!isFiniteNumber(raw.limit) || raw.limit <= 0) return null;
  const budget: Budget = { id, category, limit: raw.limit, monthKey };
  const updatedAt = safeStr(raw.updatedAt, 40);
  if (updatedAt) budget.updatedAt = updatedAt;
  return budget;
};

const sanitizeGoalEntry = (raw: unknown): SavingsGoal | null => {
  if (!isRecord(raw)) return null;
  const id = safeStr(raw.id, 100);
  const title = safeStr(raw.title, 120)?.trim();
  if (!id || !title) return null;
  if (!isFiniteNumber(raw.targetAmount) || raw.targetAmount <= 0) return null;
  const currentAmount = isFiniteNumber(raw.currentAmount) && raw.currentAmount >= 0 ? raw.currentAmount : 0;
  return {
    id,
    title,
    targetAmount: raw.targetAmount,
    currentAmount: Math.min(currentAmount, raw.targetAmount),
    targetDate: safeStr(raw.targetDate, 40),
    autoContribution:
      isFiniteNumber(raw.autoContribution) && raw.autoContribution > 0 ? raw.autoContribution : undefined,
    lastAutoAppliedMonth: safeStr(raw.lastAutoAppliedMonth, 10),
  };
};

const sanitizeCardEntry = (raw: unknown): PaymentCard | null => {
  if (!isRecord(raw)) return null;
  const id = safeStr(raw.id, 100);
  const alias = safeStr(raw.alias, 100)?.trim();
  const bank = safeStr(raw.bank, 80)?.trim();
  const last4 = typeof raw.last4 === 'string' && /^\d{4}$/.test(raw.last4) ? raw.last4 : null;
  if (!id || !alias || !bank || !last4) return null;
  const cardType: CardType =
    typeof raw.cardType === 'string' && VALID_CARD_TYPES.has(raw.cardType as CardType)
      ? (raw.cardType as CardType)
      : 'credit';
  return {
    id,
    alias,
    bank,
    cardType,
    last4,
    color: safeStr(raw.color, 30) || '#2B5CE6',
    icon: safeStr(raw.icon, 60) || 'card-outline',
    accountId: safeStr(raw.accountId, 80),
    limit: isFiniteNumber(raw.limit) && raw.limit > 0 ? raw.limit : undefined,
    statementDay:
      isFiniteNumber(raw.statementDay) && raw.statementDay >= 1 && raw.statementDay <= 31
        ? Math.floor(raw.statementDay)
        : undefined,
    dueDay:
      isFiniteNumber(raw.dueDay) && raw.dueDay >= 1 && raw.dueDay <= 31
        ? Math.floor(raw.dueDay)
        : undefined,
  };
};

const sanitizePortableSettings = (raw: unknown): PortableSettingsPatch => {
  if (!isRecord(raw)) return {};
  const patch: PortableSettingsPatch = {};
  const currency = safeStr(raw.currency, 4);
  if (currency && currency.length >= 3) patch.currency = currency.toUpperCase();
  if (typeof raw.colorScheme === 'string' && VALID_COLOR_SCHEMES.has(raw.colorScheme as AppSettings['colorScheme'])) {
    patch.colorScheme = raw.colorScheme as AppSettings['colorScheme'];
  }
  if (typeof raw.remindersEnabled === 'boolean') patch.remindersEnabled = raw.remindersEnabled;
  if (typeof raw.balancesHidden === 'boolean') patch.balancesHidden = raw.balancesHidden;
  const balancesHiddenUpdatedAt = safeStr(raw.balancesHiddenUpdatedAt, 40);
  if (balancesHiddenUpdatedAt && Number.isFinite(Date.parse(balancesHiddenUpdatedAt))) {
    patch.balancesHiddenUpdatedAt = balancesHiddenUpdatedAt;
  }
  if (Array.isArray(raw.enabledBankSourceIds)) {
    const ids = raw.enabledBankSourceIds.filter((v): v is string => typeof v === 'string' && v.length <= 40);
    if (ids.length > 0) patch.enabledBankSourceIds = ids;
  }
  if (Array.isArray(raw.bankSmsShortCodes)) {
    patch.bankSmsShortCodes = raw.bankSmsShortCodes.filter(
      (v): v is string => typeof v === 'string' && v.length <= 40,
    );
  }
  const shortCodesUpdatedAt = safeStr(raw.bankSmsShortCodesUpdatedAt, 40);
  if (shortCodesUpdatedAt && Number.isFinite(Date.parse(shortCodesUpdatedAt))) {
    patch.bankSmsShortCodesUpdatedAt = shortCodesUpdatedAt;
  }
  if (Array.isArray(raw.notificationPackages)) {
    patch.notificationPackages = raw.notificationPackages.filter(
      (v): v is string => typeof v === 'string' && v.length <= 120,
    );
  }
  // Nunca importamos appLockEnabled ni appLockBiometric (son ajustes locales del dispositivo).
  return patch;
};

const stripWrapperNoise = (rawText: string): string => {
  let cleaned = rawText.replace(/^\uFEFF/, '').trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return cleaned;
};

const sanitizeArray = <T>(
  input: unknown,
  limit: number,
  mapper: (entry: unknown) => T | null,
): { items: T[]; skipped: number } => {
  if (!Array.isArray(input)) return { items: [], skipped: 0 };
  const items: T[] = [];
  let skipped = 0;
  for (const entry of input.slice(0, limit)) {
    const clean = mapper(entry);
    if (clean) items.push(clean);
    else skipped += 1;
  }
  return { items, skipped };
};

/**
 * Parsea y sanitiza un respaldo JSON de ExpenseApp antes de aplicarlo al store.
 * Protege contra JSON malformado, campos corruptos y nunca toca la configuración local de PIN/biometría.
 */
export const parseAndValidateBackup = (rawText: string): BackupParseResult => {
  const cleaned = stripWrapperNoise(rawText);
  if (!cleaned) {
    return { ok: false, error: 'Pega el texto completo del respaldo JSON para analizarlo.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return {
      ok: false,
      error: 'El texto no es un JSON válido. Verifica que esté completo desde "{" hasta "}".',
    };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: 'El respaldo debe ser un objeto JSON exportado por ExpenseApp.' };
  }

  if (!Array.isArray(parsed.accounts) && !Array.isArray(parsed.transactions)) {
    return {
      ok: false,
      error: 'No encontramos cuentas ni movimientos en este JSON. ¿Seguro que es un respaldo de ExpenseApp?',
    };
  }

  const accountsRes = sanitizeArray(parsed.accounts, 500, sanitizeAccountEntry);
  const transactionsRes = sanitizeArray(parsed.transactions, 50_000, sanitizeTransactionEntry);
  const budgetsRes = sanitizeArray(parsed.budgets, 2000, sanitizeBudgetEntry);
  const goalsRes = sanitizeArray(parsed.goals, 500, sanitizeGoalEntry);
  const cardsRes = sanitizeArray(parsed.cards, 200, sanitizeCardEntry);
  const receivablesRes = sanitizeArray(parsed.receivables, 2000, sanitizeReceivableDebt);
  const holdingsRes = sanitizeArray(parsed.holdings, 2000, sanitizeInvestmentHolding);
  const merchantRulesRes = sanitizeArray(parsed.merchantRules, 200, sanitizeMerchantRule);
  const netWorthSnapshotsRes = sanitizeArray(parsed.netWorthSnapshots, 120, sanitizeNetWorthSnapshot);

  const transactionCategories = Array.isArray(parsed.transactionCategories)
    ? [
        ...new Set(
          parsed.transactionCategories
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 80)
            .map((v) => v.trim()),
        ),
      ].slice(0, 300)
    : [];

  const incomeCategories = Array.isArray(parsed.incomeCategories)
    ? [
        ...new Set(
          parsed.incomeCategories
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 80)
            .map((v) => v.trim()),
        ),
      ].slice(0, 300)
    : [];

  const categoryIcons: Record<string, string> = {};
  if (isRecord(parsed.categoryIcons)) {
    for (const [key, val] of Object.entries(parsed.categoryIcons)) {
      if (key.length <= 80 && typeof val === 'string' && val.length <= 60) {
        categoryIcons[key] = val;
      }
    }
  }

  const skippedCount =
    accountsRes.skipped +
    transactionsRes.skipped +
    budgetsRes.skipped +
    goalsRes.skipped +
    cardsRes.skipped +
    receivablesRes.skipped +
    holdingsRes.skipped +
    merchantRulesRes.skipped +
    netWorthSnapshotsRes.skipped;

  const exportedAt =
    typeof parsed.exportedAt === 'string' && !Number.isNaN(Date.parse(parsed.exportedAt))
      ? parsed.exportedAt
      : null;

  return {
    ok: true,
    skippedCount,
    backup: {
      exportedAt,
      onboardingDone: typeof parsed.onboardingDone === 'boolean' ? parsed.onboardingDone : undefined,
      transactionCategories,
      incomeCategories,
      categoryIcons,
      accounts: accountsRes.items,
      receivables: receivablesRes.items,
      holdings: holdingsRes.items,
      budgets: budgetsRes.items,
      goals: goalsRes.items,
      cards: cardsRes.items,
      merchantRules: merchantRulesRes.items,
      netWorthSnapshots: netWorthSnapshotsRes.items.sort((a, b) => a.monthKey.localeCompare(b.monthKey)),
      transactions: transactionsRes.items,
      settings: sanitizePortableSettings(parsed.settings),
    },
  };
};
