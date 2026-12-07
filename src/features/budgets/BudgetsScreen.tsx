import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardSafeScroll } from '../../components/KeyboardSafeScroll';
import { ConfirmModal, Field, PremiumCard, Screen } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import { formatAmountInput, formatMoney, monthKey, monthKeyFromIso, parseAmountInput } from '../../core/utils/format';
import { isBalanceAdjustment } from '../../domain/accounts';
import { useFinanceStore } from '../../store/useFinanceStore';

export function BudgetsScreen() {
  const { theme, activeMode } = useAppTheme();
  const insets = useSafeAreaInsets();
  const currency = useFinanceStore((state) => state.settings.currency);
  const budgets = useFinanceStore((state) => state.budgets);
  const categories = useFinanceStore((state) => state.transactionCategories);
  const setBudget = useFinanceStore((state) => state.setBudget);
  const deleteBudget = useFinanceStore((state) => state.deleteBudget);
  const tx = useFinanceStore((state) => state.transactions);
  const current = monthKey();
  const [selectedCategory, setSelectedCategory] = useState('GLOBAL');
  const [limitRaw, setLimitRaw] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);

  const monthExpenses = tx.filter(
    (item) =>
      !isBalanceAdjustment(item) && item.type === 'expense' && monthKeyFromIso(item.occurredAt) === current,
  );
  const availableCategories = useMemo(
    () => ['GLOBAL', ...categories.filter((item) => item.toLowerCase() !== 'salario')],
    [categories],
  );
  const budgetsThisMonth = useMemo(
    () => budgets.filter((item) => item.monthKey === current),
    [budgets, current],
  );
  const selectedBudget = useMemo(
    () => budgetsThisMonth.find((item) => item.category === selectedCategory),
    [budgetsThisMonth, selectedCategory],
  );

  useEffect(() => {
    setLimitRaw(selectedBudget ? String(selectedBudget.limit) : '');
    setFormError(null);
  }, [selectedCategory, selectedBudget?.id, selectedBudget?.limit]);

  const onSaveBudget = () => {
    const limit = Number(limitRaw);
    if (Number.isNaN(limit) || limit <= 0) {
      setFormError('Ingresa un límite mayor a 0 para guardar el presupuesto.');
      return;
    }
    setFormError(null);
    Keyboard.dismiss();
    const budgetId = `budget_${current}_${selectedCategory.toLowerCase().replace(/\s+/g, '_')}`;
    setBudget({
      id: budgetId,
      category: selectedCategory,
      limit,
      monthKey: current,
    });
  };

  return (
    <Screen>
      <KeyboardSafeScroll
        contentContainerStyle={[styles.container, { paddingBottom: Math.max(insets.bottom + 36, 48) }]}
      >
        <Text style={[styles.eyebrow, { color: theme.textMuted }]}>CONFIGURAR LÍMITE DEL MES</Text>
        <PremiumCard>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.categoryRow}
          >
            {availableCategories.map((category) => {
              const active = selectedCategory === category;
              return (
                <Pressable
                  key={category}
                  onPress={() => {
                    Keyboard.dismiss();
                    setSelectedCategory(category);
                  }}
                  style={[
                    styles.categoryChip,
                    {
                      borderColor: active ? theme.text : theme.border,
                      backgroundColor: active ? theme.text : 'transparent',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.categoryChipText,
                      { color: active ? theme.background : theme.text },
                    ]}
                  >
                    {category === 'GLOBAL' ? 'Global' : category}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <Field
            value={formatAmountInput(limitRaw, currency)}
            onChangeText={(value) => {
              setLimitRaw(parseAmountInput(value, currency));
              if (formError) setFormError(null);
            }}
            placeholder={`Límite del presupuesto (${currency})`}
            placeholderTextColor={theme.textMuted}
            keyboardType="decimal-pad"
            keyboardAppearance={activeMode === 'dark' ? 'dark' : 'light'}
            style={[
              styles.input,
              tabularNums,
              { color: theme.text, borderColor: formError ? theme.danger : theme.border },
            ]}
          />
          {formError ? (
            <View style={styles.errorRow}>
              <Ionicons name="alert-circle-outline" size={15} color={theme.danger} />
              <Text style={[styles.errorText, { color: theme.danger }]}>{formError}</Text>
            </View>
          ) : null}
          <Pressable
            style={({ pressed }) => [
              styles.saveButton,
              { backgroundColor: theme.text },
              pressed && { opacity: 0.85 },
            ]}
            onPress={onSaveBudget}
          >
            <Text style={[styles.saveButtonText, { color: theme.background }]}>
              {selectedBudget ? 'Actualizar presupuesto' : 'Guardar presupuesto'}
            </Text>
          </Pressable>
        </PremiumCard>

        <Text style={[styles.eyebrow, { color: theme.textMuted }]}>PRESUPUESTOS ACTIVOS</Text>
        <Text style={[styles.autoCarryHint, { color: theme.textMuted }]}>
          Tus límites se renuevan automáticamente al cambiar de mes.
        </Text>
        {budgetsThisMonth.length === 0 ? (
          <PremiumCard>
            <Text style={[styles.emptyText, { color: theme.textMuted }]}>
              Aún no tienes presupuestos para este mes. Define uno arriba para controlar tu gasto por categoría.
            </Text>
          </PremiumCard>
        ) : (
          budgetsThisMonth
            .slice()
            .sort((a, b) => (a.category === 'GLOBAL' ? -1 : b.category === 'GLOBAL' ? 1 : a.category.localeCompare(b.category)))
            .map((budget) => {
              const spent =
                budget.category === 'GLOBAL'
                  ? monthExpenses.reduce((acc, item) => acc + item.amount, 0)
                  : monthExpenses
                      .filter((item) => item.category === budget.category)
                      .reduce((acc, item) => acc + item.amount, 0);
              const title = budget.category === 'GLOBAL' ? 'Presupuesto global' : budget.category;
              return (
                <BudgetCard
                  key={budget.id}
                  title={title}
                  spent={spent}
                  limit={budget.limit}
                  currency={currency}
                  onRequestDelete={() => setPendingDelete({ id: budget.id, title })}
                />
              );
            })
        )}
      </KeyboardSafeScroll>

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title="Eliminar presupuesto"
        message={
          pendingDelete
            ? `¿Eliminar “${pendingDelete.title}”? Tus movimientos no se verán afectados.`
            : ''
        }
        confirmLabel="Eliminar"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            deleteBudget(pendingDelete.id);
          }
          setPendingDelete(null);
        }}
      />
    </Screen>
  );
}

