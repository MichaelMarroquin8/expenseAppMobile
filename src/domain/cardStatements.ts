import { cardDebt, cardMovements } from './cardLedger';
import { isInstallmentExpense, MAX_INSTALLMENTS } from './installments';
import { FinanceAccount, PaymentCard, Transaction } from './models';

const SHORT_MONTHS_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const round2 = (value: number): number => Math.round(value * 100) / 100;

const daysInMonth = (year: number, monthIndex: number): number =>
  new Date(year, monthIndex + 1, 0).getDate();

const clampedDay = (year: number, monthIndex: number, day: number): number =>
  Math.min(Math.max(1, Math.floor(day)), daysInMonth(year, monthIndex));

const addMonthsYm = (year: number, monthIndex: number, delta: number): { year: number; monthIndex: number } => {
  const total = year * 12 + monthIndex + delta;
  return {
    year: Math.floor(total / 12),
    monthIndex: ((total % 12) + 12) % 12,
  };
};

const endOfClampedDay = (year: number, monthIndex: number, day: number): Date =>
  new Date(year, monthIndex, clampedDay(year, monthIndex, day), 23, 59, 59, 999);

const startOfNextDay = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 0, 0, 0, 0);

const startOfDay = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);

const diffCalendarDays = (from: Date, to: Date): number =>
  Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86_400_000);

const formatShortDayMonth = (date: Date): string =>
  `${date.getDate()} ${SHORT_MONTHS_ES[date.getMonth()]}`;

/**
 * Índice entero del ciclo de facturación al que pertenece una fecha.
 * El índice corresponde a `year * 12 + monthIndex` del mes en que CIERRA ese ciclo.
 */
export const billingCycleIndexForDate = (date: Date, statementDay: number): number => {
  const y = date.getFullYear();
  const m = date.getMonth();
  const cut = clampedDay(y, m, statementDay);
  if (date.getDate() <= cut) {
    return y * 12 + m;
  }
  return y * 12 + m + 1;
};

export interface CycleInstallmentItem {
  transaction: Transaction;
  installmentNumber: number;
  totalInstallments: number;
  quota: number;
}

export interface CardStatementCycle {
  kind: 'closed' | 'open';
  cycleIndex: number;
  startDate: Date;
  endDate: Date;
  dueDate: Date | null;
  periodLabel: string;
  cutDateLabel: string;
  dueDateLabel: string | null;
  /** Días hasta el corte (para `open`) o desde el corte (negativo para `closed`). */
  daysUntilCut: number;
  /** Días hasta la fecha límite de pago (positivo = faltan días, 0 = hoy, negativo = vencido). */
  daysUntilDue: number | null;
  oneShotTotal: number;
  oneShotCount: number;
  installmentsTotal: number;
  installmentItems: CycleInstallmentItem[];
  totalCharges: number;
  paymentsApplied: number;
  /** Monto estimado pendiente por pagar de este extracto/corte. */
  estimatedToPay: number;
  /** True si el extracto cerrado ya quedó cubierto (pagos >= cargos o deuda total en 0). */
  isPaid: boolean;
}

export interface CardStatementsOverview {
  hasSchedule: boolean;
  statementDay: number | null;
  dueDay: number | null;
  closedCycle: CardStatementCycle | null;
  openCycle: CardStatementCycle | null;
  /** Qué pestaña conviene resaltar primero: `closed` si hay un extracto cerrado aún por pagar. */
  recommendedView: 'closed' | 'open';
}

const buildDueDateForCycle = (
  endDate: Date,
  statementDay: number,
  dueDay?: number,
): Date | null => {
  if (typeof dueDay !== 'number' || dueDay < 1 || dueDay > 31) return null;
  const closeYear = endDate.getFullYear();
  const closeMonth = endDate.getMonth();
  if (dueDay > statementDay) {
    return endOfClampedDay(closeYear, closeMonth, dueDay);
  }
  const next = addMonthsYm(closeYear, closeMonth, 1);
  return endOfClampedDay(next.year, next.monthIndex, dueDay);
};

const buildCycleWindow = (
  closeYear: number,
  closeMonth: number,
  statementDay: number,
): { startDate: Date; endDate: Date; cycleIndex: number } => {
  const endDate = endOfClampedDay(closeYear, closeMonth, statementDay);
  const prev = addMonthsYm(closeYear, closeMonth, -1);
  const prevEnd = endOfClampedDay(prev.year, prev.monthIndex, statementDay);
  const startDate = startOfNextDay(prevEnd);
  return {
    startDate,
    endDate,
    cycleIndex: closeYear * 12 + closeMonth,
  };
};

