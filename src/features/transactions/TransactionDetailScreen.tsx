import { Ionicons } from '@expo/vector-icons';
import { RouteProp, useRoute } from '@react-navigation/native';
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppNavigation } from '../../app/navigation/types';
import { ConfirmModal, PremiumCard, Screen } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import { formatMoney, formatShortDate } from '../../core/utils/format';
import { installmentProgress } from '../../domain/installments';
import { Transaction } from '../../domain/models';
import {
  debtOutstanding,
  debtsForTransaction,
  isDebtSettled,
  summarizeExpenseSplit,
} from '../../domain/receivables';
import { useFinanceStore } from '../../store/useFinanceStore';
import { QuickAddTransactionModal } from './QuickAddTransactionModal';
import { SplitExpenseModal } from './SplitExpenseModal';

type DetailRoute = RouteProp<
  { TransactionDetail: { transactionId: string } },
  'TransactionDetail'
>;

const TYPE_LABEL: Record<Transaction['type'], string> = {
  expense: 'Gasto',
  income: 'Ingreso',
  transfer: 'Transferencia',
  card_payment: 'Pago de tarjeta',
};

const SOURCE_LABEL: Record<Transaction['source'], string> = {
  manual: 'Manual',
  sms: 'SMS',
  notification: 'Notificación',
};