function BudgetCard({
  title,
  spent,
  limit,
  currency,
  onRequestDelete,
}: {
  title: string;
  spent: number;
  limit: number;
  currency: string;
  onRequestDelete: () => void;
}) {
  const { theme } = useAppTheme();
  const ratio = (spent / Math.max(1, limit)) * 100;
  const progress = Math.min(100, ratio);
  const remaining = Math.max(0, limit - spent);
  const exceeded = spent > limit;
  const statusColor = ratio >= 100 ? theme.danger : ratio >= 80 ? theme.warning : theme.success;
  const statusLabel = ratio >= 100 ? 'Excedido' : ratio >= 80 ? 'Alerta' : 'En control';

  return (
    <PremiumCard>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
          {title}
        </Text>
        <View style={[styles.statusPill, { backgroundColor: `${statusColor}1A` }]}>
          <Text style={[styles.status, { color: statusColor }]}>{statusLabel}</Text>
        </View>
      </View>

      <View style={styles.metricsRow}>
        <Text style={[styles.spentValue, tabularNums, { color: exceeded ? theme.danger : theme.text }]}>
          {formatMoney(spent, currency)}
        </Text>
        <Text style={[styles.limitValue, tabularNums, { color: theme.textMuted }]}>
          de {formatMoney(limit, currency)} ({Math.round(ratio)}%)
        </Text>
      </View>

      <View style={[styles.track, { backgroundColor: theme.surface }]}>
        <View style={[styles.fill, { width: `${Math.max(2, progress)}%`, backgroundColor: statusColor }]} />
      </View>

      <View style={styles.cardFooter}>
        <Text style={[styles.remainingText, tabularNums, { color: exceeded ? theme.danger : theme.textMuted }]}>
          {exceeded
            ? `Excedido por ${formatMoney(spent - limit, currency)}`
            : `Te quedan ${formatMoney(remaining, currency)}`}
        </Text>
        <Pressable
          onPress={onRequestDelete}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Eliminar ${title}`}
          style={({ pressed }) => [styles.deleteBtn, pressed && { opacity: 0.65 }]}
        >
          <Ionicons name="trash-outline" size={14} color={theme.danger} />
          <Text style={[styles.deleteText, { color: theme.danger }]}>Eliminar</Text>
        </Pressable>
      </View>
    </PremiumCard>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 40 },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 8,
    marginLeft: 2,
  },
  autoCarryHint: {
    fontSize: 12,
    marginTop: -4,
    marginBottom: 10,
    marginLeft: 2,
  },
  categoryRow: { gap: 8, marginBottom: 12 },
  categoryChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 8 },
  categoryChipText: { fontSize: 12, fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    marginBottom: 10,
    fontSize: 15,
    fontWeight: '600',
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
  },
  errorText: { fontSize: 12, fontWeight: '600', flex: 1 },
  saveButton: {
    borderRadius: 12,
    alignItems: 'center',
    paddingVertical: 13,
  },
  saveButtonText: { fontWeight: '700', fontSize: 14 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 6 },
  title: { fontWeight: '700', fontSize: 15, flex: 1 },
  statusPill: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  status: { fontWeight: '700', fontSize: 11 },
  metricsRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginBottom: 10, flexWrap: 'wrap' },
  spentValue: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  limitValue: { fontSize: 13, fontWeight: '500' },
  track: { borderRadius: 999, height: 5, overflow: 'hidden' },
  fill: { height: 5, borderRadius: 999 },
  cardFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 },
  remainingText: { fontSize: 12, fontWeight: '500' },
  deleteBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  deleteText: { fontSize: 12, fontWeight: '600' },
  emptyText: { fontSize: 13, lineHeight: 19 },
});
