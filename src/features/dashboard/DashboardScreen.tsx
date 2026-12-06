import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '../../app/navigation/types';
import { convertToBase, getExchangeRates } from '../../backend/exchangeRates';
import { PremiumCard, Screen } from '../../components/ui';
import { formatMoney, monthKey, monthKeyFromIso } from '../../core/utils/format';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import { isBalanceAdjustment } from '../../domain/accounts';
import { budgetSnapshots } from '../../domain/budgets';
import { summarizeNetWorth } from '../../domain/netWorth';
import { summarizeRecurring } from '../../domain/recurring';
import { summarizeInstallments } from '../../domain/installments';
import { buildReminders } from '../../domain/reminders';
import { useFinanceStore } from '../../store/useFinanceStore';

const HIDDEN_AMOUNT = '••••••';

export function DashboardScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const navigation = useAppNavigation();
  const {
    transactions,
    accounts,
    holdings,
    budgets,
    goals,
    cards,
    smsDetections,
    remindersEnabled,
    balancesHidden,
    updateSettings,
    recordNetWorthSnapshot,
    currency,
  } = useFinanceStore(
    useShallow((state) => ({
      transactions: state.transactions,
      accounts: state.accounts,
      holdings: state.holdings,
      budgets: state.budgets,
      goals: state.goals,
      cards: state.cards,
      smsDetections: state.smsDetections,
      remindersEnabled: state.settings.remindersEnabled,
      balancesHidden: state.settings.balancesHidden,
      updateSettings: state.updateSettings,
      recordNetWorthSnapshot: state.recordNetWorthSnapshot,
      currency: state.settings.currency,
    })),
  );
  const [rates, setRates] = useState<Record<string, number> | null>(null);

  useEffect(() => {
    let cancelled = false;
    getExchangeRates(currency)
      .then((result) => {
        if (!cancelled) setRates(result);
      })
      .catch(() => {
        if (!cancelled) setRates({ [currency]: 1 });
      });
    return () => {
      cancelled = true;
    };
  }, [currency]);

  const toBase = useCallback(
    (amount: number, code: string): number => {
      if (code === currency) return amount;
      if (!rates) return 0;
      return convertToBase(amount, code, currency, rates) ?? 0;
    },
    [currency, rates],
  );

  const netWorth = useMemo(
    () => summarizeNetWorth(accounts, holdings, currency, toBase, Boolean(rates)),
    [accounts, currency, holdings, rates, toBase],
  );
  const recurringOverview = useMemo(
    () => summarizeRecurring(transactions),
    [transactions],
  );
  const installmentsOverview = useMemo(
    () => summarizeInstallments(transactions, { projectionMonths: 1 }),
    [transactions],
  );
  const monthlyCommitments =
    recurringOverview.remainingMonthExpenses + installmentsOverview.monthlyQuotaTotal;
  const realAvailable = netWorth.liquid - monthlyCommitments;
  const hasAnyRecurring =
    recurringOverview.activeExpenseCount > 0 ||
    recurringOverview.activeIncomeCount > 0 ||
    recurringOverview.pausedCount > 0;
  const currentMonth = monthKey();
  useEffect(() => {
    if (accounts.length === 0 || netWorth.partial) return;
    recordNetWorthSnapshot({
      monthKey: currentMonth,
      assets: netWorth.assets,
      liabilities: netWorth.liabilities,
      liquid: netWorth.liquid,
      net: netWorth.net,
      currency,
      capturedAt: new Date().toISOString(),
    });
  }, [
    accounts.length,
    currency,
    currentMonth,
    netWorth.assets,
    netWorth.liabilities,
    netWorth.liquid,
    netWorth.net,
    netWorth.partial,
    recordNetWorthSnapshot,
  ]);
  const monthBudgets = useMemo(
    () => budgetSnapshots(budgets, transactions, currentMonth),
    [budgets, currentMonth, transactions],
  );
  const reminders = useMemo(
    () =>
      remindersEnabled
        ? buildReminders({ cards, accounts, budgets, transactions, goals }, currency)
        : [],
    [accounts, budgets, cards, currency, goals, remindersEnabled, transactions],
  );
  const pendingInboxCount = useMemo(
    () =>
      smsDetections.filter(
        (det) => det.status === 'pending' && !det.duplicate && typeof det.amount === 'number' && det.amount > 0,
      ).length,
    [smsDetections],
  );
  const summary = useMemo(() => {
    const ledger = transactions.filter((tx) => !isBalanceAdjustment(tx));
    const now = new Date();
    const thisMonth = monthKey(now);
    const previous = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonth = monthKey(previous);
    let income = 0;
    let expenses = 0;
    let prevExpenses = 0;
    for (const tx of ledger) {
      const m = monthKeyFromIso(tx.occurredAt);
      if (m === thisMonth) {
        if (tx.type === 'income') income += tx.amount;
        else if (tx.type === 'expense') expenses += tx.amount;
      } else if (m === lastMonth && tx.type === 'expense') {
        prevExpenses += tx.amount;
      }
    }
    return {
      income,
      expenses,
      net: income - expenses,
      expenseVsLastMonth: prevExpenses === 0 ? 0 : ((expenses - prevExpenses) / prevExpenses) * 100,
    };
  }, [transactions]);

  const money = (amount: number) => (balancesHidden ? HIDDEN_AMOUNT : formatMoney(amount, currency));
  const tightestBudget = monthBudgets[0];
  const bottomOverlaySpacing = Math.max(insets.bottom + 88, 100);
  const spendRatio =
    summary.income > 0 ? Math.min(1, summary.expenses / summary.income) : summary.expenses > 0 ? 1 : 0;

  return (
    <Screen>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.container, { paddingBottom: bottomOverlaySpacing }]}
      >
        {/* Hero directo sobre el lienzo — sin caja pesada */}
        <View style={styles.hero}>
          <View style={styles.heroTopRow}>
            <Text style={[styles.heroLabel, { color: theme.textMuted }]}>Patrimonio neto</Text>
            <View style={styles.heroActions}>
              <Pressable
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={balancesHidden ? 'Mostrar saldos' : 'Ocultar saldos'}
                onPress={() => updateSettings({ balancesHidden: !balancesHidden })}
                style={({ pressed }) => [
                  styles.iconBtn,
                  { backgroundColor: theme.surface, borderColor: theme.border },
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  name={balancesHidden ? 'eye-off-outline' : 'eye-outline'}
                  size={17}
                  color={theme.textMuted}
                />
              </Pressable>
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ver cuentas"
            onPress={() => navigation.navigate('Accounts')}
            style={({ pressed }) => [pressed && styles.pressedSoft]}
          >
            <Text
              style={[styles.heroFigure, tabularNums, { color: theme.text }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
            >
              {money(netWorth.net)}
            </Text>

            <View style={[styles.heroMetricsRow, { borderTopColor: theme.border }]}>
              <View style={styles.heroMetric}>
                <Text style={[styles.metricLabel, { color: theme.textMuted }]}>Activos</Text>
                <Text style={[styles.metricValue, tabularNums, { color: theme.text }]} numberOfLines={1}>
                  {money(netWorth.assets)}
                </Text>
              </View>
              <View style={[styles.verticalHairline, { backgroundColor: theme.border }]} />
              <View style={styles.heroMetric}>
                <Text style={[styles.metricLabel, { color: theme.textMuted }]}>Pasivos</Text>
                <Text
                  style={[
                    styles.metricValue,
                    tabularNums,
                    { color: netWorth.liabilities > 0 ? theme.warning : theme.text },
                  ]}
                  numberOfLines={1}
                >
                  {money(netWorth.liabilities)}
                </Text>
              </View>
              <View style={[styles.verticalHairline, { backgroundColor: theme.border }]} />
              <View style={styles.heroMetric}>
                <Text style={[styles.metricLabel, { color: theme.textMuted }]}>Disponible</Text>
                <Text style={[styles.metricValue, tabularNums, { color: theme.text }]} numberOfLines={1}>
                  {money(netWorth.liquid)}
                </Text>
              </View>
            </View>

            <View style={styles.heroFooterLink}>
              <Text style={[styles.heroFooterText, { color: theme.textMuted }]}>
                {!balancesHidden && netWorth.partial ? 'Falta alguna tasa de cambio · ' : ''}
                Ver cuentas
              </Text>
              <Ionicons name="chevron-forward" size={14} color={theme.textMuted} />
            </View>
          </Pressable>
        </View>

        {pendingInboxCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Revisar movimientos detectados"
            onPress={() => navigation.navigate('Sms')}
            style={({ pressed }) => [
              styles.inboxCallout,
              { backgroundColor: theme.card, borderColor: theme.border },
              pressed && styles.pressed,
            ]}
          >
            <View style={[styles.dot, { backgroundColor: theme.primary }]} />
            <Text style={[styles.inboxCalloutText, { color: theme.text }]}>
              {pendingInboxCount === 1
                ? '1 movimiento detectado por confirmar'
                : `${pendingInboxCount} movimientos detectados por confirmar`}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
          </Pressable>
        ) : null}

        {/* Pulso del mes (toca para abrir Gráficos y evolución 6M) */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ver gráficos y evolución mensual"
          onPress={() => navigation.navigate('Insights')}
          style={({ pressed }) => [styles.cardPress, pressed && styles.pressed]}
        >
          <PremiumCard>
            <View style={styles.cardHeaderRow}>
              <Text style={[styles.cardTitle, { color: theme.text }]}>Este mes</Text>
              <View style={styles.inlineLink}>
                {summary.expenseVsLastMonth !== 0 ? (
                  <Text
                    style={[
                      styles.deltaLabel,
                      tabularNums,
                      { color: summary.expenseVsLastMonth > 0 ? theme.warning : theme.success },
                    ]}
                  >
                    {summary.expenseVsLastMonth > 0 ? '+' : ''}
                    {summary.expenseVsLastMonth.toFixed(1)}%
                  </Text>
                ) : (
                  <Text style={[styles.footCaption, { color: theme.textMuted }]}>Gráficos</Text>
                )}
                <Ionicons name="chevron-forward" size={15} color={theme.textMuted} />
              </View>
            </View>

          <View style={styles.monthSplitRow}>
            <View style={styles.monthSplitCol}>
              <Text style={[styles.metricLabel, { color: theme.textMuted }]}>Gastos</Text>
              <Text style={[styles.monthFigure, tabularNums, { color: theme.danger }]}>
                {money(summary.expenses)}
              </Text>
            </View>
            <View style={styles.monthSplitCol}>
              <Text style={[styles.metricLabel, { color: theme.textMuted }]}>Ingresos</Text>
              <Text style={[styles.monthFigure, tabularNums, { color: theme.success }]}>
                {money(summary.income)}
              </Text>
            </View>
          </View>

          <View style={[styles.ratioTrack, { backgroundColor: theme.border }]}>
            <View
              style={[
                styles.ratioFill,
                {
                  width: `${Math.round(spendRatio * 100)}%`,
                  backgroundColor: summary.expenses > summary.income && summary.income > 0 ? theme.danger : theme.primary,
                },
              ]}
            />
          </View>

          <View style={styles.monthFootRow}>
            <Text style={[styles.footCaption, { color: theme.textMuted }]}>Balance del mes</Text>
            <Text
              style={[
                styles.footValue,
                tabularNums,
                { color: summary.net >= 0 ? theme.text : theme.danger },
              ]}
            >
              {summary.net > 0 ? '+' : ''}
              {money(summary.net)}
            </Text>
          </View>
        </PremiumCard>
        </Pressable>

        {/* Disponible real después de gastos fijos pendientes y cuotas TC del mes */}
        {monthlyCommitments > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ver compromisos del mes"
            onPress={() =>
              navigation.navigate(
                recurringOverview.remainingMonthExpenses > 0 ? 'Recurring' : 'Cards',
              )
            }
            style={({ pressed }) => [styles.cardPress, pressed && styles.pressed]}
          >
            <PremiumCard>
              <View style={styles.cardHeaderRow}>
                <Text style={[styles.cardTitle, { color: theme.text }]}>Disponible real</Text>
                <View style={styles.inlineLink}>
                  <Text style={[styles.footCaption, { color: theme.textMuted }]}>
                    {recurringOverview.remainingMonthExpenses > 0 ? 'Ver fijos' : 'Ver tarjetas'}
                  </Text>
                  <Ionicons name="chevron-forward" size={15} color={theme.textMuted} />
                </View>
              </View>

              <Text
                style={[
                  styles.realAvailableFigure,
                  tabularNums,
                  { color: realAvailable >= 0 ? theme.text : theme.danger },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.78}
              >
                {money(realAvailable)}
              </Text>

              <View style={[styles.realBreakdown, { borderTopColor: theme.border }]}>
                <View style={styles.realBreakdownRow}>
                  <Text style={[styles.footCaption, { color: theme.textMuted }]}>
                    Disponible en cuentas
                  </Text>
                  <Text style={[styles.realBreakdownVal, tabularNums, { color: theme.text }]}>
                    {money(netWorth.liquid)}
                  </Text>
                </View>
                {recurringOverview.remainingMonthExpenses > 0 ? (
                  <View style={styles.realBreakdownRow}>
                    <Text style={[styles.footCaption, { color: theme.textMuted }]}>
                      Fijos pendientes ({recurringOverview.upcomingExpenses.length})
                    </Text>
                    <Text style={[styles.realBreakdownVal, tabularNums, { color: theme.danger }]}>
                      -{money(recurringOverview.remainingMonthExpenses)}
                    </Text>
                  </View>
                ) : null}
                {installmentsOverview.monthlyQuotaTotal > 0 ? (
                  <View style={styles.realBreakdownRow}>
                    <Text style={[styles.footCaption, { color: theme.textMuted }]}>
                      Cuotas TC este mes ({installmentsOverview.activePlans.length})
                    </Text>
                    <Text style={[styles.realBreakdownVal, tabularNums, { color: theme.danger }]}>
                      -{money(installmentsOverview.monthlyQuotaTotal)}
                    </Text>
                  </View>
                ) : null}
              </View>
            </PremiumCard>
          </Pressable>
        ) : hasAnyRecurring ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ver gastos fijos y recurrentes"
            onPress={() => navigation.navigate('Recurring')}
            style={({ pressed }) => [
              styles.inboxCallout,
              { backgroundColor: theme.card, borderColor: theme.border },
              pressed && styles.pressed,
            ]}
          >
            <Ionicons name="repeat-outline" size={16} color={theme.textMuted} />
            <Text style={[styles.inboxCalloutText, { color: theme.text }]}>
              Fijos del mes al día · ver recurrentes
            </Text>
            <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
          </Pressable>
        ) : null}

        {tightestBudget ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ver presupuestos"
            onPress={() => navigation.navigate('Budgets')}
            style={({ pressed }) => [styles.cardPress, pressed && styles.pressed]}
          >
            <PremiumCard>
              <View style={styles.cardHeaderRow}>
                <Text style={[styles.cardTitle, { color: theme.text }]}>Presupuesto</Text>
                <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
              </View>
              <View style={[styles.barHeader, { marginTop: 12 }]}>
                <Text style={[styles.barLabel, { color: theme.text }]}>{tightestBudget.label}</Text>
                <Text
                  style={[
                    styles.barValue,
                    tabularNums,
                    { color: tightestBudget.level === 'over' ? theme.danger : theme.textMuted },
                  ]}
                >
                  {formatMoney(tightestBudget.spent, currency)} / {formatMoney(tightestBudget.limit, currency)}
                </Text>
              </View>
              <View style={[styles.track, { backgroundColor: theme.border }]}>
                <View
                  style={[
                    styles.fill,
                    {
                      width: `${Math.max(6, Math.min(100, tightestBudget.ratio * 100))}%`,
                      backgroundColor:
                        tightestBudget.level === 'over'
                          ? theme.danger
                          : tightestBudget.level === 'warning'
                            ? theme.warning
                            : theme.primary,
                    },
                  ]}
                />
              </View>
              {monthBudgets.length > 1 ? (
                <Text style={[styles.footCaption, { color: theme.textMuted, marginTop: 8 }]}>
                  {monthBudgets.length - 1 === 1
                    ? '+ 1 presupuesto más'
                    : `+ ${monthBudgets.length - 1} presupuestos más`}
                </Text>
              ) : null}
            </PremiumCard>
          </Pressable>
        ) : null}

        {reminders.length > 0 ? (
          <PremiumCard style={styles.remindersCard}>
            <Text style={[styles.cardTitle, styles.remindersHeading, { color: theme.text }]}>Avisos</Text>
            {reminders.map((reminder, index) => (
              <View
                key={reminder.id}
                style={[
                  styles.reminderRow,
                  index > 0 && { borderTopWidth: 1, borderTopColor: theme.border },
                ]}
              >
                <View
                  style={[
                    styles.reminderDot,
                    {
                      backgroundColor:
                        reminder.tone === 'danger'
                          ? theme.danger
                          : reminder.tone === 'warning'
                            ? theme.warning
                            : theme.primary,
                    },
                  ]}
                />
                <View style={styles.reminderCopy}>
                  <Text style={[styles.reminderTitle, { color: theme.text }]}>{reminder.title}</Text>
                  <Text style={[styles.reminderBody, { color: theme.textMuted }]}>{reminder.body}</Text>
                </View>
              </View>
            ))}
          </PremiumCard>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 18,
    paddingTop: 12,
  },
  hero: {
    paddingTop: 4,
    paddingBottom: 20,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heroLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  heroActions: {
    flexDirection: 'row',
    gap: 8,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroFigure: {
    fontSize: 38,
    fontWeight: '700',
    letterSpacing: -1.3,
    marginTop: 6,
  },
  heroMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 18,
    paddingTop: 14,
    borderTopWidth: 1,
  },
  heroMetric: {
    flex: 1,
    paddingRight: 8,
  },
  verticalHairline: {
    width: 1,
    height: 28,
    marginRight: 12,
  },
  metricLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  metricValue: {
    fontSize: 14,
    fontWeight: '600',
    marginTop: 3,
  },
  heroFooterLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 14,
  },
  heroFooterText: {
    fontSize: 12,
    fontWeight: '600',
  },
  inboxCallout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  inboxCalloutText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  cardPress: {
    width: '100%',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  deltaLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  monthSplitRow: {
    flexDirection: 'row',
    gap: 16,
    marginTop: 14,
  },
  monthSplitCol: {
    flex: 1,
  },
  monthFigure: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.4,
    marginTop: 4,
  },
  ratioTrack: {
    height: 4,
    borderRadius: 999,
    overflow: 'hidden',
    marginTop: 14,
  },
  ratioFill: {
    height: '100%',
    borderRadius: 999,
  },
  monthFootRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  footCaption: {
    fontSize: 12,
    fontWeight: '500',
  },
  footValue: {
    fontSize: 13,
    fontWeight: '700',
  },
  inlineLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  realAvailableFigure: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.7,
    marginTop: 8,
  },
  realBreakdown: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  realBreakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  realBreakdownVal: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  barHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  barLabel: {
    fontWeight: '600',
    fontSize: 14,
  },
  barValue: {
    fontSize: 12,
    fontWeight: '600',
  },
  track: {
    height: 5,
    borderRadius: 999,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 999,
  },
  remindersCard: {
    padding: 0,
    overflow: 'hidden',
  },
  remindersHeading: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
  },
  reminderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  reminderDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 6,
  },
  reminderCopy: {
    flex: 1,
  },
  reminderTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  reminderBody: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 18,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.99 }],
  },
  pressedSoft: {
    opacity: 0.85,
  },
});
