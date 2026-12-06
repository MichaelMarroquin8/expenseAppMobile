import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { PremiumCard, Screen } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import { formatMoney } from '../../core/utils/format';
import type { Transaction } from '../../domain/models';
import {
  RECURRING_RULE_LABELS,
  type RecurringItemSummary,
  summarizeRecurring,
} from '../../domain/recurring';
import { useFinanceStore } from '../../store/useFinanceStore';
import { QuickAddTransactionModal } from '../transactions/QuickAddTransactionModal';

type RecurringFilter = 'all' | 'expense' | 'income' | 'paused';

const DAY_MONTH_FORMATTER = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'short',
});

const formatDueShort = (date: Date): string => DAY_MONTH_FORMATTER.format(date);

const formatCountdown = (item: RecurringItemSummary): string => {
  if (item.paused) return 'Pausado';
  if (!item.nextDueDate || item.daysUntilNext == null) return 'Sin fecha próxima';
  if (item.remainingThisMonthCount === 0) {
    return item.paidThisMonthCount > 0
      ? `Al día · próx. ${formatDueShort(item.nextDueDate)}`
      : `Próx. ${formatDueShort(item.nextDueDate)}`;
  }
  if (item.daysUntilNext === 1) return 'Mañana';
  return `En ${item.daysUntilNext} días · ${formatDueShort(item.nextDueDate)}`;
};

const FILTER_OPTIONS: ReadonlyArray<{ id: RecurringFilter; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'expense', label: 'Gastos' },
  { id: 'income', label: 'Ingresos' },
  { id: 'paused', label: 'Pausados' },
];

