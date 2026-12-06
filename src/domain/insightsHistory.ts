import { monthKey, monthKeyFromIso } from '../core/utils/format';
import { isBalanceAdjustment } from './accounts';
import type { Transaction } from './models';

export interface MonthlyTrendPoint {
  monthKey: string;
  /** Offset hacia atrás desde el mes actual (0 = mes actual, 5 = hace 5 meses). */
  offsetFromCurrent: number;
  shortLabel: string;
  fullLabel: string;
  income: number;
  expense: number;
  net: number;
  /** Porcentaje de ahorro sobre ingresos (`(income - expense) / income * 100`), o null si no hubo ingresos. */
  savingsRate: number | null;
  isCurrentMonth: boolean;
}

export interface MonthlyTrendSummary {
  /** Orden cronológico: del más antiguo (izquierda) al mes actual (derecha). */
  points: MonthlyTrendPoint[];
  maxBarValue: number;
  /** Promedio mensual de gastos en los meses previos con actividad (o todos los activos si solo hay mes actual). */
  avgExpense: number;
  /** Promedio mensual de ingresos en los meses previos con actividad (o todos los activos si solo hay mes actual). */
  avgIncome: number;
  /** Variación porcentual del gasto del mes actual frente al promedio histórico, o null si no hay base. */
  currentExpenseVsAvgPct: number | null;
  totalNet: number;
  hasHistory: boolean;
}

const SHORT_MONTH_FORMATTER = new Intl.DateTimeFormat('es-CO', { month: 'short' });
const FULL_MONTH_FORMATTER = new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric' });

const capitalize = (value: string): string =>
  value.length === 0 ? value : value.charAt(0).toUpperCase() + value.slice(1);

const formatShortMonth = (date: Date): string =>
  capitalize(SHORT_MONTH_FORMATTER.format(date).replace(/\.$/, ''));

const formatFullMonth = (date: Date): string => capitalize(FULL_MONTH_FORMATTER.format(date));

const averagePositive = (values: number[]): number => {
  const active = values.filter((value) => value > 0);
  if (active.length === 0) return 0;
  return active.reduce((acc, value) => acc + value, 0) / active.length;
};

/**
 * Construye la serie histórica de los últimos `monthsCount` meses (por defecto 6),
 * excluyendo ajustes de saldo, transferencias y pagos de tarjeta.
 */
export const buildMonthlyTrend = (
  transactions: Transaction[],
  monthsCount = 6,
  now = new Date(),
): MonthlyTrendSummary => {
  const safeCount = Math.max(1, Math.min(24, Math.floor(monthsCount)));
  const buckets = new Map<string, { income: number; expense: number }>();
  const descriptors: Array<{ key: string; offset: number; date: Date }> = [];

  for (let offset = safeCount - 1; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const key = monthKey(date);
    descriptors.push({ key, offset, date });
    buckets.set(key, { income: 0, expense: 0 });
  }

  for (const tx of transactions) {
    if (!tx || isBalanceAdjustment(tx)) continue;
    if (tx.type !== 'income' && tx.type !== 'expense') continue;
    if (!Number.isFinite(tx.amount) || tx.amount <= 0) continue;
    const key = monthKeyFromIso(tx.occurredAt);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    if (tx.type === 'income') bucket.income += tx.amount;
    else bucket.expense += tx.amount;
  }

  const points: MonthlyTrendPoint[] = descriptors.map(({ key, offset, date }) => {
    const bucket = buckets.get(key) ?? { income: 0, expense: 0 };
    const net = bucket.income - bucket.expense;
    const savingsRate = bucket.income > 0 ? (net / bucket.income) * 100 : null;
    return {
      monthKey: key,
      offsetFromCurrent: offset,
      shortLabel: formatShortMonth(date),
      fullLabel: formatFullMonth(date),
      income: bucket.income,
      expense: bucket.expense,
      net,
      savingsRate,
      isCurrentMonth: offset === 0,
    };
  });

  const maxBarValue = points.reduce(
    (max, item) => Math.max(max, item.income, item.expense),
    0,
  );

  // Para el promedio de referencia usamos los meses cerrados previos con actividad;
  // si el usuario acaba de empezar y solo tiene el mes actual, caemos al total activo.
  const priorPoints = points.slice(0, -1);
  const priorAvgExpense = averagePositive(priorPoints.map((item) => item.expense));
  const avgExpense =
    priorAvgExpense > 0 ? priorAvgExpense : averagePositive(points.map((item) => item.expense));

  const priorAvgIncome = averagePositive(priorPoints.map((item) => item.income));
  const avgIncome =
    priorAvgIncome > 0 ? priorAvgIncome : averagePositive(points.map((item) => item.income));

  const currentPoint = points[points.length - 1];
  const currentExpenseVsAvgPct =
    priorAvgExpense > 0 && currentPoint
      ? ((currentPoint.expense - priorAvgExpense) / priorAvgExpense) * 100
      : null;

  const totalNet = points.reduce((acc, item) => acc + item.net, 0);
  const hasHistory = points.some((item) => item.income > 0 || item.expense > 0);

  return {
    points,
    maxBarValue,
    avgExpense,
    avgIncome,
    currentExpenseVsAvgPct,
    totalNet,
    hasHistory,
  };
};