const evaluateCycleCharges = (
  movements: Transaction[],
  window: { startDate: Date; endDate: Date; cycleIndex: number },
  statementDay: number,
): {
  oneShotTotal: number;
  oneShotCount: number;
  installmentsTotal: number;
  installmentItems: CycleInstallmentItem[];
} => {
  let oneShotTotal = 0;
  let oneShotCount = 0;
  let installmentsTotal = 0;
  const installmentItems: CycleInstallmentItem[] = [];

  const startMs = window.startDate.getTime();
  const endMs = window.endDate.getTime();

  for (const tx of movements) {
    if (tx.type !== 'expense' || !Number.isFinite(tx.amount) || tx.amount <= 0) continue;
    const txDate = new Date(tx.occurredAt);
    const txMs = txDate.getTime();
    if (Number.isNaN(txMs)) continue;

    if (isInstallmentExpense(tx)) {
      const totalInstallments = Math.min(MAX_INSTALLMENTS, tx.installmentCount as number);
      const purchaseCycleIdx = billingCycleIndexForDate(txDate, statementDay);
      const installmentNumber = window.cycleIndex - purchaseCycleIdx + 1;
      if (installmentNumber >= 1 && installmentNumber <= totalInstallments) {
        const quota = round2(tx.amount / totalInstallments);
        installmentsTotal += quota;
        installmentItems.push({
          transaction: tx,
          installmentNumber,
          totalInstallments,
          quota,
        });
      }
    } else if (txMs >= startMs && txMs <= endMs) {
      oneShotTotal += tx.amount;
      oneShotCount += 1;
    }
  }

  installmentItems.sort((a, b) => b.quota - a.quota);

  return {
    oneShotTotal: round2(oneShotTotal),
    oneShotCount,
    installmentsTotal: round2(installmentsTotal),
    installmentItems,
  };
};

/**
 * Calcula el último extracto cerrado y el ciclo abierto en curso para una tarjeta de crédito
 * respetando su día de corte (`statementDay`) y día límite de pago (`dueDay`).
 */