export function TransactionDetailScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const navigation = useAppNavigation();
  const route = useRoute<DetailRoute>();
  const currency = useFinanceStore((state) => state.settings.currency);
  const transactions = useFinanceStore((state) => state.transactions);
  const accounts = useFinanceStore((state) => state.accounts);
  const receivables = useFinanceStore((state) => state.receivables);
  const categoryIcons = useFinanceStore((state) => state.categoryIcons);
  const deleteTransaction = useFinanceStore((state) => state.deleteTransaction);
  const [editing, setEditing] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const tx = transactions.find((item) => item.id === route.params.transactionId);
  const linkedDebts = useMemo(
    () => (tx ? debtsForTransaction(receivables, tx.id) : []),
    [receivables, tx],
  );
  const splitSummary = useMemo(
    () => (tx ? summarizeExpenseSplit(tx.amount, linkedDebts) : null),
    [linkedDebts, tx],
  );

  if (!tx) {
    return (
      <Screen>
        <View style={styles.missing}>
          <Text style={{ color: theme.text }}>No encontramos este movimiento.</Text>
        </View>
      </Screen>
    );
  }

  const iconName =
    (categoryIcons[tx.category] as keyof typeof Ionicons.glyphMap | undefined) ??
    'pricetag-outline';
  const amountColor =
    tx.type === 'income' ? theme.success : tx.type === 'expense' ? theme.danger : theme.primary;
  const sourceAccount = tx.accountId
    ? accounts.find((account) => account.id === tx.accountId)
    : undefined;
  const destinationAccount = tx.destinationAccountId
    ? accounts.find((account) => account.id === tx.destinationAccountId)
    : undefined;
  const accountLabel =
    tx.type === 'transfer' || tx.type === 'card_payment'
      ? `${sourceAccount?.name ?? 'Cuenta'} → ${destinationAccount?.name ?? 'Cuenta'}`
      : (sourceAccount?.name ?? 'Sin cuenta');
  const signedAmount = `${tx.type === 'income' ? '+' : tx.type === 'expense' ? '−' : ''}${formatMoney(tx.amount, currency)}`;
  const installmentInfo = installmentProgress(tx);
  const installmentLabel = installmentInfo
    ? installmentInfo.status === 'active'
      ? `Cuota ${installmentInfo.currentInstallment} de ${installmentInfo.totalInstallments} · ${formatMoney(installmentInfo.monthlyQuota, currency)}/mes`
      : installmentInfo.status === 'completed'
        ? `Finalizada (${installmentInfo.totalInstallments} cuotas)`
        : `${installmentInfo.totalInstallments} cuotas · ${formatMoney(installmentInfo.monthlyQuota, currency)}/mes`
    : null;

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={[
          styles.container,
          { paddingBottom: Math.max(insets.bottom + 24, 32) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <PremiumCard style={styles.card}>
          <View style={styles.hero}>
            <View style={[styles.iconCircle, { backgroundColor: `${amountColor}22` }]}>
              <Ionicons name={iconName} size={20} color={amountColor} />
            </View>
            <View style={styles.heroCopy}>
              <Text style={[styles.merchant, { color: theme.text }]} numberOfLines={1}>
                {tx.merchant}
              </Text>
              <Text style={[styles.meta, { color: theme.textMuted }]} numberOfLines={1}>
                {tx.category} · {TYPE_LABEL[tx.type]}
              </Text>
            </View>
            <View style={styles.amountCol}>
              <Text style={[styles.amount, tabularNums, { color: amountColor }]}>{signedAmount}</Text>
              {tx.originalCurrency &&
              tx.originalAmount != null &&
              tx.originalCurrency !== tx.currency ? (
                <Text style={[styles.originalAmount, tabularNums, { color: theme.textMuted }]}>
                  {formatMoney(tx.originalAmount, tx.originalCurrency)}
                </Text>
              ) : null}
            </View>
          </View>

          <View style={[styles.details, { borderTopColor: theme.border }]}>
            <DetailRow label="Fecha" value={formatShortDate(tx.occurredAt)} />
            <DetailRow label="Cuenta" value={accountLabel} />
            {installmentLabel ? <DetailRow label="Cuotas" value={installmentLabel} /> : null}
            <DetailRow label="Origen" value={SOURCE_LABEL[tx.source]} />
            <DetailRow label="Nota" value={tx.note?.trim() ? tx.note : 'Sin nota'} />
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Editar movimiento"
            onPress={() => setEditing(true)}
            style={[styles.primaryButton, { backgroundColor: theme.text }]}
          >
            <Text style={[styles.primaryButtonText, { color: theme.background }]}>Editar movimiento</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Eliminar movimiento"
            onPress={() => setConfirmDeleteOpen(true)}
            style={styles.deleteButton}
          >
            <Text style={[styles.deleteButtonText, { color: theme.danger }]}>
              Eliminar movimiento
            </Text>
          </Pressable>
        </PremiumCard>

        {tx.type === 'expense' && splitSummary ? (
          <View style={styles.splitSection}>
            <Text style={[styles.splitEyebrow, { color: theme.textMuted }]}>
              GASTO COMPARTIDO · POR COBRAR
            </Text>
            <PremiumCard style={styles.card}>
              {linkedDebts.length === 0 ? (
                <View style={styles.splitEmptyRow}>
                  <View style={[styles.splitIconBadge, { backgroundColor: theme.surface }]}>
                    <Ionicons name="people-outline" size={18} color={theme.text} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.splitTitle, { color: theme.text }]}>
                      ¿Alguien te debe parte?
                    </Text>
                    <Text style={[styles.splitSub, { color: theme.textMuted }]}>
                      Divide este gasto y créalo automáticamente en Por cobrar.
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => setSplitOpen(true)}
                    style={({ pressed }) => [
                      styles.splitCta,
                      { backgroundColor: theme.text },
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <Text style={[styles.splitCtaText, { color: theme.background }]}>Dividir</Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  <View style={styles.splitMetrics}>
                    <View style={styles.splitMetricCol}>
                      <Text style={[styles.splitMetricLabel, { color: theme.textMuted }]}>
                        Tu parte real
                      </Text>
                      <Text style={[styles.splitMetricVal, tabularNums, { color: theme.text }]}>
                        {formatMoney(splitSummary.yourNetShare, currency)}
                      </Text>
                    </View>
                    <View style={styles.splitMetricCol}>
                      <Text style={[styles.splitMetricLabel, { color: theme.textMuted }]}>
                        Dividido
                      </Text>
                      <Text style={[styles.splitMetricVal, tabularNums, { color: theme.text }]}>
                        {formatMoney(splitSummary.totalShared, currency)}
                      </Text>
                    </View>
                    <View style={styles.splitMetricCol}>
                      <Text style={[styles.splitMetricLabel, { color: theme.textMuted }]}>
                        Por cobrar
                      </Text>
                      <Text
                        style={[
                          styles.splitMetricVal,
                          tabularNums,
                          {
                            color:
                              splitSummary.totalPending > 0 ? theme.warning : theme.success,
                          },
                        ]}
                      >
                        {formatMoney(splitSummary.totalPending, currency)}
                      </Text>
                    </View>
                  </View>

                  <View style={[styles.splitList, { borderTopColor: theme.border }]}>
                    {linkedDebts.map((debt, index) => {
                      const settled = isDebtSettled(debt);
                      const pending = debtOutstanding(debt);
                      return (
                        <Pressable
                          key={debt.id}
                          onPress={() =>
                            navigation.navigate('ReceivableDebt', {
                              accountId: debt.accountId,
                              debtId: debt.id,
                            })
                          }
                          style={({ pressed }) => [
                            styles.splitDebtRow,
                            index > 0 && {
                              borderTopWidth: StyleSheet.hairlineWidth,
                              borderTopColor: theme.border,
                            },
                            pressed && { opacity: 0.72 },
                          ]}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.splitPerson, { color: theme.text }]}>
                              {debt.personName}
                            </Text>
                            <Text
                              style={[
                                styles.splitDebtStatus,
                                tabularNums,
                                { color: settled ? theme.success : theme.textMuted },
                              ]}
                            >
                              {settled
                                ? `Saldada (${formatMoney(debt.principal, currency)})`
                                : `Pendiente ${formatMoney(pending, currency)} de ${formatMoney(debt.principal, currency)}`}
                            </Text>
                          </View>
                          <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                        </Pressable>
                      );
                    })}
                  </View>

                  {splitSummary.remainingSplittable > 0.01 ? (
                    <Pressable
                      onPress={() => setSplitOpen(true)}
                      style={({ pressed }) => [
                        styles.addMoreSplitBtn,
                        { borderColor: theme.border, backgroundColor: theme.surface },
                        pressed && { opacity: 0.78 },
                      ]}
                    >
                      <Ionicons name="person-add-outline" size={15} color={theme.text} />
                      <Text style={[styles.addMoreSplitText, { color: theme.text }]}>
                        Agregar otra persona
                      </Text>
                    </Pressable>
                  ) : null}
                </>
              )}
            </PremiumCard>
          </View>
        ) : null}
      </ScrollView>

      <QuickAddTransactionModal
        open={editing}
        editingTransaction={tx}
        onClose={() => setEditing(false)}
      />

      {tx.type === 'expense' ? (
        <SplitExpenseModal open={splitOpen} transaction={tx} onClose={() => setSplitOpen(false)} />
      ) : null}

      <ConfirmModal
        open={confirmDeleteOpen}
        title="Eliminar movimiento"
        message={`¿Eliminar “${tx.merchant}”? Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar"
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          deleteTransaction(tx.id);
          setConfirmDeleteOpen(false);
          navigation.goBack();
        }}
      />
    </Screen>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  const { theme } = useAppTheme();
  return (
    <View style={styles.detailRow}>
      <Text style={[styles.detailLabel, { color: theme.textMuted }]}>{label}</Text>
      <Text style={[styles.detailValue, { color: theme.text }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  container: { padding: 16 },
  card: { marginBottom: 0 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCopy: { flex: 1 },
  merchant: { fontSize: 16, fontWeight: '700' },
  meta: { marginTop: 2, fontSize: 12 },
  amountCol: { alignItems: 'flex-end', marginLeft: 8 },
  amount: { fontSize: 16, fontWeight: '800' },
  originalAmount: { marginTop: 2, fontSize: 11 },
  details: { marginTop: 12, paddingTop: 4, borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
  detailRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  detailLabel: { width: 64, fontSize: 13 },
  detailValue: { flex: 1, fontSize: 14, fontWeight: '700' },
  primaryButton: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    paddingVertical: 12,
    marginTop: 14,
  },
  primaryButtonText: { color: '#fff', fontWeight: '700' },
  deleteButton: { alignItems: 'center', paddingTop: 12 },
  deleteButtonText: { fontWeight: '700' },
  splitSection: { marginTop: 14 },
  splitEyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 8,
    marginLeft: 2,
  },
  splitEmptyRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  splitIconBadge: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  splitTitle: { fontSize: 14, fontWeight: '700' },
  splitSub: { fontSize: 12, marginTop: 2, lineHeight: 16 },
  splitCta: {
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  splitCtaText: { fontSize: 12.5, fontWeight: '700' },
  splitMetrics: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  splitMetricCol: { flex: 1 },
  splitMetricLabel: { fontSize: 11, fontWeight: '500', marginBottom: 2 },
  splitMetricVal: { fontSize: 14, fontWeight: '700' },
  splitList: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 4 },
  splitDebtRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
  },
  splitPerson: { fontSize: 14, fontWeight: '700' },
  splitDebtStatus: { fontSize: 12, marginTop: 2 },
  addMoreSplitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    marginTop: 8,
  },
  addMoreSplitText: { fontSize: 13, fontWeight: '600' },
});
