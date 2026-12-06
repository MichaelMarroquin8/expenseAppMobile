import { monthKey } from '../core/utils/format';
import { isBalanceAdjustment } from './accounts';
import type { Transaction } from './models';

export type RecurringRule = NonNullable<Transaction['recurringRule']>;

export interface RecurringItemSummary {
  template: Transaction;
  rule: RecurringRule;
  paused: boolean;
  /** Monto normalizado a un mes para estimar el compromiso fijo mensual. */
  monthlyEquivalent: number;
  /** Próxima fecha de cobro pendiente (> hoy) o null si está pausado. */
  nextDueDate: Date | null;
  /** Días calendario hasta `nextDueDate` (>= 1) o null si está pausado. */
  daysUntilNext: number | null;
  /** Cuántas ocurrencias de este movimiento aún faltan por ejecutarse en el mes actual. */
  remainingThisMonthCount: number;
  /** Suma de las ocurrencias pendientes en lo que queda del mes actual. */
  remainingThisMonthAmount: number;
  /** Cuántas ocurrencias ya se registraron en el mes actual (incluyendo el origen si es de este mes). */
  paidThisMonthCount: number;
}

export interface UpcomingRecurringEntry {
  template: Transaction;
  dueDate: Date;
  amount: number;
}

export interface RecurringOverview {
  items: RecurringItemSummary[];
  activeExpenseCount: number;
  activeIncomeCount: number;
  pausedCount: number;
  monthlyExpenseCommitment: number;
  monthlyIncomeCommitment: number;
  /** Total de gastos fijos aún por salir en lo que queda del mes calendario actual. */
  remainingMonthExpenses: number;
  /** Total de ingresos fijos aún por entrar en lo que queda del mes calendario actual. */
  remainingMonthIncome: number;
  upcomingExpenses: UpcomingRecurringEntry[];
}

const MAX_WALK_STEPS = 4000;
const MS_PER_DAY = 86_400_000;

export const RECURRING_RULE_LABELS: Record<RecurringRule, string> = {
  daily: 'Diario',
  weekly: 'Semanal',
  monthly: 'Mensual',
};

export const startOfLocalDay = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

export const recurringDateKey = (date: Date): string => {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
};

/**
 * Avanza `step` periodos desde `origin` sin deriva en fin de mes
 * (ej. 31 ene + 1 mes = 28/29 feb, + 2 meses = 31 mar).
 */
export const advanceRecurringDate = (origin: Date, rule: RecurringRule, step: number): Date => {
  const base = startOfLocalDay(origin);
  if (step <= 0) return base;
  if (rule === 'daily') {
    return new Date(base.getFullYear(), base.getMonth(), base.getDate() + step);
  }
  if (rule === 'weekly') {
    return new Date(base.getFullYear(), base.getMonth(), base.getDate() + step * 7);
  }
  const targetMonthIndex = base.getMonth() + step;
  const targetYear = base.getFullYear() + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfMonth = new Date(targetYear, normalizedMonth + 1, 0).getDate();
  const clampedDay = Math.min(base.getDate(), lastDayOfMonth);
  return new Date(targetYear, normalizedMonth, clampedDay);
};

export const isRecurringTemplate = (tx: Transaction): tx is Transaction & { recurringRule: RecurringRule } =>
  Boolean(tx.recurring && tx.recurringRule && !tx.recurringSourceId && !isBalanceAdjustment(tx));

export const monthlyEquivalent = (amount: number, rule: RecurringRule): number => {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (rule === 'monthly') return amount;
  if (rule === 'weekly') return (amount * 52) / 12;
  return amount * 30;
};

/**
 * Marca como ya generados los periodos estrictamente anteriores a `beforeDate`
 * para que al reactivar una suscripción pausada no cree cobros retroactivos.
 */
export const skipMissedPeriodsBefore = (
  template: Transaction,
  beforeDate = new Date(),
): string[] => {
  const existing = new Set(Array.isArray(template.generatedPeriods) ? template.generatedPeriods : []);
  if (!template.recurringRule) return [...existing];
  const origin = startOfLocalDay(new Date(template.occurredAt));
  if (Number.isNaN(origin.getTime())) return [...existing];

  const cutoff = startOfLocalDay(beforeDate);
  let step = 1;
  let cursor = advanceRecurringDate(origin, template.recurringRule, step);
  while (cursor <= cutoff && step < MAX_WALK_STEPS) {
    existing.add(recurringDateKey(cursor));
    step += 1;
    cursor = advanceRecurringDate(origin, template.recurringRule, step);
  }
  return [...existing];
};

const daysBetween = (from: Date, to: Date): number =>
  Math.max(0, Math.round((startOfLocalDay(to).getTime() - startOfLocalDay(from).getTime()) / MS_PER_DAY));

/**
 * Resume todos los movimientos recurrentes y proyecta exactamente cuánto falta
 * por ejecutarse en el resto del mes calendario actual (sin contar doble el origen).
 */