export const buildCardStatements = (
  card: PaymentCard,
  accounts: FinanceAccount[],
  transactions: Transaction[],
  now: Date = new Date(),
): CardStatementsOverview => {
  if (card.cardType !== 'credit') {
    return {
      hasSchedule: false,
      statementDay: null,
      dueDay: null,
      closedCycle: null,
      openCycle: null,
      recommendedView: 'open',
    };
  }

  const statementDay =
    typeof card.statementDay === 'number' && card.statementDay >= 1 && card.statementDay <= 31
      ? Math.floor(card.statementDay)
      : null;
  const dueDay =
    typeof card.dueDay === 'number' && card.dueDay >= 1 && card.dueDay <= 31
      ? Math.floor(card.dueDay)
      : null;

  if (!statementDay) {
    return {
      hasSchedule: false,
      statementDay: null,
      dueDay,
      closedCycle: null,
      openCycle: null,
      recommendedView: 'open',
    };
  }

  const openIdx = billingCycleIndexForDate(now, statementDay);
  const openYear = Math.floor(openIdx / 12);
  const openMonth = ((openIdx % 12) + 12) % 12;

  const closedIdx = openIdx - 1;
  const closedYear = Math.floor(closedIdx / 12);
  const closedMonth = ((closedIdx % 12) + 12) % 12;

  const openWindow = buildCycleWindow(openYear, openMonth, statementDay);
  const closedWindow = buildCycleWindow(closedYear, closedMonth, statementDay);

  const openDueDate = buildDueDateForCycle(openWindow.endDate, statementDay, dueDay ?? undefined);
  const closedDueDate = buildDueDateForCycle(closedWindow.endDate, statementDay, dueDay ?? undefined);

  const movements = cardMovements(card, transactions);
  const currentDebt = cardDebt(card, accounts);

  const closedCharges = evaluateCycleCharges(movements, closedWindow, statementDay);
  const openCharges = evaluateCycleCharges(movements, openWindow, statementDay);

  const closedTotalCharges = round2(closedCharges.oneShotTotal + closedCharges.installmentsTotal);
  const openTotalCharges = round2(openCharges.oneShotTotal + openCharges.installmentsTotal);

  // Pagos recibidos después del cierre del extracto anterior (durante la ventana de pago del extracto cerrado)
  const closedEndMs = closedWindow.endDate.getTime();
  const openEndMs = openWindow.endDate.getTime();
  let paymentsSinceLastCut = 0;
  for (const tx of movements) {
    if (tx.type !== 'transfer' && tx.type !== 'card_payment') continue;
    if (!Number.isFinite(tx.amount) || tx.amount <= 0) continue;
    const txMs = new Date(tx.occurredAt).getTime();
    if (Number.isNaN(txMs)) continue;
    if (txMs > closedEndMs && txMs <= openEndMs) {
      paymentsSinceLastCut += tx.amount;
    }
  }
  paymentsSinceLastCut = round2(paymentsSinceLastCut);

  // Primero los pagos cubren el extracto cerrado; cualquier excedente abona al ciclo en curso.
  const closedPaymentsApplied = round2(Math.min(paymentsSinceLastCut, closedTotalCharges));
  const excessPaymentsForOpen = round2(Math.max(0, paymentsSinceLastCut - closedTotalCharges));

  const rawClosedRemaining = round2(Math.max(0, closedTotalCharges - closedPaymentsApplied));
  const closedEstimatedToPay = currentDebt <= 0 ? 0 : round2(Math.min(rawClosedRemaining, currentDebt));
  const closedIsPaid = closedTotalCharges === 0 || closedEstimatedToPay <= 0;

  const rawOpenRemaining = round2(Math.max(0, openTotalCharges - excessPaymentsForOpen));
  const openEstimatedToPay = currentDebt <= 0 ? 0 : round2(Math.min(rawOpenRemaining, currentDebt));

  const closedDaysUntilDue = closedDueDate ? diffCalendarDays(now, closedDueDate) : null;
  const openDaysUntilDue = openDueDate ? diffCalendarDays(now, openDueDate) : null;

  const closedCycle: CardStatementCycle = {
    kind: 'closed',
    cycleIndex: closedWindow.cycleIndex,
    startDate: closedWindow.startDate,
    endDate: closedWindow.endDate,
    dueDate: closedDueDate,
    periodLabel: `${formatShortDayMonth(closedWindow.startDate)} – ${formatShortDayMonth(closedWindow.endDate)}`,
    cutDateLabel: formatShortDayMonth(closedWindow.endDate),
    dueDateLabel: closedDueDate ? formatShortDayMonth(closedDueDate) : null,
    daysUntilCut: diffCalendarDays(now, closedWindow.endDate),
    daysUntilDue: closedDaysUntilDue,
    oneShotTotal: closedCharges.oneShotTotal,
    oneShotCount: closedCharges.oneShotCount,
    installmentsTotal: closedCharges.installmentsTotal,
    installmentItems: closedCharges.installmentItems,
    totalCharges: closedTotalCharges,
    paymentsApplied: closedPaymentsApplied,
    estimatedToPay: closedEstimatedToPay,
    isPaid: closedIsPaid,
  };

  const openCycle: CardStatementCycle = {
    kind: 'open',
    cycleIndex: openWindow.cycleIndex,
    startDate: openWindow.startDate,
    endDate: openWindow.endDate,
    dueDate: openDueDate,
    periodLabel: `${formatShortDayMonth(openWindow.startDate)} – ${formatShortDayMonth(openWindow.endDate)}`,
    cutDateLabel: formatShortDayMonth(openWindow.endDate),
    dueDateLabel: openDueDate ? formatShortDayMonth(openDueDate) : null,
    daysUntilCut: diffCalendarDays(now, openWindow.endDate),
    daysUntilDue: openDaysUntilDue,
    oneShotTotal: openCharges.oneShotTotal,
    oneShotCount: openCharges.oneShotCount,
    installmentsTotal: openCharges.installmentsTotal,
    installmentItems: openCharges.installmentItems,
    totalCharges: openTotalCharges,
    paymentsApplied: excessPaymentsForOpen,
    estimatedToPay: openEstimatedToPay,
    isPaid: openTotalCharges > 0 && openEstimatedToPay <= 0,
  };

  // Recomendamos ver el extracto cerrado si tiene saldo pendiente y aún estamos cerca o antes de su vencimiento.
  const closedStillRelevant =
    !closedIsPaid &&
    closedTotalCharges > 0 &&
    (closedDaysUntilDue === null || closedDaysUntilDue >= -7);

  return {
    hasSchedule: true,
    statementDay,
    dueDay,
    closedCycle,
    openCycle,
    recommendedView: closedStillRelevant ? 'closed' : 'open',
  };
};
