import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '../../app/navigation/types';
import { convertToBase, getExchangeRates } from '../../backend/exchangeRates';
import { NetWorthChartCard } from '../../components/NetWorthChartCard';
import { PremiumCard, Screen } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { inkSeries, tabularNums } from '../../core/theme/tokens';
import { formatMoney, monthKey } from '../../core/utils/format';
import { buildMonthlyTrend, type MonthlyTrendPoint } from '../../domain/insightsHistory';
import { summarizeNetWorth } from '../../domain/netWorth';
import { useFinanceStore } from '../../store/useFinanceStore';
import type { CategoryPeriodParams } from './CategoryPeriodScreen';
import { EntryKind, PeriodMode, transactionMatchesPeriod } from './period';

interface CategorySlice {
  category: string;
  amount: number;
  percent: number;
  color: string;
  icon: string;
  synthetic?: boolean;
}

const CHART_COLORS: readonly string[] = inkSeries;
const BAR_PLOT_HEIGHT = 112;

const SHORT_MONTH_YEAR_FORMATTER = new Intl.DateTimeFormat('es-CO', {
  month: 'short',
  year: '2-digit',
});

const formatCompactTotal = (value: number, currency: string): string => {
  if (currency === 'COP' || currency === 'CLP') {
    if (value >= 1_000_000) {
      const millions = value / 1_000_000;
      const rounded = millions >= 10 ? millions.toFixed(0) : millions.toFixed(1).replace('.', ',');
      return `$${rounded} M`;
    }
    if (value >= 1_000) {
      return `$${(value / 1_000).toFixed(0)} mil`;
    }
  }
  return formatMoney(value, currency);
};

const DonutChart = ({
  slices,
  totalLabel,
  totalColor,
  emptyColor,
  trackColor,
}: {
  slices: CategorySlice[];
  totalLabel: string;
  totalColor: string;
  emptyColor: string;
  trackColor: string;
}) => {
  const size = 144;
  const strokeWidth = 20;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <View style={styles.donutWrap}>
      <Svg width={size} height={size}>
        <G rotation="-90" origin={`${size / 2}, ${size / 2}`}>
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={trackColor}
            strokeWidth={strokeWidth}
            fill="transparent"
          />
          {slices.length === 0 ? (
            <Circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              stroke={emptyColor}
              strokeWidth={strokeWidth}
              fill="transparent"
              strokeDasharray={`${circumference} ${circumference}`}
            />
          ) : (
            slices.map((slice) => {
              const length = (slice.percent / 100) * circumference;
              const circle = (
                <Circle
                  key={slice.category}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  stroke={slice.color}
                  strokeWidth={strokeWidth}
                  fill="transparent"
                  strokeDasharray={`${length} ${circumference - length}`}
                  strokeDashoffset={-offset}
                  strokeLinecap="butt"
                />
              );
              offset += length;
              return circle;
            })
          )}
        </G>
      </Svg>
      <View style={styles.donutCenter}>
        <Text style={[styles.donutTotal, tabularNums, { color: totalColor }]} numberOfLines={2}>
          {totalLabel}
        </Text>
      </View>
    </View>
  );
};