export const summarizeRecurring = (
  transactions: Transaction[],
  now = new Date(),
): RecurringOverview => {
  const today = startOfLocalDay(now);
  const currentMonth = monthKey(today);
  const endOfMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  const existingIds = new Set(transactions.map((tx) => tx.id));

  const templates = transactions.filter(isRecurringTemplate);
  const items: RecurringItemSummary[] = [];
  const upcomingExpenses: UpcomingRecurringEntry[] = [];

  let activeExpenseCount = 0;
  let activeIncomeCount = 0;
  let pausedCount = 0;
  let monthlyExpenseCommitment = 0;
  let monthlyIncomeCommitment = 0;
  let remainingMonthExpenses = 0;
  let remainingMonthIncome = 0;

  for (const template of templates) {
    const rule = template.recurringRule;
    const paused = template.recurringPaused === true;
    const origin = startOfLocalDay(new Date(template.occurredAt));
    const validOrigin = !Number.isNaN(origin.getTime());
    const seenPeriods = new Set(Array.isArray(template.generatedPeriods) ? template.generatedPeriods : []);

    let paidThisMonthCount = 0;
    if (validOrigin && monthKey(origin) === currentMonth) {
      paidThisMonthCount += 1;
    }

    let remainingThisMonthCount = 0;
    let remainingThisMonthAmount = 0;
    let nextDueDate: Date | null = null;

    if (validOrigin) {
      let step = 1;
      // Saltar rápido cerca del mes actual para plantillas antiguas (evita iterar miles de días)
      if (rule === 'daily' && origin < today) {
        const roughDays = Math.floor((today.getTime() - origin.getTime()) / MS_PER_DAY) - 35;
        if (roughDays > 1) step = roughDays;
      } else if (rule === 'weekly' && origin < today) {
        const roughWeeks = Math.floor((today.getTime() - origin.getTime()) / (MS_PER_DAY * 7)) - 6;
        if (roughWeeks > 1) step = roughWeeks;
      } else if (rule === 'monthly' && origin < today) {
        const roughMonths =
          (today.getFullYear() - origin.getFullYear()) * 12 + (today.getMonth() - origin.getMonth()) - 2;
        if (roughMonths > 1) step = roughMonths;
      }

      let cursor = advanceRecurringDate(origin, rule, step);
      let guard = 0;

      while (guard < MAX_WALK_STEPS) {
        const key = recurringDateKey(cursor);
        const generatedId = `recur_${template.id}_${key}`;
        const alreadyPosted = seenPeriods.has(key) || existingIds.has(generatedId);
        const cursorMonth = monthKey(cursor);

        if (cursorMonth === currentMonth && alreadyPosted) {
          paidThisMonthCount += 1;
        }

        if (!paused && cursor > today && !alreadyPosted) {
          if (!nextDueDate) {
            nextDueDate = cursor;
          }
          if (cursor <= endOfMonth) {
            remainingThisMonthCount += 1;
            remainingThisMonthAmount += template.amount;
            if (template.type === 'expense') {
              upcomingExpenses.push({
                template,
                dueDate: cursor,
                amount: template.amount,
              });
            }
          }
        }

        // Terminar una vez pasamos fin de mes y ya conocemos la próxima fecha (o está pausado)
        if (cursor > endOfMonth && (paused || nextDueDate !== null)) {
          break;
        }

        step += 1;
        guard += 1;
        cursor = advanceRecurringDate(origin, rule, step);
      }
    }

    const monthlyEq = monthlyEquivalent(template.amount, rule);

    if (paused) {
      pausedCount += 1;
    } else if (template.type === 'expense') {
      activeExpenseCount += 1;
      monthlyExpenseCommitment += monthlyEq;
      remainingMonthExpenses += remainingThisMonthAmount;
    } else if (template.type === 'income') {
      activeIncomeCount += 1;
      monthlyIncomeCommitment += monthlyEq;
      remainingMonthIncome += remainingThisMonthAmount;
    }

    items.push({
      template,
      rule,
      paused,
      monthlyEquivalent: monthlyEq,
      nextDueDate,
      daysUntilNext: nextDueDate ? daysBetween(today, nextDueDate) : null,
      remainingThisMonthCount,
      remainingThisMonthAmount,
      paidThisMonthCount,
    });
  }

  items.sort((a, b) => {
    if (a.paused !== b.paused) return a.paused ? 1 : -1;
    const aTime = a.nextDueDate ? a.nextDueDate.getTime() : Number.MAX_SAFE_INTEGER;
    const bTime = b.nextDueDate ? b.nextDueDate.getTime() : Number.MAX_SAFE_INTEGER;
    if (aTime !== bTime) return aTime - bTime;
    return b.template.amount - a.template.amount;
  });

  upcomingExpenses.sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());

  return {
    items,
    activeExpenseCount,
    activeIncomeCount,
    pausedCount,
    monthlyExpenseCommitment,
    monthlyIncomeCommitment,
    remainingMonthExpenses,
    remainingMonthIncome,
    upcomingExpenses,
  };
};
