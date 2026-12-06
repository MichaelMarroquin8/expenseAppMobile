import { monthKey, monthKeyFromIso } from '../core/utils/format';
import { isBalanceAdjustment } from './accounts';
import { budgetSnapshots } from './budgets';
import { buildMonthlyTrend } from './insightsHistory';
import type {
  Budget,
  FinanceAccount,
  InvestmentHolding,
  PaymentCard,
  SavingsGoal,
  Transaction,
} from './models';
import { summarizeNetWorth } from './netWorth';
import { RECURRING_RULE_LABELS, summarizeRecurring } from './recurring';

export type AiAnalysisMode = 'diagnosis' | 'leaks' | 'plan';

export interface MonthlyCategoryStat {
  category: string;
  amount: number;
  sharePct: number;
  count: number;
  prevMonthAmount: number;
  deltaVsPrevPct: number | null;
}

export interface RepeatMerchantLeak {
  merchant: string;
  category: string;
  count: number;
  totalAmount: number;
  avgTicket: number;
  shareOfExpensesPct: number;
}

export interface AiMonthlyDossier {
  monthKey: string;
  monthLabel: string;
  currency: string;
  isCurrentMonth: boolean;
  daysElapsed: number;
  daysInMonth: number;
  daysRemaining: number;
  totals: {
    income: number;
    expenses: number;
    net: number;
    savingsRatePct: number | null;
    expenseCount: number;
    incomeCount: number;
    avgDailyExpense: number;
    projectedMonthEndExpenses: number | null;
    prevMonthExpenses: number;
    prevMonthIncome: number;
    deltaExpensesVsPrevPct: number | null;
    avg6mExpenses: number;
    deltaExpensesVsAvg6mPct: number | null;
  };
  liquidity: {
    netWorth: number;
    liquidAvailable: number;
    liabilities: number;
    remainingFixedThisMonth: number;
    realAvailable: number;
    monthlyFixedCommitment: number;
    dailySafeBudgetRemaining: number | null;
  };
  weekendConcentration: {
    weekendExpenses: number;
    weekdayExpenses: number;
    weekendSharePct: number;
    peakDayOfWeek: string | null;
  };
  topCategories: MonthlyCategoryStat[];
  categorySpikes: Array<{
    category: string;
    currentAmount: number;
    prevAvgAmount: number;
    increasePct: number;
  }>;
  repeatMerchants: RepeatMerchantLeak[];
  smallExpensesSummary: {
    thresholdAmount: number;
    count: number;
    totalAmount: number;
    shareOfExpensesPct: number;
  };
  largestExpenses: Array<{
    merchant: string;
    category: string;
    amount: number;
    day: number;
  }>;
  budgetsStatus: Array<{
    category: string;
    spent: number;
    limit: number;
    usedPct: number;
    status: string;
  }>;
  goalsSummary: Array<{
    title: string;
    current: number;
    target: number;
    progressPct: number;
  }>;
  activeSubscriptions: Array<{
    merchant: string;
    category: string;
    amount: number;
    frequency: string;
  }>;
  creditCardsLoad: Array<{
    alias: string;
    debt: number;
    limit: number | null;
    utilizationPct: number | null;
  }>;
}

const WEEKDAY_NAMES = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
];

const MONTH_LABEL_FORMATTER = new Intl.DateTimeFormat('es-CO', {
  month: 'long',
  year: 'numeric',
});

const round2 = (n: number): number => Math.round(n * 100) / 100;

const parseMonthKey = (key: string): { year: number; monthIndex: number } => {
  const [y, m] = key.split('-').map(Number);
  if (!y || !m) {
    const now = new Date();
    return { year: now.getFullYear(), monthIndex: now.getMonth() };
  }
  return { year: y, monthIndex: m - 1 };
};

const shiftMonth = (key: string, delta: number): string => {
  const { year, monthIndex } = parseMonthKey(key);
  return monthKey(new Date(year, monthIndex + delta, 1));
};

const capitalize = (text: string): string =>
  text.length > 0 ? text.charAt(0).toUpperCase() + text.slice(1) : text;

/**
 * Construye un dossier financiero resumido y sanitizado (sin números de cuenta,
 * sin últimos 4 dígitos, sin textos crudos de SMS ni datos personales sensibles)
 * con todas las métricas pre-calculadas para que la IA se enfoque en detectar patrones y aconsejar.
 */
