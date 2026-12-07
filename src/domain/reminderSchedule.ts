import { formatMoney } from '../core/utils/format';
import { budgetSnapshots } from './budgets';
import { cardDebt } from './cardLedger';
import { buildCardStatements } from './cardStatements';
import type { Budget, FinanceAccount, PaymentCard, SavingsGoal, Transaction } from './models';
import { summarizeRecurring } from './recurring';

export const REMINDER_PREFIX = 'fin-';
export const REMINDER_HOUR = 9;
export const REMINDER_MINUTE = 0;

const SHORT_MONTHS_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export type ScheduledReminderKind =
  | 'card_due_soon'
  | 'card_due_today'
  | 'card_cut'
  | 'recurring_expense'
  | 'goal';

export interface ScheduledReminderItem {
  identifier: string;
  kind: ScheduledReminderKind;
  fireAt: Date;
  title: string;
  body: string;
}

export interface ReminderPlanInput {
  enabled: boolean;
  currency: string;
  cards: PaymentCard[];
  accounts: FinanceAccount[];
  goals: SavingsGoal[];
  transactions: Transaction[];
  budgets?: Budget[];
  now?: Date;
}

const daysInMonth = (year: number, monthIndex: number): number =>
  new Date(year, monthIndex + 1, 0).getDate();

const atReminderTime = (year: number, monthIndex: number, day: number): Date => {
  const clamped = Math.min(Math.max(1, Math.floor(day)), daysInMonth(year, monthIndex));
  return new Date(year, monthIndex, clamped, REMINDER_HOUR, REMINDER_MINUTE, 0, 0);
};

const atReminderTimeFromDate = (date: Date, dayDelta = 0): Date =>
  new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + dayDelta,
    REMINDER_HOUR,
    REMINDER_MINUTE,
    0,
    0,
  );

/** Próxima ocurrencia futura (estrictamente > now) de un día del mes a las 9:00 a. m. */
export const nextMonthlyOccurrence = (day: number, now: Date): Date | null => {
  if (!Number.isFinite(day) || day < 1 || day > 31) return null;
  const thisMonth = atReminderTime(now.getFullYear(), now.getMonth(), day);
  if (thisMonth.getTime() > now.getTime()) return thisMonth;
  return atReminderTime(now.getFullYear(), now.getMonth() + 1, day);
};

const formatShortDayMonth = (date: Date): string =>
  `${date.getDate()} ${SHORT_MONTHS_ES[date.getMonth()]}`;

/**
 * Construye el plan exacto de recordatorios futuros a programar en el sistema operativo:
 * - Tarjetas de crédito: 2 días antes del vencimiento + el día del pago (usando el extracto real si existe) + día de corte.
 * - Gastos fijos recurrentes activos (mensuales/semanales): 1 día antes del próximo cargo.
 * - Metas activas: 3 días antes de su fecha límite (si es próxima) o el 1° del siguiente mes.
 */
