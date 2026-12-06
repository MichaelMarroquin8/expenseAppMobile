import { normalizeAccountKind } from './accounts';
import { FinanceAccount, PaymentCard, Transaction } from './models';

export const MAX_INSTALLMENTS = 60;
export const INSTALLMENT_PRESETS = [1, 2, 3, 6, 12, 24] as const;

export type InstallmentStatus = 'upcoming' | 'active' | 'completed';

export interface InstallmentPlanSummary {
  transaction: Transaction;
  totalInstallments: number;
  monthlyQuota: number;
  /** Número de cuota del mes de referencia (1..N si activa, 0 si futura, N si finalizada). */
  currentInstallment: number;
  /** Cuotas restantes incluyendo la del mes actual. */
  remainingIncludingCurrent: number;
  /** Cuotas que quedarán después de pagar la del mes actual. */
  remainingAfterCurrent: number;
  /** Saldo estimado pendiente (incluyendo la cuota del mes actual). */
  remainingAmount: number;
  progressRatio: number;
  status: InstallmentStatus;
  startMonthKey: string;
  endMonthKey: string;
}

export interface InstallmentMonthProjection {
  monthKey: string;
  label: string;
  totalQuota: number;
  activeCount: number;
}

export interface InstallmentOverview {
  activePlans: InstallmentPlanSummary[];
  completedPlans: InstallmentPlanSummary[];
  monthlyQuotaTotal: number;
  totalRemainingDebt: number;
  upcomingMonths: InstallmentMonthProjection[];
}

const SHORT_MONTHS_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const round2 = (value: number): number => Math.round(value * 100) / 100;

const pad2 = (value: number): string => String(value).padStart(2, '0');

const toMonthKey = (year: number, monthIndex: number): string => `${year}-${pad2(monthIndex + 1)}`;

const addMonthsToYm = (year: number, monthIndex: number, delta: number): { year: number; monthIndex: number } => {
  const total = year * 12 + monthIndex + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonthIndex = ((total % 12) + 12) % 12;
  return { year: nextYear, monthIndex: nextMonthIndex };
};

export const normalizeInstallmentCount = (value?: number | null): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const integer = Math.floor(value);
  if (integer < 2) return undefined;
  return Math.min(MAX_INSTALLMENTS, integer);
};

export const isInstallmentExpense = (tx: Transaction): boolean =>
  tx.type === 'expense' &&
  typeof tx.installmentCount === 'number' &&
  Number.isInteger(tx.installmentCount) &&
  tx.installmentCount >= 2 &&
  Number.isFinite(tx.amount) &&
  tx.amount > 0;

export const isCreditCardAccount = (
  accountId: string | undefined,
  accounts: FinanceAccount[],
  cards: PaymentCard[],
): boolean => {
  if (!accountId) return false;
  const account = accounts.find((item) => item.id === accountId);
  if (account && normalizeAccountKind(account.kind) === 'credit_card') return true;
  return cards.some((card) => card.cardType === 'credit' && card.accountId === accountId);
};

/**
 * Calcula el avance de una compra a cuotas para un mes de referencia (por defecto el mes actual).
 * La cuota 1 corresponde al mes de la compra (`occurredAt`), la cuota 2 al mes siguiente, etc.
 */
