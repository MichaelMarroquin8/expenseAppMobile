import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DateField } from '../../components/DateField';
import { KeyboardSafeScroll } from '../../components/KeyboardSafeScroll';
import { ConfirmModal, Field, PremiumCard, Screen } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import {
  dateInputToIso,
  formatAmountInput,
  formatCalendarDate,
  formatMoney,
  getCurrencyFractionDigits,
  monthKey,
  parseAmountInput,
} from '../../core/utils/format';
import { useFinanceStore } from '../../store/useFinanceStore';

export function GoalsScreen() {
  const { theme, activeMode } = useAppTheme();
  const insets = useSafeAreaInsets();
  const goals = useFinanceStore((state) => state.goals);
  const currency = useFinanceStore((state) => state.settings.currency);
  const upsertGoal = useFinanceStore((state) => state.upsertGoal);
  const deleteGoal = useFinanceStore((state) => state.deleteGoal);
  const addContribution = useFinanceStore((state) => state.addGoalContribution);

  const [title, setTitle] = useState('');
  const [targetRaw, setTargetRaw] = useState('');
  const [autoRaw, setAutoRaw] = useState('');
  const [targetInput, setTargetInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);

  const quickAmounts = getCurrencyFractionDigits(currency) === 0 ? [20000, 50000, 100000] : [25, 50, 100];

  const onCreateGoal = () => {
    const normalizedTitle = title.trim();
    const targetAmount = Number(targetRaw);
    const autoContribution = Number(autoRaw || 0);
    if (!normalizedTitle) {
      setFormError('Escribe un nombre para tu meta.');
      return;
    }
    if (Number.isNaN(targetAmount) || targetAmount <= 0) {
      setFormError('Ingresa un monto objetivo mayor a 0.');
      return;
    }

    setFormError(null);
    Keyboard.dismiss();
    upsertGoal({
      id: `goal_${Date.now()}`,
      title: normalizedTitle,
      targetAmount,
      currentAmount: 0,
      targetDate: dateInputToIso(targetInput) ?? undefined,
      autoContribution: autoContribution > 0 ? autoContribution : undefined,
      lastAutoAppliedMonth: autoContribution > 0 ? monthKey() : undefined,
    });
    setTitle('');
    setTargetRaw('');
    setAutoRaw('');
    setTargetInput('');
  };

  return (
    <Screen>
      <KeyboardSafeScroll
        contentContainerStyle={[styles.container, { paddingBottom: Math.max(insets.bottom + 36, 48) }]}
      >
        <Text style={[styles.eyebrow, { color: theme.textMuted }]}>NUEVA META DE AHORRO</Text>
        <PremiumCard>
          <Field
            value={title}
            onChangeText={(value) => {
              setTitle(value);
              if (formError) setFormError(null);
            }}
            placeholder="Nombre de la meta (ej. Fondo de emergencia, Viaje)"
            placeholderTextColor={theme.textMuted}
            style={[
              styles.input,
              {
                color: theme.text,
                borderColor: formError && !title.trim() ? theme.danger : theme.border,
              },
            ]}
          />
          <Field
            value={formatAmountInput(targetRaw, currency)}
            onChangeText={(value) => {
              setTargetRaw(parseAmountInput(value, currency));
              if (formError) setFormError(null);
            }}
            placeholder={`Monto objetivo (${currency})`}
            placeholderTextColor={theme.textMuted}
            keyboardType="decimal-pad"
            keyboardAppearance={activeMode === 'dark' ? 'dark' : 'light'}
            style={[
              styles.input,
              tabularNums,
              {
                color: theme.text,
                borderColor: formError && !(Number(targetRaw) > 0) ? theme.danger : theme.border,
              },
            ]}
          />
          <Field
            value={formatAmountInput(autoRaw, currency)}
            onChangeText={(value) => setAutoRaw(parseAmountInput(value, currency))}
            placeholder={`Aporte mensual automático opcional (${currency})`}
            placeholderTextColor={theme.textMuted}
            keyboardType="decimal-pad"
            keyboardAppearance={activeMode === 'dark' ? 'dark' : 'light'}
            style={[styles.input, tabularNums, { color: theme.text, borderColor: theme.border }]}
          />
          <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
            Fecha límite opcional (avisa en Inicio 14 días antes).
          </Text>
          <DateField value={targetInput} onChange={setTargetInput} accessibilityLabel="Fecha límite de la meta" />
          {targetInput ? (
            <Pressable onPress={() => setTargetInput('')} style={styles.clearDate}>
              <Text style={[styles.clearDateText, { color: theme.textMuted }]}>Quitar fecha</Text>
            </Pressable>
          ) : null}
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
            onPress={onCreateGoal}
          >
            <Text style={[styles.saveButtonText, { color: theme.background }]}>Crear meta</Text>
          </Pressable>
        </PremiumCard>

        <Text style={[styles.eyebrow, { color: theme.textMuted }]}>TUS METAS</Text>
        {goals.length === 0 ? (
          <PremiumCard>
            <Text style={[styles.emptyText, { color: theme.textMuted }]}>
              Aún no tienes metas activas. Crea tu primera meta arriba para visualizar tu avance.
            </Text>
          </PremiumCard>
        ) : null}

        {goals.map((goal) => {
          const progress = Math.min(100, (goal.currentAmount / Math.max(goal.targetAmount, 1)) * 100);
          const completed = progress >= 100;
          const barColor = completed ? theme.success : theme.text;
          return (
            <PremiumCard key={goal.id}>
              <View style={styles.goalHeader}>
                <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
                  {goal.title}
                </Text>
                <View
                  style={[
                    styles.percentPill,
                    { backgroundColor: completed ? `${theme.success}1A` : theme.surface },
                  ]}
                >
                  <Text style={[styles.percent, tabularNums, { color: completed ? theme.success : theme.text }]}>
                    {progress.toFixed(0)}%
                  </Text>
                </View>
              </View>
              <View style={styles.valueRow}>
                <Text style={[styles.currentValue, tabularNums, { color: theme.text }]}>
                  {formatMoney(goal.currentAmount, currency)}
                </Text>
                <Text style={[styles.targetValue, tabularNums, { color: theme.textMuted }]}>
                  de {formatMoney(goal.targetAmount, currency)}
                </Text>
              </View>
              <View style={[styles.track, { backgroundColor: theme.surface }]}>
                <View style={[styles.fill, { width: `${Math.max(2, progress)}%`, backgroundColor: barColor }]} />
              </View>
              <View style={styles.actions}>
                {quickAmounts.map((amount) => (
                  <Pressable
                    key={amount}
                    style={({ pressed }) => [
                      styles.chip,
                      { borderColor: theme.border, backgroundColor: theme.surface },
                      pressed && { opacity: 0.75 },
                    ]}
                    onPress={() => addContribution(goal.id, amount)}
                  >
                    <Text style={[styles.chipText, tabularNums, { color: theme.text }]}>
                      +{formatMoney(amount, currency)}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.metaFooter}>
                <View style={styles.metaLeft}>
                  {goal.targetDate ? (
                    <Text style={[styles.metaText, { color: theme.textMuted }]}>
                      Fecha límite: {formatCalendarDate(goal.targetDate)}
                    </Text>
                  ) : null}
                  {goal.autoContribution ? (
                    <Text style={[styles.metaText, tabularNums, { color: theme.success }]}>
                      Auto: {formatMoney(goal.autoContribution, currency)} / mes
                    </Text>
                  ) : null}
                </View>
                <Pressable
                  onPress={() => setPendingDelete({ id: goal.id, title: goal.title })}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Eliminar meta ${goal.title}`}
                  style={({ pressed }) => [styles.deleteBtn, pressed && { opacity: 0.65 }]}
                >
                  <Ionicons name="trash-outline" size={14} color={theme.danger} />
                  <Text style={[styles.deleteText, { color: theme.danger }]}>Eliminar</Text>
                </Pressable>
              </View>
            </PremiumCard>
          );
        })}
      </KeyboardSafeScroll>

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title="Eliminar meta"
        message={
          pendingDelete
            ? `¿Eliminar la meta “${pendingDelete.title}”? Esta acción no afecta el saldo de tus cuentas.`
            : ''
        }
        confirmLabel="Eliminar"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            deleteGoal(pendingDelete.id);
          }
          setPendingDelete(null);
        }}
      />
    </Screen>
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
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    marginBottom: 10,
    fontSize: 14,
  },
  fieldLabel: { fontSize: 12, marginBottom: 6 },
  clearDate: { marginTop: 6, alignSelf: 'flex-start' },
  clearDateText: { fontSize: 12, fontWeight: '600' },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
  },
  errorText: { fontSize: 12, fontWeight: '600', flex: 1 },
  saveButton: {
    marginTop: 12,
    borderRadius: 12,
    alignItems: 'center',
    paddingVertical: 13,
  },
  saveButtonText: { fontWeight: '700', fontSize: 14 },
  goalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  title: { fontWeight: '700', fontSize: 15, flex: 1 },
  percentPill: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  percent: { fontWeight: '700', fontSize: 12 },
  valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 6, marginBottom: 10 },
  currentValue: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  targetValue: { fontSize: 13, fontWeight: '500' },
  track: { borderRadius: 999, height: 5, overflow: 'hidden' },
  fill: { height: 5, borderRadius: 999 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 12, flexWrap: 'wrap' },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 7 },
  chipText: { fontWeight: '600', fontSize: 12 },
  metaFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    marginTop: 12,
    gap: 8,
  },
  metaLeft: { flex: 1, gap: 2 },
  metaText: { fontSize: 12, fontWeight: '500' },
  deleteBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  deleteText: { fontSize: 12, fontWeight: '600' },
  emptyText: { fontSize: 13, lineHeight: 19 },
});
