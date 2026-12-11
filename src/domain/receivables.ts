import type { ReceivableDebt, ReceivablePayment } from './models';

const MONEY_EPSILON = 0.009;

export const roundMoney = (value: number): number => Math.round(value * 100) / 100;

export const moneyDiffers = (left: number, right: number): boolean =>
  Math.abs(left - right) > MONEY_EPSILON;

export const debtPaid = (debt: ReceivableDebt): number =>
  roundMoney(debt.payments.reduce((sum, payment) => sum + payment.amount, 0));

export const debtOutstanding = (debt: ReceivableDebt): number =>
  roundMoney(Math.max(0, debt.principal - debtPaid(debt)));

export const isDebtSettled = (debt: ReceivableDebt): boolean => debtOutstanding(debt) <= MONEY_EPSILON;

export const sumOutstanding = (debts: ReceivableDebt[]): number =>
  roundMoney(debts.reduce((sum, debt) => sum + debtOutstanding(debt), 0));

export const sumPaid = (debts: ReceivableDebt[]): number =>
  roundMoney(debts.reduce((sum, debt) => sum + debtPaid(debt), 0));

/** Parte del saldo de la cuenta que todavía no está asignada a una persona. */
export const unallocatedReceivable = (balance: number, debts: ReceivableDebt[]): number =>
  roundMoney(Math.max(0, balance - sumOutstanding(debts)));

export const debtsForAccount = (debts: ReceivableDebt[], accountId: string): ReceivableDebt[] =>
  debts.filter((debt) => debt.accountId === accountId);

/**
 * Subir el desglose primero consume el saldo que aún no tenía persona.
 * Bajarlo (abono, menos principal o borrar la deuda) reduce el saldo de la cuenta.
 */
export const reconcileReceivableBalance = (
  currentBalance: number,
  previous: ReceivableDebt[],
  next: ReceivableDebt[],
): number => {
  const prevTracked = sumOutstanding(previous);
  const nextTracked = sumOutstanding(next);
  const delta = roundMoney(nextTracked - prevTracked);
  if (delta > MONEY_EPSILON) {
    const unallocated = Math.max(0, currentBalance - prevTracked);
    const consumed = Math.min(unallocated, delta);
    return roundMoney(currentBalance + (delta - consumed));
  }
  if (delta < -MONEY_EPSILON) {
    return roundMoney(Math.max(0, currentBalance + delta));
  }
  return roundMoney(currentBalance);
};

const sanitizePayment = (raw: unknown): ReceivablePayment | null => {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<ReceivablePayment>;
  if (typeof item.id !== 'string' || !item.id) return null;
  if (typeof item.amount !== 'number' || !Number.isFinite(item.amount) || item.amount <= 0) return null;
  if (typeof item.occurredAt !== 'string' || Number.isNaN(new Date(item.occurredAt).getTime())) return null;
  const payment: ReceivablePayment = {
    id: item.id,
    amount: roundMoney(item.amount),
    occurredAt: item.occurredAt,
  };
  if (typeof item.note === 'string' && item.note.trim()) payment.note = item.note.trim();
  return payment;
};

/** Descarta deudas corruptas o con abonos mayores al monto prestado. */
export const normalizeReceivableDebt = (debt: ReceivableDebt): ReceivableDebt | null => {
  const personName = debt.personName?.trim?.() ?? '';
  if (!debt.id || !debt.accountId || !personName) return null;
  if (typeof debt.principal !== 'number' || !Number.isFinite(debt.principal) || debt.principal <= 0) return null;
  if (typeof debt.lentAt !== 'string' || Number.isNaN(new Date(debt.lentAt).getTime())) return null;
  const payments = (Array.isArray(debt.payments) ? debt.payments : [])
    .map((payment) => sanitizePayment(payment))
    .filter((payment): payment is ReceivablePayment => payment != null);
  const paid = payments.reduce((sum, payment) => sum + payment.amount, 0);
  if (paid - debt.principal > MONEY_EPSILON) return null;
  const normalized: ReceivableDebt = {
    id: debt.id,
    accountId: debt.accountId,
    personName,
    principal: roundMoney(debt.principal),
    lentAt: debt.lentAt,
    payments,
  };
  if (typeof debt.note === 'string' && debt.note.trim()) normalized.note = debt.note.trim();
  if (typeof debt.sourceTransactionId === 'string' && debt.sourceTransactionId.trim()) {
    normalized.sourceTransactionId = debt.sourceTransactionId.trim().slice(0, 120);
  }
  if (typeof debt.updatedAt === 'string' && Number.isFinite(Date.parse(debt.updatedAt))) {
    normalized.updatedAt = debt.updatedAt;
  }
  return normalized;
};

