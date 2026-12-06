import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../core/theme/ThemeProvider';
import { tabularNums } from '../core/theme/tokens';
import { formatMoney } from '../core/utils/format';
import { summarizeInstallments } from '../domain/installments';
import { Transaction } from '../domain/models';
import { PremiumCard } from './ui';

interface InstallmentsSectionProps {
  transactions: Transaction[];
  currency: string;
  accountId?: string;
  cardId?: string;
  onSelectTransaction?: (tx: Transaction) => void;
}

export function InstallmentsSection({
  transactions,
  currency,
  accountId,
  cardId,
  onSelectTransaction,
}: InstallmentsSectionProps) {
  const { theme } = useAppTheme();

  const overview = useMemo(
    () => summarizeInstallments(transactions, { accountId, cardId, projectionMonths: 4 }),
    [accountId, cardId, transactions],
  );

  if (overview.activePlans.length === 0) return null;

  return (
    <View style={styles.wrap}>
      <Text style={[styles.eyebrow, { color: theme.textMuted }]}>COMPRAS A CUOTAS ACTIVAS</Text>
      <PremiumCard>
        <View style={styles.summaryRow}>
          <View style={styles.summaryCol}>
            <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>Cuota de este mes</Text>
            <Text style={[styles.summaryValue, tabularNums, { color: theme.danger }]}>
              {formatMoney(overview.monthlyQuotaTotal, currency)}
            </Text>
          </View>
          <View style={[styles.summaryDivider, { backgroundColor: theme.border }]} />
          <View style={styles.summaryCol}>
            <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>Pendiente en cuotas</Text>
            <Text style={[styles.summaryValue, tabularNums, { color: theme.text }]}>
              {formatMoney(overview.totalRemainingDebt, currency)}
            </Text>
          </View>
        </View>

        {overview.upcomingMonths.length > 1 ? (
          <View style={[styles.projectionStrip, { borderTopColor: theme.border }]}>
            {overview.upcomingMonths.map((item, idx) => (
              <View
                key={item.monthKey}
                style={[
                  styles.projectionCell,
                  idx === 0 && { backgroundColor: theme.surface },
                ]}
              >
                <Text style={[styles.projectionMonth, { color: theme.textMuted }]} numberOfLines={1}>
                  {item.label}
                </Text>
                <Text
                  style={[
                    styles.projectionVal,
                    tabularNums,
                    { color: item.totalQuota > 0 ? theme.text : theme.textMuted },
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.72}
                >
                  {item.totalQuota > 0 ? formatMoney(item.totalQuota, currency) : '—'}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        <View style={[styles.planList, { borderTopColor: theme.border }]}>
          {overview.activePlans.map((plan, index) => {
            const pct = Math.min(100, Math.max(4, Math.round(plan.progressRatio * 100)));
            const remainingLabel =
              plan.remainingAfterCurrent === 0
                ? 'Última cuota este mes'
                : plan.remainingAfterCurrent === 1
                  ? 'Queda 1 cuota después'
                  : `Quedan ${plan.remainingAfterCurrent} cuotas después`;
            return (
              <Pressable
                key={plan.transaction.id}
                disabled={!onSelectTransaction}
                onPress={() => onSelectTransaction?.(plan.transaction)}
                style={({ pressed }) => [
                  styles.planRow,
                  index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  pressed && { opacity: 0.72 },
                ]}
              >
                <View style={styles.planTop}>
                  <Text style={[styles.planMerchant, { color: theme.text }]} numberOfLines={1}>
                    {plan.transaction.merchant}
                  </Text>
                  <View style={[styles.quotaPill, { backgroundColor: theme.surface }]}>
                    <Text style={[styles.quotaPillText, tabularNums, { color: theme.text }]}>
                      Cuota {plan.currentInstallment}/{plan.totalInstallments}
                    </Text>
                  </View>
                </View>

                <View style={styles.planMetaRow}>
                  <Text style={[styles.planQuotaAmount, tabularNums, { color: theme.danger }]}>
                    {formatMoney(plan.monthlyQuota, currency)}/mes
                  </Text>
                  <Text style={[styles.planTotalMeta, tabularNums, { color: theme.textMuted }]}>
                    Total {formatMoney(plan.transaction.amount, currency)}
                  </Text>
                </View>

                <View style={[styles.track, { backgroundColor: theme.surface }]}>
                  <View style={[styles.fill, { width: `${pct}%`, backgroundColor: theme.text }]} />
                </View>

                <View style={styles.planFoot}>
                  <Text style={[styles.planFootText, { color: theme.textMuted }]}>{remainingLabel}</Text>
                  {onSelectTransaction ? (
                    <Ionicons name="chevron-forward" size={14} color={theme.textMuted} />
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      </PremiumCard>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 4, marginBottom: 4 },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 8,
    marginLeft: 2,
  },
  summaryRow: { flexDirection: 'row', alignItems: 'center' },
  summaryCol: { flex: 1 },
  summaryDivider: { width: StyleSheet.hairlineWidth, height: 32, marginHorizontal: 12 },
  summaryLabel: { fontSize: 11, fontWeight: '500', marginBottom: 3 },
  summaryValue: { fontSize: 17, fontWeight: '800', letterSpacing: -0.3 },
  projectionStrip: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  projectionCell: {
    flex: 1,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 7,
    alignItems: 'center',
  },
  projectionMonth: { fontSize: 10, fontWeight: '600', marginBottom: 2 },
  projectionVal: { fontSize: 11, fontWeight: '700' },
  planList: {
    marginTop: 12,
    paddingTop: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  planRow: { paddingVertical: 11 },
  planTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  planMerchant: { flex: 1, fontSize: 14, fontWeight: '700' },
  quotaPill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  quotaPillText: { fontSize: 11, fontWeight: '700' },
  planMetaRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 5,
    marginBottom: 8,
  },
  planQuotaAmount: { fontSize: 14, fontWeight: '700' },
  planTotalMeta: { fontSize: 12, fontWeight: '500' },
  track: { height: 4, borderRadius: 999, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 999 },
  planFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 7,
  },
  planFootText: { fontSize: 11, fontWeight: '500' },
});
