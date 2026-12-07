import { monthKey } from '../core/utils/format';
import { Budget, SavingsGoal, Transaction, TransactionTombstone } from './models';
import { advanceRecurringDate, recurringDateKey, startOfLocalDay } from './recurring';
import { entityTombstoneId } from './syncMerge';

const LOOKAHEAD_GUARD = 2000;
const LOOKBACK_DAYS = 93;

const occurrenceStamp = (day: Date, templateIso: string): string => {
  const template = new Date(templateIso);
  const hours = Number.isNaN(template.getTime()) ? 12 : template.getHours();
  const minutes = Number.isNaN(template.getTime()) ? 0 : template.getMinutes();
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes, 0, 0).toISOString();
};

const cloneOccurrence = (template: Transaction, day: Date, id: string): Transaction => ({
  id,
  type: template.type,
  amount: template.amount,
  currency: template.currency,
  originalAmount: template.originalAmount,
  originalCurrency: template.originalCurrency,
  exchangeRate: template.exchangeRate,
  category: template.category,
  subcategory: template.subcategory,
  note: template.note,
  tags: template.tags ?? [],
  paymentMethod: template.paymentMethod,
  cardId: template.cardId,
  accountId: template.accountId,
  destinationAccountId: template.destinationAccountId,
  merchant: template.merchant,
  occurredAt: occurrenceStamp(day, template.occurredAt),
  recurring: false,
  source: 'manual',
  recurringSourceId: template.id,
  updatedAt: new Date().toISOString(),
});

/**
 * Crea las copias vencidas de cada movimiento recurrente activo (no pausado).
 * No rellena más de unos tres meses atrás y no vuelve a crear una copia borrada:
 * el movimiento original recuerda los periodos ya generados.
 */
export const catchUpRecurring = (
  transactions: Transaction[],
  now = new Date(),
): { transactions: Transaction[]; created: Transaction[] } => {
  const created: Transaction[] = [];
  const existingIds = new Set(transactions.map((tx) => tx.id));
  const today = startOfLocalDay(now);
  const horizon = startOfLocalDay(now);
  horizon.setDate(horizon.getDate() - LOOKBACK_DAYS);
  let changed = false;

  const next = transactions.map((template) => {
    if (
      !template.recurring ||
      !template.recurringRule ||
      template.recurringSourceId ||
      template.recurringPaused
    ) {
      return template;
    }
    const origin = startOfLocalDay(new Date(template.occurredAt));
    if (Number.isNaN(origin.getTime())) return template;

    let step = 1;
    let cursor = advanceRecurringDate(origin, template.recurringRule, step);
    let guard = 0;
    while (cursor < horizon && guard < LOOKAHEAD_GUARD) {
      step += 1;
      guard += 1;
      cursor = advanceRecurringDate(origin, template.recurringRule, step);
    }

    const seen = new Set(Array.isArray(template.generatedPeriods) ? template.generatedPeriods : []);
    const periodKeys = [...seen];
    let templateChanged = false;
    while (cursor <= today && guard < LOOKAHEAD_GUARD) {
      const key = recurringDateKey(cursor);
      const id = `recur_${template.id}_${key}`;
      if (!seen.has(key)) {
        seen.add(key);
        periodKeys.push(key);
        templateChanged = true;
        if (!existingIds.has(id)) {
          created.push(cloneOccurrence(template, cursor, id));
          existingIds.add(id);
        }
      }
      step += 1;
      guard += 1;
      cursor = advanceRecurringDate(origin, template.recurringRule, step);
    }

    if (!templateChanged) return template;
    changed = true;
    return { ...template, generatedPeriods: periodKeys, updatedAt: new Date().toISOString() };
  });

  if (!changed) return { transactions, created: [] };
  const newestFirst = [...created].sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
  );
  return { transactions: [...newestFirst, ...next], created };
};

/**
 * Suma el aporte mensual una sola vez por mes, al abrir la app en un mes nuevo.
 * El mes en que se crea la meta no se cobra: solo queda marcado.
 */
export const applyMonthlyGoalContributions = (goals: SavingsGoal[], now = new Date()): SavingsGoal[] => {
  const month = monthKey(now);
  let changed = false;
  const next = goals.map((goal) => {
    const auto = goal.autoContribution;
    if (typeof auto !== 'number' || !Number.isFinite(auto) || auto <= 0) return goal;
    const stamp = typeof goal.lastAutoAppliedMonth === 'string' ? goal.lastAutoAppliedMonth : undefined;
    if (stamp === month) return goal;
    if (goal.currentAmount >= goal.targetAmount || !stamp) {
      changed = true;
      return { ...goal, lastAutoAppliedMonth: month };
    }
    if (stamp > month) return goal;
    changed = true;
    return {
      ...goal,
      currentAmount: Math.min(goal.targetAmount, goal.currentAmount + auto),
      lastAutoAppliedMonth: month,
    };
  });
  return changed ? next : goals;
};

/**
 * Al iniciar un mes nuevo, copia automáticamente los presupuestos del último mes anterior
 * que tuvo límites configurados, respetando los que el usuario ya editó o eliminó este mes.
 */
export const carryOverMonthlyBudgets = (
  budgets: Budget[],
  tombstones: TransactionTombstone[] = [],
  now = new Date(),
): Budget[] => {
  const currentMonth = monthKey(now);
  let latestPriorMonth: string | null = null;

  for (const item of budgets) {
    if (item.monthKey < currentMonth) {
      if (!latestPriorMonth || item.monthKey > latestPriorMonth) {
        latestPriorMonth = item.monthKey;
      }
    }
  }
  if (!latestPriorMonth) return budgets;

  const existingThisMonthCategories = new Set(
    budgets
      .filter((item) => item.monthKey === currentMonth)
      .map((item) => item.category.toLowerCase()),
  );
  const existingIds = new Set(budgets.map((item) => item.id));
  const tombstoneIds = new Set(tombstones.map((item) => item.id));

  const created: Budget[] = [];
  for (const prev of budgets) {
    if (prev.monthKey !== latestPriorMonth) continue;
    if (!(prev.limit > 0)) continue;
    const catKey = prev.category.toLowerCase();
    if (existingThisMonthCategories.has(catKey)) continue;

    const nextId = `budget_${currentMonth}_${catKey.replace(/\s+/g, '_')}`;
    if (existingIds.has(nextId)) continue;
    if (tombstoneIds.has(entityTombstoneId('budget', nextId))) continue;

    existingThisMonthCategories.add(catKey);
    existingIds.add(nextId);
    created.push({
      id: nextId,
      category: prev.category,
      limit: prev.limit,
      monthKey: currentMonth,
    });
  }

  return created.length > 0 ? [...budgets, ...created] : budgets;
};