export const sanitizeReceivableDebt = (raw: unknown): ReceivableDebt | null => {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<ReceivableDebt>;
  if (typeof item.id !== 'string' || typeof item.accountId !== 'string') return null;
  if (typeof item.personName !== 'string' || typeof item.principal !== 'number') return null;
  if (typeof item.lentAt !== 'string') return null;
  return normalizeReceivableDebt({
    id: item.id,
    accountId: item.accountId,
    personName: item.personName,
    principal: item.principal,
    lentAt: item.lentAt,
    note: typeof item.note === 'string' ? item.note : undefined,
    sourceTransactionId:
      typeof item.sourceTransactionId === 'string' ? item.sourceTransactionId : undefined,
    payments: Array.isArray(item.payments) ? item.payments : [],
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined,
  });
};

export type SplitPreset = 'half' | 'third' | 'quarter' | 'full' | 'custom';

export interface ExpenseSplitSummary {
  totalShared: number;
  totalRecovered: number;
  totalPending: number;
  /** Parte neta real que te corresponde de este gasto. */
  yourNetShare: number;
  /** Monto aún disponible por dividir si agregas otra persona. */
  remainingSplittable: number;
  debtCount: number;
}

export const debtsForTransaction = (
  debts: ReceivableDebt[],
  transactionId: string,
): ReceivableDebt[] =>
  debts
    .filter((debt) => debt.sourceTransactionId === transactionId)
    .sort((left, right) => left.personName.localeCompare(right.personName));

export const summarizeExpenseSplit = (
  txAmount: number,
  linkedDebts: ReceivableDebt[],
): ExpenseSplitSummary => {
  const safeAmount = Number.isFinite(txAmount) && txAmount > 0 ? txAmount : 0;
  const totalShared = roundMoney(linkedDebts.reduce((sum, debt) => sum + debt.principal, 0));
  const totalRecovered = sumPaid(linkedDebts);
  const totalPending = sumOutstanding(linkedDebts);
  const yourNetShare = roundMoney(Math.max(0, safeAmount - totalShared));
  return {
    totalShared,
    totalRecovered,
    totalPending,
    yourNetShare,
    remainingSplittable: yourNetShare,
    debtCount: linkedDebts.length,
  };
};

export const computeSplitAmount = (
  totalAmount: number,
  preset: SplitPreset,
  customAmount?: number,
): number => {
  if (!Number.isFinite(totalAmount) || totalAmount <= 0) return 0;
  if (preset === 'half') return roundMoney(totalAmount / 2);
  if (preset === 'third') return roundMoney(totalAmount / 3);
  if (preset === 'quarter') return roundMoney(totalAmount / 4);
  if (preset === 'full') return roundMoney(totalAmount);
  return typeof customAmount === 'number' && Number.isFinite(customAmount) && customAmount > 0
    ? roundMoney(customAmount)
    : 0;
};

/** Nombres frecuentes de personas en Por cobrar, ordenados del más reciente al más antiguo. */
export const recentPersonNames = (debts: ReceivableDebt[], limit = 8): string[] => {
  const sorted = [...debts].sort(
    (left, right) => new Date(right.lentAt).getTime() - new Date(left.lentAt).getTime(),
  );
  const seen = new Set<string>();
  const names: string[] = [];
  for (const debt of sorted) {
    const clean = debt.personName.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(clean);
    if (names.length >= limit) break;
  }
  return names;
};