export const buildScheduledReminderPlan = (input: ReminderPlanInput): ScheduledReminderItem[] => {
  if (!input.enabled) return [];
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const entries: ScheduledReminderItem[] = [];

  for (const card of input.cards) {
    if (card.cardType !== 'credit') continue;

    // 1. Corte de tarjeta
    if (typeof card.statementDay === 'number') {
      const nextCut = nextMonthlyOccurrence(card.statementDay, now);
      if (nextCut) {
        entries.push({
          identifier: `${REMINDER_PREFIX}statement-${card.id}`,
          kind: 'card_cut',
          fireAt: nextCut,
          title: `Corte de ${card.alias}`,
          body: 'Hoy corta tu tarjeta. Las compras desde mañana pasan al siguiente extracto.',
        });
      }
    }

    // 2. Fecha límite de pago (2 días antes + el mismo día)
    if (typeof card.dueDay === 'number') {
      const totalDebt = cardDebt(card, input.accounts);
      const statements = buildCardStatements(card, input.accounts, input.transactions, now);

      let targetDueDate: Date | null = null;
      let amountToPay = totalDebt;

      if (statements.hasSchedule && statements.closedCycle && !statements.closedCycle.isPaid && statements.closedCycle.dueDate) {
        targetDueDate = statements.closedCycle.dueDate;
        amountToPay = statements.closedCycle.estimatedToPay;
      } else if (statements.hasSchedule && statements.openCycle?.dueDate && totalDebt > 0) {
        targetDueDate = statements.openCycle.dueDate;
        amountToPay =
          statements.openCycle.estimatedToPay > 0
            ? statements.openCycle.estimatedToPay
            : totalDebt;
      } else if (totalDebt > 0) {
        targetDueDate = nextMonthlyOccurrence(card.dueDay, now);
        amountToPay = totalDebt;
      }

      if (targetDueDate && amountToPay > 0) {
        const dueLabel = formatShortDayMonth(targetDueDate);
        const amountLabel = formatMoney(amountToPay, input.currency);

        const twoDaysBefore = atReminderTimeFromDate(targetDueDate, -2);
        if (twoDaysBefore.getTime() > nowMs) {
          entries.push({
            identifier: `${REMINDER_PREFIX}due-soon-${card.id}`,
            kind: 'card_due_soon',
            fireAt: twoDaysBefore,
            title: `Pago de ${card.alias} en 2 días`,
            body: `Monto estimado: ${amountLabel} (vence el ${dueLabel}).`,
          });
        }

        const onDueDay = atReminderTimeFromDate(targetDueDate, 0);
        if (onDueDay.getTime() > nowMs) {
          entries.push({
            identifier: `${REMINDER_PREFIX}due-today-${card.id}`,
            kind: 'card_due_today',
            fireAt: onDueDay,
            title: `Hoy vence ${card.alias}`,
            body: `Fecha límite de pago hoy (${dueLabel}). Estimado: ${amountLabel}.`,
          });
        }
      }
    }
  }

  // 3. Gastos fijos / recurrentes activos (1 día antes del vencimiento, máx. próximos 35 días)
  const recurring = summarizeRecurring(input.transactions, now);
  const horizonMs = nowMs + 35 * 86_400_000;
  for (const item of recurring.items) {
    if (item.paused || item.template.type !== 'expense') continue;
    if (item.rule === 'daily') continue;
    if (!item.nextDueDate) continue;
    const oneDayBefore = atReminderTimeFromDate(item.nextDueDate, -1);
    if (oneDayBefore.getTime() > nowMs && oneDayBefore.getTime() <= horizonMs) {
      entries.push({
        identifier: `${REMINDER_PREFIX}rec-${item.template.id}`,
        kind: 'recurring_expense',
        fireAt: oneDayBefore,
        title: `Gasto fijo mañana · ${item.template.merchant}`,
        body: `Se acerca un cargo recurrente de ${formatMoney(item.template.amount, input.currency)}.`,
      });
    }
  }

  // 4. Metas de ahorro activas
  for (const goal of input.goals) {
    if (goal.currentAmount >= goal.targetAmount) continue;
    const remaining = Math.max(goal.targetAmount - goal.currentAmount, 0);
    const remainingLabel = formatMoney(remaining, input.currency);

    let scheduledForTarget = false;
    if (goal.targetDate) {
      const targetDate = new Date(goal.targetDate);
      if (!Number.isNaN(targetDate.getTime())) {
        const threeDaysBefore = atReminderTimeFromDate(targetDate, -3);
        if (threeDaysBefore.getTime() > nowMs && threeDaysBefore.getTime() <= horizonMs) {
          entries.push({
            identifier: `${REMINDER_PREFIX}goal-due-${goal.id}`,
            kind: 'goal',
            fireAt: threeDaysBefore,
            title: `Meta próxima · ${goal.title}`,
            body: `Quedan 3 días y faltan ${remainingLabel} para completarla.`,
          });
          scheduledForTarget = true;
        }
      }
    }

    if (!scheduledForTarget) {
      const nextFirst = nextMonthlyOccurrence(1, now);
      if (nextFirst) {
        const contribution =
          typeof goal.autoContribution === 'number' && goal.autoContribution > 0
            ? ` Aporte planeado: ${formatMoney(goal.autoContribution, input.currency)}.`
            : '';
        entries.push({
          identifier: `${REMINDER_PREFIX}goal-${goal.id}`,
          kind: 'goal',
          fireAt: nextFirst,
          title: `Meta · ${goal.title}`,
          body: `Faltan ${remainingLabel} para tu objetivo.${contribution}`,
        });
      }
    }
  }

  entries.sort((left, right) => left.fireAt.getTime() - right.fireAt.getTime());
  return entries.slice(0, 40);
};

export interface BudgetThresholdAlert {
  dedupKey: string;
  level: 'warning' | 'over';
  title: string;
  body: string;
}

/**
 * Detecta presupuestos del mes actual que cruzaron el 80 % (alerta) o el 100 % (excedido)
 * y que todavía no se notificaron este mes.
 */
export const detectBudgetThresholdAlerts = (
  budgets: Budget[],
  transactions: Transaction[],
  currency: string,
  alreadyNotifiedKeys: ReadonlySet<string>,
  now: Date = new Date(),
): BudgetThresholdAlert[] => {
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const snapshots = budgetSnapshots(budgets, transactions, monthKey);
  const alerts: BudgetThresholdAlert[] = [];

  for (const snap of snapshots) {
    if (snap.level === 'ok') continue;
    const dedupKey = `${monthKey}:${snap.category}:${snap.level}`;
    if (alreadyNotifiedKeys.has(dedupKey)) continue;

    if (snap.level === 'over') {
      alerts.push({
        dedupKey,
        level: 'over',
        title: `Presupuesto excedido · ${snap.label}`,
        body: `Llevas ${formatMoney(snap.spent, currency)} de ${formatMoney(snap.limit, currency)} (${Math.round(snap.ratio * 100)}%).`,
      });
    } else {
      alerts.push({
        dedupKey,
        level: 'warning',
        title: `Presupuesto al ${Math.round(snap.ratio * 100)}% · ${snap.label}`,
        body: `Has gastado ${formatMoney(snap.spent, currency)} de ${formatMoney(snap.limit, currency)} este mes.`,
      });
    }
  }

  return alerts;
};