export const buildAiMonthlyDossier = (input: {
  targetMonthKey: string;
  currency: string;
  transactions: Transaction[];
  accounts: FinanceAccount[];
  holdings: InvestmentHolding[];
  budgets: Budget[];
  goals: SavingsGoal[];
  cards: PaymentCard[];
  toBase: (amount: number, currencyCode: string) => number;
  ratesReady: boolean;
  now?: Date;
}): AiMonthlyDossier => {
  const now = input.now ?? new Date();
  const { year, monthIndex } = parseMonthKey(input.targetMonthKey);
  const currentMonthKey = monthKey(now);
  const isCurrentMonth = input.targetMonthKey === currentMonthKey;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const daysElapsed = isCurrentMonth ? Math.max(1, Math.min(daysInMonth, now.getDate())) : daysInMonth;
  const daysRemaining = isCurrentMonth ? Math.max(0, daysInMonth - daysElapsed) : 0;

  const monthLabel = capitalize(MONTH_LABEL_FORMATTER.format(new Date(year, monthIndex, 1)));
  const prevMonthKey = shiftMonth(input.targetMonthKey, -1);

  const ledger = input.transactions.filter(
    (tx) =>
      tx &&
      !isBalanceAdjustment(tx) &&
      (tx.type === 'expense' || tx.type === 'income') &&
      Number.isFinite(tx.amount) &&
      tx.amount > 0,
  );

  const monthTxs = ledger.filter((tx) => monthKeyFromIso(tx.occurredAt) === input.targetMonthKey);
  const prevMonthTxs = ledger.filter((tx) => monthKeyFromIso(tx.occurredAt) === prevMonthKey);

  const monthExpenses = monthTxs.filter((tx) => tx.type === 'expense');
  const monthIncomes = monthTxs.filter((tx) => tx.type === 'income');

  const expenses = round2(monthExpenses.reduce((sum, tx) => sum + tx.amount, 0));
  const income = round2(monthIncomes.reduce((sum, tx) => sum + tx.amount, 0));
  const net = round2(income - expenses);
  const savingsRatePct = income > 0 ? round2((net / income) * 100) : null;

  const prevMonthExpenses = round2(
    prevMonthTxs.filter((tx) => tx.type === 'expense').reduce((sum, tx) => sum + tx.amount, 0),
  );
  const prevMonthIncome = round2(
    prevMonthTxs.filter((tx) => tx.type === 'income').reduce((sum, tx) => sum + tx.amount, 0),
  );

  const avgDailyExpense = daysElapsed > 0 ? round2(expenses / daysElapsed) : 0;
  const projectedMonthEndExpenses =
    isCurrentMonth && expenses > 0 && daysElapsed >= 3
      ? round2((expenses / daysElapsed) * daysInMonth)
      : null;

  const trend = buildMonthlyTrend(input.transactions, 6, new Date(year, monthIndex, daysElapsed));
  const deltaExpensesVsPrevPct =
    prevMonthExpenses > 0 ? round2(((expenses - prevMonthExpenses) / prevMonthExpenses) * 100) : null;
  const deltaExpensesVsAvg6mPct =
    trend.avgExpense > 0 ? round2(((expenses - trend.avgExpense) / trend.avgExpense) * 100) : null;

  // Categorías del mes y comparación contra mes previo
  const prevByCategory = new Map<string, number>();
  for (const tx of prevMonthTxs) {
    if (tx.type !== 'expense') continue;
    prevByCategory.set(tx.category, (prevByCategory.get(tx.category) ?? 0) + tx.amount);
  }

  const catMap = new Map<string, { amount: number; count: number }>();
  for (const tx of monthExpenses) {
    const existing = catMap.get(tx.category) ?? { amount: 0, count: 0 };
    existing.amount += tx.amount;
    existing.count += 1;
    catMap.set(tx.category, existing);
  }

  const topCategories: MonthlyCategoryStat[] = [...catMap.entries()]
    .map(([category, stat]) => {
      const prevAmt = round2(prevByCategory.get(category) ?? 0);
      return {
        category,
        amount: round2(stat.amount),
        sharePct: expenses > 0 ? round2((stat.amount / expenses) * 100) : 0,
        count: stat.count,
        prevMonthAmount: prevAmt,
        deltaVsPrevPct: prevAmt > 0 ? round2(((stat.amount - prevAmt) / prevAmt) * 100) : null,
      };
    })
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 10);

  // Picos anómalos por categoría frente al promedio de los 3 meses previos
  const prior3Keys = new Set([
    shiftMonth(input.targetMonthKey, -1),
    shiftMonth(input.targetMonthKey, -2),
    shiftMonth(input.targetMonthKey, -3),
  ]);
  const priorCatTotals = new Map<string, Map<string, number>>();
  for (const tx of ledger) {
    if (tx.type !== 'expense') continue;
    const mk = monthKeyFromIso(tx.occurredAt);
    if (!prior3Keys.has(mk)) continue;
    let byMonth = priorCatTotals.get(tx.category);
    if (!byMonth) {
      byMonth = new Map();
      priorCatTotals.set(tx.category, byMonth);
    }
    byMonth.set(mk, (byMonth.get(mk) ?? 0) + tx.amount);
  }

  const categorySpikes: AiMonthlyDossier['categorySpikes'] = [];
  for (const [category, stat] of catMap.entries()) {
    const byMonth = priorCatTotals.get(category);
    if (!byMonth || byMonth.size === 0) continue;
    const prevAvg =
      [...byMonth.values()].reduce((acc, v) => acc + v, 0) / byMonth.size;
    if (prevAvg <= 0) continue;
    const increasePct = ((stat.amount - prevAvg) / prevAvg) * 100;
    if (increasePct >= 30 && stat.amount >= expenses * 0.05) {
      categorySpikes.push({
        category,
        currentAmount: round2(stat.amount),
        prevAvgAmount: round2(prevAvg),
        increasePct: round2(increasePct),
      });
    }
  }
  categorySpikes.sort((a, b) => b.increasePct - a.increasePct);

  // Comercios repetitivos (posibles gastos hormiga / fugas)
  const merchantMap = new Map<
    string,
    { merchant: string; category: string; count: number; totalAmount: number }
  >();
  for (const tx of monthExpenses) {
    const name = tx.merchant.trim() || tx.category;
    const key = name.toLowerCase();
    const cur = merchantMap.get(key) ?? {
      merchant: name,
      category: tx.category,
      count: 0,
      totalAmount: 0,
    };
    cur.count += 1;
    cur.totalAmount += tx.amount;
    merchantMap.set(key, cur);
  }

  const repeatMerchants: RepeatMerchantLeak[] = [...merchantMap.values()]
    .filter((item) => item.count >= 2)
    .map((item) => ({
      merchant: item.merchant,
      category: item.category,
      count: item.count,
      totalAmount: round2(item.totalAmount),
      avgTicket: round2(item.totalAmount / item.count),
      shareOfExpensesPct: expenses > 0 ? round2((item.totalAmount / expenses) * 100) : 0,
    }))
    .sort((a, b) => b.totalAmount - a.totalAmount)
    .slice(0, 8);

  // Gastos pequeños ("hormiga"): transacciones <= 3% del gasto total (o <= 50.000 COP / 15 USD si hay pocos gastos)
  const medianOrDefaultThreshold =
    expenses > 0
      ? Math.max(
          input.currency === 'COP' ? 35_000 : 12,
          Math.min(expenses * 0.04, input.currency === 'COP' ? 75_000 : 25),
        )
      : input.currency === 'COP'
        ? 40_000
        : 15;
  const smallTxs = monthExpenses.filter((tx) => tx.amount <= medianOrDefaultThreshold);
  const smallTotal = round2(smallTxs.reduce((sum, tx) => sum + tx.amount, 0));

  // Concentración por día de la semana (viernes, sábado, domingo vs lunes-jueves)
  const byWeekday = [0, 0, 0, 0, 0, 0, 0];
  let weekendExpenses = 0;
  let weekdayExpenses = 0;
  for (const tx of monthExpenses) {
    const d = new Date(tx.occurredAt);
    if (Number.isNaN(d.getTime())) continue;
    const dow = d.getDay();
    byWeekday[dow] += tx.amount;
    if (dow === 0 || dow === 5 || dow === 6) weekendExpenses += tx.amount;
    else weekdayExpenses += tx.amount;
  }
  const maxDayAmount = Math.max(...byWeekday);
  const peakDayOfWeek =
    maxDayAmount > 0 ? WEEKDAY_NAMES[byWeekday.indexOf(maxDayAmount)] : null;

  // 5 gastos individuales más grandes del mes
  const largestExpenses = [...monthExpenses]
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5)
    .map((tx) => {
      const d = new Date(tx.occurredAt);
      return {
        merchant: tx.merchant.trim() || tx.category,
        category: tx.category,
        amount: round2(tx.amount),
        day: Number.isNaN(d.getTime()) ? 1 : d.getDate(),
      };
    });

  // Patrimonio, liquidez, fijos pendientes y presupuesto diario restante
  const netWorth = summarizeNetWorth(
    input.accounts,
    input.holdings,
    input.currency,
    input.toBase,
    input.ratesReady,
  );
  const recurring = summarizeRecurring(input.transactions, now);
  const remainingFixedThisMonth = isCurrentMonth ? round2(recurring.remainingMonthExpenses) : 0;
  const realAvailable = round2(netWorth.liquid - remainingFixedThisMonth);
  const dailySafeBudgetRemaining =
    isCurrentMonth && daysRemaining > 0 && realAvailable > 0
      ? round2(realAvailable / daysRemaining)
      : null;

  // Presupuestos del mes
  const budgetsStatus = budgetSnapshots(input.budgets, input.transactions, input.targetMonthKey).map(
    (snap) => ({
      category: snap.label,
      spent: round2(snap.spent),
      limit: round2(snap.limit),
      usedPct: round2(snap.ratio * 100),
      status: snap.level,
    }),
  );

  // Metas de ahorro
  const goalsSummary = input.goals.slice(0, 8).map((goal) => ({
    title: goal.title,
    current: round2(goal.currentAmount),
    target: round2(goal.targetAmount),
    progressPct: goal.targetAmount > 0 ? round2((goal.currentAmount / goal.targetAmount) * 100) : 0,
  }));

  // Suscripciones / gastos fijos activos
  const activeSubscriptions = recurring.items
    .filter((item) => !item.paused && item.template.type === 'expense')
    .slice(0, 10)
    .map((item) => ({
      merchant: item.template.merchant,
      category: item.template.category,
      amount: round2(item.template.amount),
      frequency: RECURRING_RULE_LABELS[item.rule],
    }));

  // Carga de tarjetas de crédito (sin últimos 4 dígitos por privacidad)
  const accountMap = new Map(input.accounts.map((acc) => [acc.id, acc]));
  const creditCardsLoad = input.cards
    .filter((card) => card.cardType === 'credit')
    .map((card) => {
      const debtAcc = card.accountId ? accountMap.get(card.accountId) : undefined;
      const debt = debtAcc ? round2(debtAcc.balance) : 0;
      const limit = card.limit && card.limit > 0 ? round2(card.limit) : null;
      return {
        alias: card.alias,
        debt,
        limit,
        utilizationPct: limit ? round2((debt / limit) * 100) : null,
      };
    });

  return {
    monthKey: input.targetMonthKey,
    monthLabel,
    currency: input.currency,
    isCurrentMonth,
    daysElapsed,
    daysInMonth,
    daysRemaining,
    totals: {
      income,
      expenses,
      net,
      savingsRatePct,
      expenseCount: monthExpenses.length,
      incomeCount: monthIncomes.length,
      avgDailyExpense,
      projectedMonthEndExpenses,
      prevMonthExpenses,
      prevMonthIncome,
      deltaExpensesVsPrevPct,
      avg6mExpenses: round2(trend.avgExpense),
      deltaExpensesVsAvg6mPct,
    },
    liquidity: {
      netWorth: round2(netWorth.net),
      liquidAvailable: round2(netWorth.liquid),
      liabilities: round2(netWorth.liabilities),
      remainingFixedThisMonth,
      realAvailable,
      monthlyFixedCommitment: round2(recurring.monthlyExpenseCommitment),
      dailySafeBudgetRemaining,
    },
    weekendConcentration: {
      weekendExpenses: round2(weekendExpenses),
      weekdayExpenses: round2(weekdayExpenses),
      weekendSharePct: expenses > 0 ? round2((weekendExpenses / expenses) * 100) : 0,
      peakDayOfWeek,
    },
    topCategories,
    categorySpikes: categorySpikes.slice(0, 5),
    repeatMerchants,
    smallExpensesSummary: {
      thresholdAmount: round2(medianOrDefaultThreshold),
      count: smallTxs.length,
      totalAmount: smallTotal,
      shareOfExpensesPct: expenses > 0 ? round2((smallTotal / expenses) * 100) : 0,
    },
    largestExpenses,
    budgetsStatus,
    goalsSummary,
    activeSubscriptions,
    creditCardsLoad,
  };
};