export const installmentProgress = (
  tx: Transaction,
  referenceDate: Date = new Date(),
): InstallmentPlanSummary | null => {
  if (!isInstallmentExpense(tx)) return null;
  const parsed = new Date(tx.occurredAt);
  if (Number.isNaN(parsed.getTime())) return null;

  const totalInstallments = Math.min(MAX_INSTALLMENTS, tx.installmentCount as number);
  const monthlyQuota = round2(tx.amount / totalInstallments);

  const startYear = parsed.getFullYear();
  const startMonth = parsed.getMonth();
  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth();

  const offset = (refYear - startYear) * 12 + (refMonth - startMonth);
  const startMonthKey = toMonthKey(startYear, startMonth);
  const endYm = addMonthsToYm(startYear, startMonth, totalInstallments - 1);
  const endMonthKey = toMonthKey(endYm.year, endYm.monthIndex);

  if (offset < 0) {
    return {
      transaction: tx,
      totalInstallments,
      monthlyQuota,
      currentInstallment: 0,
      remainingIncludingCurrent: totalInstallments,
      remainingAfterCurrent: totalInstallments,
      remainingAmount: round2(tx.amount),
      progressRatio: 0,
      status: 'upcoming',
      startMonthKey,
      endMonthKey,
    };
  }

  if (offset >= totalInstallments) {
    return {
      transaction: tx,
      totalInstallments,
      monthlyQuota,
      currentInstallment: totalInstallments,
      remainingIncludingCurrent: 0,
      remainingAfterCurrent: 0,
      remainingAmount: 0,
      progressRatio: 1,
      status: 'completed',
      startMonthKey,
      endMonthKey,
    };
  }

  const currentInstallment = offset + 1;
  const remainingIncludingCurrent = totalInstallments - offset;
  const remainingAfterCurrent = Math.max(0, remainingIncludingCurrent - 1);
  const remainingAmount = Math.min(round2(tx.amount), round2(monthlyQuota * remainingIncludingCurrent));

  return {
    transaction: tx,
    totalInstallments,
    monthlyQuota,
    currentInstallment,
    remainingIncludingCurrent,
    remainingAfterCurrent,
    remainingAmount,
    progressRatio: currentInstallment / totalInstallments,
    status: 'active',
    startMonthKey,
    endMonthKey,
  };
};

export interface SummarizeInstallmentsOptions {
  accountId?: string;
  cardId?: string;
  now?: Date;
  projectionMonths?: number;
}

const matchesScope = (tx: Transaction, accountId?: string, cardId?: string): boolean => {
  if (!accountId && !cardId) return true;
  if (cardId && tx.cardId === cardId) return true;
  if (accountId && tx.accountId === accountId) return true;
  return false;
};

export const summarizeInstallments = (
  transactions: Transaction[],
  options: SummarizeInstallmentsOptions = {},
): InstallmentOverview => {
  const now = options.now ?? new Date();
  const projectionMonths = Math.max(1, Math.min(12, options.projectionMonths ?? 4));
  const scoped = transactions.filter(
    (tx) => isInstallmentExpense(tx) && matchesScope(tx, options.accountId, options.cardId),
  );

  const activePlans: InstallmentPlanSummary[] = [];
  const completedPlans: InstallmentPlanSummary[] = [];

  for (const tx of scoped) {
    const plan = installmentProgress(tx, now);
    if (!plan) continue;
    if (plan.status === 'active') {
      activePlans.push(plan);
    } else if (plan.status === 'completed') {
      completedPlans.push(plan);
    }
  }

  activePlans.sort((a, b) => {
    if (b.monthlyQuota !== a.monthlyQuota) return b.monthlyQuota - a.monthlyQuota;
    return b.remainingIncludingCurrent - a.remainingIncludingCurrent;
  });

  const monthlyQuotaTotal = round2(activePlans.reduce((sum, item) => sum + item.monthlyQuota, 0));
  const totalRemainingDebt = round2(activePlans.reduce((sum, item) => sum + item.remainingAmount, 0));

  const upcomingMonths: InstallmentMonthProjection[] = [];
  const baseYear = now.getFullYear();
  const baseMonth = now.getMonth();

  for (let i = 0; i < projectionMonths; i += 1) {
    const ym = addMonthsToYm(baseYear, baseMonth, i);
    const probe = new Date(ym.year, ym.monthIndex, 15, 12, 0, 0);
    let totalQuota = 0;
    let activeCount = 0;

    for (const tx of scoped) {
      const plan = installmentProgress(tx, probe);
      if (plan && plan.status === 'active') {
        totalQuota += plan.monthlyQuota;
        activeCount += 1;
      }
    }

    upcomingMonths.push({
      monthKey: toMonthKey(ym.year, ym.monthIndex),
      label: i === 0 ? 'Este mes' : `${SHORT_MONTHS_ES[ym.monthIndex]} ${String(ym.year).slice(-2)}`,
      totalQuota: round2(totalQuota),
      activeCount,
    });
  }

  return {
    activePlans,
    completedPlans,
    monthlyQuotaTotal,
    totalRemainingDebt,
    upcomingMonths,
  };
};