export function InsightsScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const navigation = useAppNavigation();
  const {
    transactions,
    accounts,
    holdings,
    netWorthSnapshots,
    recordNetWorthSnapshot,
    balancesHidden,
    currency,
    categoryIcons,
  } = useFinanceStore(
    useShallow((state) => ({
      transactions: state.transactions,
      accounts: state.accounts,
      holdings: state.holdings,
      netWorthSnapshots: state.netWorthSnapshots,
      recordNetWorthSnapshot: state.recordNetWorthSnapshot,
      balancesHidden: state.settings.balancesHidden,
      currency: state.settings.currency,
      categoryIcons: state.categoryIcons,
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

  const currentMonthKey = monthKey();
  useEffect(() => {
    if (accounts.length === 0 || netWorth.partial) return;
    recordNetWorthSnapshot({
      monthKey: currentMonthKey,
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
    currentMonthKey,
    netWorth.assets,
    netWorth.liabilities,
    netWorth.liquid,
    netWorth.net,
    netWorth.partial,
    recordNetWorthSnapshot,
  ]);

  const [kind, setKind] = useState<EntryKind>('expense');
  const [periodMode, setPeriodMode] = useState<PeriodMode>('month');
  const [selectedMonthOffset, setSelectedMonthOffset] = useState(0);
  const [selectedYearOffset, setSelectedYearOffset] = useState(0);

  const trend = useMemo(() => buildMonthlyTrend(transactions, 6), [transactions]);
  const [selectedTrendKey, setSelectedTrendKey] = useState<string>(() => monthKey());

  const activeTrendPoint = useMemo<MonthlyTrendPoint>(() => {
    return (
      trend.points.find((point) => point.monthKey === selectedTrendKey) ??
      trend.points[trend.points.length - 1]
    );
  }, [selectedTrendKey, trend.points]);

  const periodOptions = useMemo(() => {
    const now = new Date();
    if (periodMode === 'month') {
      return Array.from({ length: 6 }, (_, offset) => {
        const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
        return {
          id: monthKey(date),
          label:
            offset === 0
              ? 'Este mes'
              : offset === 1
                ? 'Mes pasado'
                : SHORT_MONTH_YEAR_FORMATTER.format(date),
          offset,
        };
      });
    }
    return Array.from({ length: 4 }, (_, offset) => {
      const year = now.getFullYear() - offset;
      return {
        id: String(year),
        label: offset === 0 ? 'Este año' : offset === 1 ? 'Año pasado' : String(year),
        offset,
      };
    });
  }, [periodMode]);

  const activePeriodId =
    periodMode === 'month'
      ? periodOptions.find((item) => item.offset === selectedMonthOffset)?.id ?? monthKey()
      : periodOptions.find((item) => item.offset === selectedYearOffset)?.id ??
        String(new Date().getFullYear());

  const periodTransactions = useMemo(
    () => transactions.filter((tx) => transactionMatchesPeriod(tx, kind, periodMode, activePeriodId)),
    [transactions, kind, periodMode, activePeriodId],
  );

  const openCategory = (item: CategorySlice) => {
    if (item.synthetic) return;
    const params: CategoryPeriodParams = {
      category: item.category,
      kind,
      periodMode,
      periodId: activePeriodId,
      color: item.color,
    };
    navigation.navigate('CategoryPeriod', params);
  };

  const categorySlices = useMemo<CategorySlice[]>(() => {
    const totals = periodTransactions.reduce<Record<string, number>>((acc, tx) => {
      acc[tx.category] = (acc[tx.category] ?? 0) + tx.amount;
      return acc;
    }, {});
    const total = Object.values(totals).reduce((acc, value) => acc + value, 0);
    return Object.entries(totals)
      .map(([category, amount], index) => ({
        category,
        amount,
        percent: total > 0 ? (amount / total) * 100 : 0,
        color: CHART_COLORS[index % CHART_COLORS.length],
        icon: categoryIcons[category] ?? 'pricetag-outline',
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [periodTransactions, categoryIcons]);

  const totalAmount = categorySlices.reduce((acc, item) => acc + item.amount, 0);
  const topLegend = categorySlices.slice(0, 5);
  const otherPercent = categorySlices.slice(5).reduce((acc, item) => acc + item.percent, 0);
  const legendRows =
    otherPercent > 0.01
      ? [
          ...topLegend,
          {
            category: 'Otro',
            amount: categorySlices.slice(5).reduce((acc, item) => acc + item.amount, 0),
            percent: otherPercent,
            color: CHART_COLORS[5 % CHART_COLORS.length],
            icon: 'apps-outline',
            synthetic: true,
          },
        ]
      : topLegend;

  const weekRows = useMemo(() => {
    if (periodMode !== 'month') return [];
    const buckets = new Map<string, number>();
    for (const tx of periodTransactions) {
      const date = new Date(tx.occurredAt);
      if (Number.isNaN(date.getTime())) continue;
      const first = new Date(date.getFullYear(), date.getMonth(), 1);
      const diffDays = Math.floor((date.getTime() - first.getTime()) / 86400000);
      const week = Math.floor(Math.max(diffDays, 0) / 7) + 1;
      const key = `Semana ${week}`;
      buckets.set(key, (buckets.get(key) ?? 0) + tx.amount);
    }
    const max = Math.max(1, ...buckets.values());
    return [...buckets.entries()]
      .sort((left, right) => Number(left[0].replace(/\D/g, '')) - Number(right[0].replace(/\D/g, '')))
      .map(([label, amount]) => ({ label, amount, ratio: amount / max }));
  }, [periodMode, periodTransactions]);

  const periodTitle =
    periodMode === 'month'
      ? selectedMonthOffset === 0
        ? 'Consolidado de este mes'
        : `Consolidado · ${activePeriodId}`
      : selectedYearOffset === 0
        ? 'Consolidado de este año'
        : `Consolidado · ${activePeriodId}`;

  const kindAmountColor = kind === 'expense' ? theme.danger : theme.success;
  const avgExpenseLineRatio =
    trend.maxBarValue > 0 && trend.avgExpense > 0
      ? Math.min(1, trend.avgExpense / trend.maxBarValue)
      : null;

  const handleSelectTrendPoint = (point: MonthlyTrendPoint) => {
    setSelectedTrendKey(point.monthKey);
    if (periodMode === 'month') {
      setSelectedMonthOffset(point.offsetFromCurrent);
    }
  };

  return (
    <Screen>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.container,
          { paddingBottom: Math.max(insets.bottom + 36, 48) },
        ]}
      >
        {/* Curva de evolución del patrimonio neto (6M / 12M) */}
        {accounts.length > 0 ? (
          <NetWorthChartCard
            current={netWorth}
            currency={currency}
            accounts={accounts}
            transactions={transactions}
            snapshots={netWorthSnapshots}
            balancesHidden={balancesHidden}
          />
        ) : null}

        {/* Evolución histórica de los últimos 6 meses */}
        <Text style={[styles.kicker, { color: theme.textMuted }]}>FLUJO MENSUAL · 6 MESES</Text>
        <PremiumCard>
          <View style={styles.trendHeader}>
            <View style={styles.trendHeaderLeft}>
              <Text style={[styles.trendMonthTitle, { color: theme.text }]}>
                {activeTrendPoint.fullLabel}
              </Text>
              <View style={styles.legendInline}>
                <View style={styles.legendInlineItem}>
                  <View style={[styles.miniDot, { backgroundColor: theme.danger }]} />
                  <Text style={[styles.legendInlineText, { color: theme.textMuted }]}>Gastos</Text>
                </View>
                <View style={styles.legendInlineItem}>
                  <View style={[styles.miniDot, { backgroundColor: theme.success }]} />
                  <Text style={[styles.legendInlineText, { color: theme.textMuted }]}>Ingresos</Text>
                </View>
              </View>
            </View>

            {activeTrendPoint.savingsRate !== null ? (
              <View
                style={[
                  styles.ratePill,
                  {
                    backgroundColor:
                      activeTrendPoint.savingsRate >= 0
                        ? `${theme.success}1A`
                        : `${theme.danger}1A`,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.ratePillText,
                    tabularNums,
                    {
                      color:
                        activeTrendPoint.savingsRate >= 0 ? theme.success : theme.danger,
                    },
                  ]}
                >
                  {activeTrendPoint.savingsRate >= 0
                    ? `Ahorro ${Math.round(activeTrendPoint.savingsRate)}%`
                    : `Déficit ${Math.abs(Math.round(activeTrendPoint.savingsRate))}%`}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Lectura numérica del mes seleccionado */}
          <View style={[styles.trendSummaryRow, { borderColor: theme.border }]}>
            <View style={styles.trendSummaryCol}>
              <Text style={[styles.summaryCaption, { color: theme.textMuted }]}>Gastos</Text>
              <Text
                style={[styles.summaryFigure, tabularNums, { color: theme.danger }]}
                numberOfLines={1}
              >
                {formatMoney(activeTrendPoint.expense, currency)}
              </Text>
            </View>
            <View style={styles.trendSummaryCol}>
              <Text style={[styles.summaryCaption, { color: theme.textMuted }]}>Ingresos</Text>
              <Text
                style={[styles.summaryFigure, tabularNums, { color: theme.success }]}
                numberOfLines={1}
              >
                {formatMoney(activeTrendPoint.income, currency)}
              </Text>
            </View>
            <View style={styles.trendSummaryCol}>
              <Text style={[styles.summaryCaption, { color: theme.textMuted }]}>Balance</Text>
              <Text
                style={[
                  styles.summaryFigure,
                  tabularNums,
                  { color: activeTrendPoint.net >= 0 ? theme.text : theme.danger },
                ]}
                numberOfLines={1}
              >
                {activeTrendPoint.net > 0 ? '+' : ''}
                {formatMoney(activeTrendPoint.net, currency)}
              </Text>
            </View>
          </View>

          {/* Gráfico de barras interactivo */}
          <View style={styles.barsContainer}>
            <View style={[styles.barsPlotArea, { borderBottomColor: theme.border }]}>
              {avgExpenseLineRatio !== null ? (
                <View
                  pointerEvents="none"
                  style={[
                    styles.avgLine,
                    {
                      bottom: Math.max(4, Math.round(avgExpenseLineRatio * (BAR_PLOT_HEIGHT - 8))),
                      borderColor: theme.textMuted,
                    },
                  ]}
                />
              ) : null}

              {trend.points.map((point) => {
                const selected = point.monthKey === activeTrendPoint.monthKey;
                const scale = trend.maxBarValue > 0 ? BAR_PLOT_HEIGHT - 8 : 0;
                const expenseHeight =
                  point.expense > 0 && trend.maxBarValue > 0
                    ? Math.max(4, Math.round((point.expense / trend.maxBarValue) * scale))
                    : 2;
                const incomeHeight =
                  point.income > 0 && trend.maxBarValue > 0
                    ? Math.max(4, Math.round((point.income / trend.maxBarValue) * scale))
                    : 2;

                return (
                  <Pressable
                    key={point.monthKey}
                    accessibilityRole="button"
                    accessibilityLabel={`Ver ${point.fullLabel}`}
                    onPress={() => handleSelectTrendPoint(point)}
                    style={[
                      styles.barColumn,
                      selected && { backgroundColor: theme.background },
                    ]}
                  >
                    <View style={styles.barPair}>
                      <View
                        style={[
                          styles.bar,
                          {
                            height: expenseHeight,
                            backgroundColor:
                              point.expense > 0 ? theme.danger : theme.border,
                            opacity: selected ? 1 : 0.45,
                          },
                        ]}
                      />
                      <View
                        style={[
                          styles.bar,
                          {
                            height: incomeHeight,
                            backgroundColor:
                              point.income > 0 ? theme.success : theme.border,
                            opacity: selected ? 1 : 0.45,
                          },
                        ]}
                      />
                    </View>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.barLabelsRow}>
              {trend.points.map((point) => {
                const selected = point.monthKey === activeTrendPoint.monthKey;
                return (
                  <Pressable
                    key={point.monthKey}
                    onPress={() => handleSelectTrendPoint(point)}
                    style={styles.barLabelCell}
                  >
                    <Text
                      style={[
                        styles.barLabelText,
                        { color: selected ? theme.text : theme.textMuted },
                        selected && styles.barLabelSelected,
                      ]}
                    >
                      {point.shortLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Pie de tarjeta: promedio histórico y comparativa del mes actual */}
          {trend.avgExpense > 0 ? (
            <View style={[styles.trendFooter, { borderTopColor: theme.border }]}>
              <Text style={[styles.trendFooterLabel, tabularNums, { color: theme.textMuted }]}>
                Prom. gasto: {formatMoney(Math.round(trend.avgExpense), currency)}/mes
              </Text>
              {trend.currentExpenseVsAvgPct !== null ? (
                <Text
                  style={[
                    styles.trendFooterDelta,
                    tabularNums,
                    {
                      color:
                        trend.currentExpenseVsAvgPct > 5
                          ? theme.warning
                          : theme.success,
                    },
                  ]}
                >
                  {trend.currentExpenseVsAvgPct > 0 ? '+' : ''}
                  {Math.round(trend.currentExpenseVsAvgPct)}% este mes
                </Text>
              ) : null}
            </View>
          ) : null}
        </PremiumCard>

        {/* Acceso directo al Analista IA para el mes seleccionado */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Analizar ${activeTrendPoint.fullLabel} con IA`}
          onPress={() => navigation.navigate('AiAnalyst', { monthKey: activeTrendPoint.monthKey })}
          style={({ pressed }) => [
            styles.aiCallout,
            { backgroundColor: theme.card, borderColor: theme.border },
            pressed && styles.pressedSoft,
          ]}
        >
          <View style={[styles.aiBadge, { backgroundColor: `${theme.primary}1C` }]}>
            <Ionicons name="sparkles" size={16} color={theme.primary} />
          </View>
          <View style={styles.aiCopy}>
            <Text style={[styles.aiTitle, { color: theme.text }]} numberOfLines={1}>
              Analizar {activeTrendPoint.fullLabel} con IA
            </Text>
            <Text style={[styles.aiSub, { color: theme.textMuted }]} numberOfLines={1}>
              Gastos hormiga, picos ocultos y consejos personalizados
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
        </Pressable>

        {/* Controles de distribución */}
        <Text style={[styles.kicker, { color: theme.textMuted, marginTop: 6 }]}>DISTRIBUCIÓN</Text>
        <View style={styles.controlsRow}>
          <View style={[styles.segmented, { backgroundColor: theme.card, borderColor: theme.border }]}>
            {(['expense', 'income'] as const).map((option) => {
              const active = kind === option;
              return (
                <Pressable
                  key={option}
                  onPress={() => setKind(option)}
                  android_ripple={null}
                  style={[
                    styles.segmentedItem,
                    active && { backgroundColor: theme.text },
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentedText,
                      { color: active ? theme.background : theme.textMuted },
                    ]}
                  >
                    {option === 'expense' ? 'Gastos' : 'Ingresos'}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={[styles.segmentedSmall, { backgroundColor: theme.card, borderColor: theme.border }]}>
            {(['month', 'year'] as const).map((mode) => {
              const active = periodMode === mode;
              return (
                <Pressable
                  key={mode}
                  onPress={() => setPeriodMode(mode)}
                  android_ripple={null}
                  style={[
                    styles.segmentedSmallItem,
                    active && { backgroundColor: theme.text },
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentedText,
                      { color: active ? theme.background : theme.textMuted },
                    ]}
                  >
                    {mode === 'month' ? 'Mes' : 'Año'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.periodRow}
        >
          {periodOptions.map((option) => {
            const active =
              periodMode === 'month'
                ? option.offset === selectedMonthOffset
                : option.offset === selectedYearOffset;
            return (
              <Pressable
                key={option.id}
                onPress={() => {
                  if (periodMode === 'month') {
                    setSelectedMonthOffset(option.offset);
                    setSelectedTrendKey(option.id);
                  } else {
                    setSelectedYearOffset(option.offset);
                  }
                }}
                android_ripple={null}
                style={styles.periodItem}
              >
                <Text
                  style={[
                    styles.periodLabel,
                    { color: active ? theme.text : theme.textMuted },
                    active && styles.periodLabelActive,
                  ]}
                >
                  {option.label}
                </Text>
                {active ? (
                  <View style={[styles.periodUnderline, { backgroundColor: theme.text }]} />
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Consolidado Donut */}
        <PremiumCard>
          <Text style={[styles.cardTitle, { color: theme.text }]}>{periodTitle}</Text>
          <View style={styles.chartRow}>
            <DonutChart
              slices={categorySlices}
              totalLabel={
                totalAmount > 0
                  ? formatCompactTotal(totalAmount, currency)
                  : formatMoney(0, currency)
              }
              totalColor={totalAmount > 0 ? kindAmountColor : theme.textMuted}
              emptyColor={theme.border}
              trackColor={theme.border}
            />
            <View style={styles.legendCol}>
              {legendRows.length === 0 ? (
                <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                  Sin {kind === 'expense' ? 'gastos' : 'ingresos'} en este periodo.
                </Text>
              ) : (
                legendRows.map((item) => (
                  <Pressable
                    key={item.synthetic ? 'legend-other' : item.category}
                    disabled={item.synthetic}
                    accessibilityRole={item.synthetic ? undefined : 'button'}
                    accessibilityLabel={item.synthetic ? item.category : `Ver ${item.category}`}
                    android_ripple={null}
                    onPress={() => openCategory(item)}
                    style={({ pressed }) => [styles.legendRow, pressed && styles.pressedSoft]}
                  >
                    <View style={[styles.legendDot, { backgroundColor: item.color }]} />
                    <Text style={[styles.legendName, { color: theme.text }]} numberOfLines={1}>
                      {item.category}
                    </Text>
                    <Text style={[styles.legendPercent, tabularNums, { color: theme.textMuted }]}>
                      {item.percent.toFixed(0)}%
                    </Text>
                  </Pressable>
                ))
              )}
            </View>
          </View>
        </PremiumCard>

        {/* Desglose por categoría */}
        <Text style={[styles.kicker, { color: theme.textMuted, marginTop: 4 }]}>
          {kind === 'expense' ? 'GASTO POR CATEGORÍA' : 'INGRESO POR CATEGORÍA'}
        </Text>
        <PremiumCard style={styles.flushCard}>
          {categorySlices.length === 0 ? (
            <View style={styles.emptyCardPad}>
              <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                Aún no hay movimientos para mostrar en este periodo.
              </Text>
            </View>
          ) : (
            categorySlices.map((item, idx) => (
              <Pressable
                key={item.category}
                accessibilityRole="button"
                accessibilityLabel={`Ver ${item.category}`}
                android_ripple={null}
                onPress={() => openCategory(item)}
                style={({ pressed }) => [
                  styles.categoryRow,
                  idx > 0 && {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: theme.border,
                  },
                  pressed && styles.pressedSoft,
                ]}
              >
                <View style={[styles.iconWrap, { backgroundColor: `${item.color}1C` }]}>
                  <Ionicons
                    name={(item.icon as keyof typeof Ionicons.glyphMap) || 'pricetag-outline'}
                    size={17}
                    color={item.color}
                  />
                </View>
                <View style={styles.categoryContent}>
                  <View style={styles.categoryHeader}>
                    <Text style={[styles.categoryName, { color: theme.text }]} numberOfLines={1}>
                      {item.category}
                    </Text>
                    <Text style={[styles.categoryAmount, tabularNums, { color: kindAmountColor }]}>
                      {formatMoney(item.amount, currency)}
                    </Text>
                  </View>
                  <View style={styles.categoryMeta}>
                    <View style={[styles.track, { backgroundColor: theme.border }]}>
                      <View
                        style={[
                          styles.fill,
                          {
                            width: `${Math.max(4, item.percent)}%`,
                            backgroundColor: item.color,
                          },
                        ]}
                      />
                    </View>
                    <Text style={[styles.categoryPercent, tabularNums, { color: theme.textMuted }]}>
                      {item.percent.toFixed(0)}%
                    </Text>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={15} color={theme.textMuted} />
              </Pressable>
            ))
          )}
        </PremiumCard>

        {/* Ritmo semanal */}
        {periodMode === 'month' ? (
          <>
            <Text style={[styles.kicker, { color: theme.textMuted, marginTop: 4 }]}>
              {kind === 'expense' ? 'RITMO SEMANAL · GASTOS' : 'RITMO SEMANAL · INGRESOS'}
            </Text>
            <PremiumCard style={styles.flushCard}>
              {weekRows.length === 0 ? (
                <View style={styles.emptyCardPad}>
                  <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                    Sin movimientos en este mes.
                  </Text>
                </View>
              ) : (
                weekRows.map((week, idx) => (
                  <View
                    key={week.label}
                    style={[
                      styles.weekRow,
                      idx > 0 && {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: theme.border,
                      },
                    ]}
                  >
                    <View style={styles.categoryHeader}>
                      <Text style={[styles.categoryName, { color: theme.text }]}>{week.label}</Text>
                      <Text style={[styles.categoryAmount, tabularNums, { color: kindAmountColor }]}>
                        {formatMoney(week.amount, currency)}
                      </Text>
                    </View>
                    <View style={[styles.track, { backgroundColor: theme.border }]}>
                      <View
                        style={[
                          styles.fill,
                          {
                            width: `${Math.max(6, week.ratio * 100)}%`,
                            backgroundColor: kindAmountColor,
                          },
                        ]}
                      />
                    </View>
                  </View>
                ))
              )}
            </PremiumCard>
          </>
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
  kicker: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  trendHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  trendHeaderLeft: {
    flex: 1,
  },
  trendMonthTitle: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  legendInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 5,
  },
  legendInlineItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  miniDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  legendInlineText: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  ratePill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  ratePillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  trendSummaryRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  trendSummaryCol: {
    flex: 1,
  },
  summaryCaption: {
    fontSize: 11,
    fontWeight: '500',
  },
  summaryFigure: {
    fontSize: 14,
    fontWeight: '700',
    marginTop: 3,
    letterSpacing: -0.2,
  },
  barsContainer: {
    marginTop: 16,
  },
  barsPlotArea: {
    height: BAR_PLOT_HEIGHT,
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderBottomWidth: StyleSheet.hairlineWidth,
    position: 'relative',
  },
  avgLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderTopWidth: 1,
    borderStyle: 'dashed',
    opacity: 0.35,
  },
  barColumn: {
    flex: 1,
    height: '100%',
    justifyContent: 'flex-end',
    alignItems: 'center',
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    paddingTop: 6,
  },
  barPair: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
  },
  bar: {
    width: 11,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  barLabelsRow: {
    flexDirection: 'row',
    marginTop: 6,
  },
  barLabelCell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 2,
  },
  barLabelText: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  barLabelSelected: {
    fontWeight: '700',
  },
  trendFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  trendFooterLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  trendFooterDelta: {
    fontSize: 12,
    fontWeight: '700',
  },
  controlsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  segmented: {
    flex: 1,
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 12,
    padding: 3,
    gap: 3,
  },
  segmentedItem: {
    flex: 1,
    borderRadius: 9,
    paddingVertical: 8,
    alignItems: 'center',
  },
  segmentedSmall: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 12,
    padding: 3,
    gap: 3,
  },
  segmentedSmallItem: {
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
  },
  segmentedText: {
    fontSize: 13,
    fontWeight: '600',
  },
  periodRow: {
    gap: 20,
    paddingBottom: 14,
    paddingHorizontal: 2,
  },
  periodItem: {
    alignItems: 'center',
    paddingBottom: 4,
  },
  periodLabel: {
    fontSize: 13.5,
    fontWeight: '500',
    textTransform: 'capitalize',
  },
  periodLabelActive: {
    fontWeight: '700',
  },
  periodUnderline: {
    marginTop: 5,
    height: 2,
    width: '100%',
    borderRadius: 2,
  },
  cardTitle: {
    fontWeight: '700',
    fontSize: 15,
    letterSpacing: -0.2,
    marginBottom: 12,
  },
  chartRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  donutWrap: {
    width: 144,
    height: 144,
    alignItems: 'center',
    justifyContent: 'center',
  },
  donutCenter: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 26,
  },
  donutTotal: {
    textAlign: 'center',
    fontWeight: '700',
    fontSize: 14,
    letterSpacing: -0.3,
  },
  legendCol: {
    flex: 1,
    gap: 8,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendName: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  legendPercent: {
    fontSize: 12,
    fontWeight: '600',
  },
  flushCard: {
    padding: 0,
    overflow: 'hidden',
  },
  emptyCardPad: {
    padding: 18,
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryContent: {
    flex: 1,
  },
  categoryHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  categoryName: {
    fontWeight: '600',
    flex: 1,
    fontSize: 14,
  },
  categoryAmount: {
    fontWeight: '700',
    fontSize: 13.5,
  },
  categoryMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  track: {
    flex: 1,
    height: 5,
    borderRadius: 999,
    overflow: 'hidden',
  },
  fill: {
    height: 5,
    borderRadius: 999,
  },
  weekRow: {
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  categoryPercent: {
    width: 34,
    textAlign: 'right',
    fontSize: 12,
    fontWeight: '600',
  },
  emptyText: {
    fontSize: 13,
  },
  aiCallout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
  },
  aiBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiCopy: {
    flex: 1,
  },
  aiTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  aiSub: {
    fontSize: 12,
    marginTop: 1,
  },
  pressedSoft: {
    opacity: 0.78,
  },
});