export function RecurringScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const {
    transactions,
    accounts,
    categoryIcons,
    currency,
    setRecurringPaused,
  } = useFinanceStore(
    useShallow((state) => ({
      transactions: state.transactions,
      accounts: state.accounts,
      categoryIcons: state.categoryIcons,
      currency: state.settings.currency,
      setRecurringPaused: state.setRecurringPaused,
    })),
  );

  const [filter, setFilter] = useState<RecurringFilter>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);

  const overview = useMemo(() => summarizeRecurring(transactions), [transactions]);

  const accountNamesById = useMemo(
    () => new Map(accounts.map((acc) => [acc.id, acc.name])),
    [accounts],
  );

  const filteredItems = useMemo(() => {
    return overview.items.filter((item) => {
      if (filter === 'paused') return item.paused;
      if (filter === 'expense') return !item.paused && item.template.type === 'expense';
      if (filter === 'income') return !item.paused && item.template.type === 'income';
      return true;
    });
  }, [filter, overview.items]);

  const openCreate = () => {
    setEditingTx(null);
    setModalOpen(true);
  };

  const openEdit = (tx: Transaction) => {
    setEditingTx(tx);
    setModalOpen(true);
  };

  const totalActive = overview.activeExpenseCount + overview.activeIncomeCount;

  return (
    <Screen>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.container,
          { paddingBottom: Math.max(insets.bottom + 36, 48) },
        ]}
      >
        {/* Hero directo sobre el lienzo */}
        <View style={styles.hero}>
          <Text style={[styles.heroLabel, { color: theme.textMuted }]}>Gastos fijos al mes</Text>
          <Text
            style={[styles.heroFigure, tabularNums, { color: theme.text }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.72}
          >
            {formatMoney(overview.monthlyExpenseCommitment, currency)}
          </Text>

          <View style={[styles.heroMetricsRow, { borderTopColor: theme.border }]}>
            <View style={styles.heroMetric}>
              <Text style={[styles.metricLabel, { color: theme.textMuted }]}>Falta este mes</Text>
              <Text
                style={[
                  styles.metricValue,
                  tabularNums,
                  { color: overview.remainingMonthExpenses > 0 ? theme.danger : theme.textMuted },
                ]}
                numberOfLines={1}
              >
                {formatMoney(overview.remainingMonthExpenses, currency)}
              </Text>
            </View>
            <View style={[styles.verticalHairline, { backgroundColor: theme.border }]} />
            <View style={styles.heroMetric}>
              <Text style={[styles.metricLabel, { color: theme.textMuted }]}>Ingresos fijos</Text>
              <Text
                style={[
                  styles.metricValue,
                  tabularNums,
                  { color: overview.monthlyIncomeCommitment > 0 ? theme.success : theme.textMuted },
                ]}
                numberOfLines={1}
              >
                {formatMoney(overview.monthlyIncomeCommitment, currency)}
              </Text>
            </View>
            <View style={[styles.verticalHairline, { backgroundColor: theme.border }]} />
            <View style={styles.heroMetric}>
              <Text style={[styles.metricLabel, { color: theme.textMuted }]}>Activos</Text>
              <Text style={[styles.metricValue, tabularNums, { color: theme.text }]} numberOfLines={1}>
                {totalActive}
                {overview.pausedCount > 0 ? ` · ${overview.pausedCount} paus.` : ''}
              </Text>
            </View>
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Nuevo gasto o ingreso recurrente"
          onPress={openCreate}
          style={({ pressed }) => [
            styles.primaryBtn,
            { backgroundColor: theme.text },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="add" size={18} color={theme.background} />
          <Text style={[styles.primaryBtnText, { color: theme.background }]}>
            Nuevo gasto o ingreso fijo
          </Text>
        </Pressable>

        {/* Próximos cobros en lo que queda del mes */}
        {overview.upcomingExpenses.length > 0 ? (
          <View style={styles.sectionBlock}>
            <Text style={[styles.kicker, { color: theme.textMuted }]}>POR SALIR ESTE MES</Text>
            <PremiumCard style={styles.flushCard}>
              {overview.upcomingExpenses.slice(0, 6).map((entry, idx) => (
                <Pressable
                  key={`${entry.template.id}_${entry.dueDate.getTime()}`}
                  onPress={() => openEdit(entry.template)}
                  style={({ pressed }) => [
                    styles.upcomingRow,
                    idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                    pressed && styles.pressedSoft,
                  ]}
                >
                  <View style={[styles.dateBadge, { backgroundColor: theme.background, borderColor: theme.border }]}>
                    <Text style={[styles.dateBadgeText, tabularNums, { color: theme.text }]}>
                      {formatDueShort(entry.dueDate)}
                    </Text>
                  </View>
                  <View style={styles.rowBody}>
                    <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                      {entry.template.merchant}
                    </Text>
                    <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                      {entry.template.category}
                      {entry.template.accountId && accountNamesById.get(entry.template.accountId)
                        ? ` · ${accountNamesById.get(entry.template.accountId)}`
                        : ''}
                    </Text>
                  </View>
                  <Text style={[styles.rowAmount, tabularNums, { color: theme.danger }]}>
                    -{formatMoney(entry.amount, currency)}
                  </Text>
                </Pressable>
              ))}
            </PremiumCard>
          </View>
        ) : null}

        {/* Filtros */}
        {overview.items.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
          >
            {FILTER_OPTIONS.map((option) => {
              const active = filter === option.id;
              return (
                <Pressable
                  key={option.id}
                  onPress={() => setFilter(option.id)}
                  style={[
                    styles.filterPill,
                    { borderColor: active ? theme.text : theme.border },
                    active && { backgroundColor: theme.text },
                  ]}
                >
                  <Text
                    style={[
                      styles.filterText,
                      { color: active ? theme.background : theme.textMuted },
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {/* Lista de plantillas recurrentes */}
        {overview.items.length === 0 ? (
          <View style={[styles.emptyBlock, { borderColor: theme.border }]}>
            <Ionicons name="repeat-outline" size={26} color={theme.textMuted} />
            <Text style={[styles.emptyTitle, { color: theme.text }]}>Sin pagos fijos registrados</Text>
            <Text style={[styles.emptyBody, { color: theme.textMuted }]}>
              Agrega tu arriendo, internet, suscripciones o salario como recurrentes para calcular
              automáticamente tu disponible real cada mes.
            </Text>
          </View>
        ) : filteredItems.length === 0 ? (
          <View style={[styles.emptyBlock, { borderColor: theme.border }]}>
            <Text style={[styles.emptyBody, { color: theme.textMuted }]}>
              No hay recurrentes en esta categoría.
            </Text>
          </View>
        ) : (
          <View style={styles.sectionBlock}>
            <Text style={[styles.kicker, { color: theme.textMuted }]}>SUSCRIPCIONES Y FIJOS</Text>
            <PremiumCard style={styles.flushCard}>
              {filteredItems.map((item, idx) => {
                const { template, paused, rule } = item;
                const isIncome = template.type === 'income';
                const iconName =
                  (categoryIcons[template.category] as keyof typeof Ionicons.glyphMap | undefined) ??
                  'repeat-outline';
                const accountName = template.accountId
                  ? accountNamesById.get(template.accountId)
                  : undefined;
                const amountColor = paused
                  ? theme.textMuted
                  : isIncome
                    ? theme.success
                    : theme.danger;

                return (
                  <Pressable
                    key={template.id}
                    onPress={() => openEdit(template)}
                    style={({ pressed }) => [
                      styles.itemRow,
                      idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                      pressed && styles.pressedSoft,
                    ]}
                  >
                    <View
                      style={[
                        styles.iconBadge,
                        { backgroundColor: theme.background, borderColor: theme.border },
                      ]}
                    >
                      <Ionicons
                        name={iconName}
                        size={17}
                        color={paused ? theme.textMuted : theme.text}
                      />
                    </View>

                    <View style={styles.rowBody}>
                      <Text
                        style={[
                          styles.rowTitle,
                          { color: paused ? theme.textMuted : theme.text },
                        ]}
                        numberOfLines={1}
                      >
                        {template.merchant}
                      </Text>
                      <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                        {RECURRING_RULE_LABELS[rule]} · {template.category}
                        {accountName ? ` · ${accountName}` : ''}
                      </Text>
                      <Text
                        style={[
                          styles.rowStatus,
                          {
                            color: paused
                              ? theme.textMuted
                              : item.remainingThisMonthCount > 0
                                ? theme.warning
                                : theme.textMuted,
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {formatCountdown(item)}
                      </Text>
                    </View>

                    <View style={styles.rightCol}>
                      <Text style={[styles.rowAmount, tabularNums, { color: amountColor }]}>
                        {isIncome ? '+' : '-'}
                        {formatMoney(template.amount, currency)}
                      </Text>
                      <Pressable
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={
                          paused
                            ? `Reactivar ${template.merchant}`
                            : `Pausar ${template.merchant}`
                        }
                        onPress={() => setRecurringPaused(template.id, !paused)}
                        style={({ pressed }) => [
                          styles.pauseBtn,
                          { borderColor: theme.border, backgroundColor: theme.background },
                          pressed && styles.pressed,
                        ]}
                      >
                        <Ionicons
                          name={paused ? 'play-outline' : 'pause-outline'}
                          size={14}
                          color={paused ? theme.primary : theme.textMuted}
                        />
                        <Text
                          style={[
                            styles.pauseBtnText,
                            { color: paused ? theme.primary : theme.textMuted },
                          ]}
                        >
                          {paused ? 'Activar' : 'Pausar'}
                        </Text>
                      </Pressable>
                    </View>
                  </Pressable>
                );
              })}
            </PremiumCard>
          </View>
        )}
      </ScrollView>

      <QuickAddTransactionModal
        open={modalOpen}
        editingTransaction={editingTx}
        initialType={filter === 'income' ? 'income' : 'expense'}
        presetRecurringRule={editingTx ? undefined : 'monthly'}
        onClose={() => {
          setModalOpen(false);
          setEditingTx(null);
        }}
      />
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
    paddingBottom: 18,
  },
  heroLabel: {
    fontSize: 13,
    fontWeight: '600',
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
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    paddingVertical: 12,
    marginBottom: 18,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  sectionBlock: {
    marginBottom: 14,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  flushCard: {
    padding: 0,
    overflow: 'hidden',
  },
  upcomingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  dateBadge: {
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 5,
    minWidth: 62,
    alignItems: 'center',
  },
  dateBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
    textTransform: 'capitalize',
  },
  filterRow: {
    gap: 8,
    paddingBottom: 14,
  },
  filterPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  filterText: {
    fontSize: 12,
    fontWeight: '600',
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  rowSub: {
    fontSize: 12,
    marginTop: 2,
  },
  rowStatus: {
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 3,
  },
  rightCol: {
    alignItems: 'flex-end',
    gap: 6,
  },
  rowAmount: {
    fontSize: 14,
    fontWeight: '700',
  },
  pauseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  pauseBtnText: {
    fontSize: 11,
    fontWeight: '600',
  },
  emptyBlock: {
    alignItems: 'center',
    paddingVertical: 30,
    paddingHorizontal: 20,
    borderWidth: 1,
    borderRadius: 16,
    borderStyle: 'dashed',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    marginTop: 10,
  },
  emptyBody: {
    marginTop: 6,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.98 }],
  },
  pressedSoft: {
    opacity: 0.82,
  },
});
