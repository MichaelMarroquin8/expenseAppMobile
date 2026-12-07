import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Field, SheetHandle } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import {
  formatAmountInput,
  formatMoney,
  getCurrencyFractionDigits,
  parseAmountInput,
} from '../../core/utils/format';
import { isReceivableKind } from '../../domain/accounts';
import type { Transaction } from '../../domain/models';
import {
  computeSplitAmount,
  debtsForTransaction,
  recentPersonNames,
  roundMoney,
  type SplitPreset,
  summarizeExpenseSplit,
} from '../../domain/receivables';
import { useFinanceStore } from '../../store/useFinanceStore';

interface SplitExpenseModalProps {
  open: boolean;
  transaction: Transaction;
  onClose: () => void;
}

const PRESET_OPTIONS: ReadonlyArray<{ id: SplitPreset; label: string }> = [
  { id: 'half', label: '50% (÷2)' },
  { id: 'third', label: '33% (÷3)' },
  { id: 'quarter', label: '25% (÷4)' },
  { id: 'full', label: '100%' },
  { id: 'custom', label: 'Otro' },
];

export function SplitExpenseModal({ open, transaction, onClose }: SplitExpenseModalProps) {
  const { theme, activeMode } = useAppTheme();
  const insets = useSafeAreaInsets();
  const currency = useFinanceStore((state) => state.settings.currency);
  const accounts = useFinanceStore((state) => state.accounts);
  const receivables = useFinanceStore((state) => state.receivables);
  const splitExpenseToReceivable = useFinanceStore((state) => state.splitExpenseToReceivable);

  const receivableAccounts = useMemo(
    () => accounts.filter((account) => isReceivableKind(account.kind)),
    [accounts],
  );
  const linkedDebts = useMemo(
    () => debtsForTransaction(receivables, transaction.id),
    [receivables, transaction.id],
  );
  const splitSummary = useMemo(
    () => summarizeExpenseSplit(transaction.amount, linkedDebts),
    [linkedDebts, transaction.amount],
  );
  const frequentPeople = useMemo(() => recentPersonNames(receivables, 8), [receivables]);
  const fractionDigits = getCurrencyFractionDigits(currency);

  const roundForCurrency = (val: number) =>
    fractionDigits === 0 ? Math.round(val) : roundMoney(val);

  const [preset, setPreset] = useState<SplitPreset>('half');
  const [personName, setPersonName] = useState('');
  const [amountRaw, setAmountRaw] = useState('');
  const [note, setNote] = useState('');
  const [targetAccountId, setTargetAccountId] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const base = Math.min(
      roundForCurrency(computeSplitAmount(transaction.amount, 'half')),
      roundForCurrency(splitSummary.remainingSplittable),
    );
    setPreset('half');
    setPersonName('');
    setAmountRaw(base > 0 ? String(base) : '');
    setNote(`Parte de ${transaction.merchant}`);
    setTargetAccountId(receivableAccounts[0]?.id);
    setError(null);
  }, [open, receivableAccounts, splitSummary.remainingSplittable, transaction.amount, transaction.id, transaction.merchant]);

  const applyPreset = (nextPreset: SplitPreset) => {
    Keyboard.dismiss();
    setPreset(nextPreset);
    setError(null);
    if (nextPreset === 'custom') return;
    const rawVal = roundForCurrency(computeSplitAmount(transaction.amount, nextPreset));
    const capped = Math.min(rawVal, roundForCurrency(splitSummary.remainingSplittable));
    setAmountRaw(capped > 0 ? String(capped) : '');
  };

  const parsedAmount = Number(amountRaw || 0);
  const validAmount = Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0;
  const projectedYourShare = Math.max(0, roundMoney(splitSummary.yourNetShare - validAmount));

  const handleSave = () => {
    const cleanName = personName.trim();
    if (!cleanName) {
      setError('Escribe el nombre de la persona que te debe.');
      return;
    }
    if (validAmount <= 0) {
      setError('Ingresa un monto mayor a 0.');
      return;
    }
    if (validAmount - splitSummary.remainingSplittable > 0.01) {
      setError(
        `El monto supera lo disponible por dividir (${formatMoney(splitSummary.remainingSplittable, currency)}).`,
      );
      return;
    }

    Keyboard.dismiss();
    splitExpenseToReceivable({
      transactionId: transaction.id,
      personName: cleanName,
      amount: validAmount,
      lentAt: transaction.occurredAt,
      note: note.trim() || `Parte de ${transaction.merchant}`,
      accountId: targetAccountId,
    });
    onClose();
  };

  return (
    <Modal
      visible={open}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.backdrop}
      >
        <Pressable style={styles.dismissArea} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.card,
              borderColor: theme.border,
              paddingBottom: Math.max(insets.bottom + 16, 24),
            },
          ]}
        >
          <SheetHandle />
          <View style={styles.sheetHeader}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.sheetTitle, { color: theme.text }]}>Dividir gasto</Text>
              <Text style={[styles.sheetSub, tabularNums, { color: theme.textMuted }]} numberOfLines={1}>
                {transaction.merchant} · Total {formatMoney(transaction.amount, currency)}
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Cerrar">
              <Ionicons name="close" size={20} color={theme.textMuted} />
            </Pressable>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.body}
          >
            <Text style={[styles.label, { color: theme.textMuted }]}>¿QUIÉN TE DEBE?</Text>
            <Field
              value={personName}
              onChangeText={(value) => {
                setPersonName(value);
                if (error) setError(null);
              }}
              placeholder="Nombre (ej. Yuli, Juan, Mamá)"
              placeholderTextColor={theme.textMuted}
              style={[
                styles.input,
                {
                  color: theme.text,
                  borderColor: error && !personName.trim() ? theme.danger : theme.border,
                },
              ]}
            />

            {frequentPeople.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.chipsRow}
              >
                {frequentPeople.map((name) => {
                  const selected = personName.trim().toLowerCase() === name.toLowerCase();
                  return (
                    <Pressable
                      key={name}
                      onPress={() => {
                        Keyboard.dismiss();
                        setPersonName(name);
                        if (error) setError(null);
                      }}
                      style={[
                        styles.chip,
                        {
                          borderColor: selected ? theme.text : theme.border,
                          backgroundColor: selected ? theme.text : theme.surface,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          { color: selected ? theme.background : theme.text },
                        ]}
                      >
                        {name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}

            <Text style={[styles.label, { color: theme.textMuted, marginTop: 6 }]}>¿CUÁNTO TE DEBE?</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.chipsRow}
            >
              {PRESET_OPTIONS.map((option) => {
                const active = preset === option.id;
                return (
                  <Pressable
                    key={option.id}
                    onPress={() => applyPreset(option.id)}
                    style={[
                      styles.chip,
                      {
                        borderColor: active ? theme.text : theme.border,
                        backgroundColor: active ? theme.text : 'transparent',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        tabularNums,
                        { color: active ? theme.background : theme.textMuted },
                      ]}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Field
              value={formatAmountInput(amountRaw, currency)}
              onChangeText={(value) => {
                setPreset('custom');
                setAmountRaw(parseAmountInput(value, currency));
                if (error) setError(null);
              }}
              placeholder={`Monto que te debe (${currency})`}
              placeholderTextColor={theme.textMuted}
              keyboardType="decimal-pad"
              keyboardAppearance={activeMode === 'dark' ? 'dark' : 'light'}
              style={[
                styles.input,
                tabularNums,
                {
                  color: theme.text,
                  borderColor: error && validAmount <= 0 ? theme.danger : theme.border,
                  fontWeight: '700',
                  fontSize: 16,
                },
              ]}
            />

            <View style={[styles.previewBox, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <View style={styles.previewRow}>
                <Text style={[styles.previewLabel, { color: theme.textMuted }]}>Se registra en Por cobrar</Text>
                <Text style={[styles.previewVal, tabularNums, { color: theme.success }]}>
                  +{formatMoney(validAmount, currency)}
                </Text>
              </View>
              <View style={styles.previewRow}>
                <Text style={[styles.previewLabel, { color: theme.textMuted }]}>Tu gasto real quedaría en</Text>
                <Text style={[styles.previewVal, tabularNums, { color: theme.text }]}>
                  {formatMoney(projectedYourShare, currency)}
                </Text>
              </View>
            </View>

            {receivableAccounts.length > 1 ? (
              <>
                <Text style={[styles.label, { color: theme.textMuted, marginTop: 10 }]}>
                  CUENTA POR COBRAR
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.chipsRow}
                >
                  {receivableAccounts.map((acc) => {
                    const active = acc.id === targetAccountId;
                    return (
                      <Pressable
                        key={acc.id}
                        onPress={() => setTargetAccountId(acc.id)}
                        style={[
                          styles.chip,
                          {
                            borderColor: active ? theme.text : theme.border,
                            backgroundColor: active ? theme.text : 'transparent',
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            { color: active ? theme.background : theme.text },
                          ]}
                        >
                          {acc.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </>
            ) : receivableAccounts.length === 0 ? (
              <Text style={[styles.autoAccountHint, { color: theme.textMuted }]}>
                Se creará automáticamente una cuenta “Por cobrar” en Cuentas para llevar este saldo.
              </Text>
            ) : null}

            <Text style={[styles.label, { color: theme.textMuted, marginTop: 10 }]}>NOTA (OPCIONAL)</Text>
            <Field
              value={note}
              onChangeText={setNote}
              placeholder={`Parte de ${transaction.merchant}`}
              placeholderTextColor={theme.textMuted}
              style={[styles.input, { color: theme.text, borderColor: theme.border }]}
            />

            {error ? (
              <View style={styles.errorRow}>
                <Ionicons name="alert-circle-outline" size={15} color={theme.danger} />
                <Text style={[styles.errorText, { color: theme.danger }]}>{error}</Text>
              </View>
            ) : null}

            <Pressable
              onPress={handleSave}
              style={({ pressed }) => [
                styles.saveBtn,
                { backgroundColor: theme.text },
                pressed && { opacity: 0.85 },
              ]}
            >
              <Text style={[styles.saveBtnText, tabularNums, { color: theme.background }]}>
                {validAmount > 0
                  ? `Guardar cobro (${formatMoney(validAmount, currency)})`
                  : 'Guardar cobro'}
              </Text>
            </Pressable>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
  },
  dismissArea: { flex: 1 },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 4,
    maxHeight: '86%',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 14,
  },
  sheetTitle: { fontSize: 17, fontWeight: '800', letterSpacing: -0.2 },
  sheetSub: { fontSize: 12, marginTop: 2 },
  body: { paddingBottom: 8 },
  label: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
    fontSize: 14,
  },
  chipsRow: {
    gap: 7,
    marginBottom: 10,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipText: { fontSize: 12, fontWeight: '600' },
  previewBox: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
    marginTop: 2,
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  previewLabel: { fontSize: 12, fontWeight: '500' },
  previewVal: { fontSize: 13, fontWeight: '700' },
  autoAccountHint: { fontSize: 11.5, lineHeight: 16, marginTop: 8 },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
    marginBottom: 8,
  },
  errorText: { fontSize: 12, fontWeight: '600', flex: 1 },
  saveBtn: {
    marginTop: 8,
    borderRadius: 12,
    alignItems: 'center',
    paddingVertical: 13,
  },
  saveBtnText: { fontSize: 14, fontWeight: '700' },
});
