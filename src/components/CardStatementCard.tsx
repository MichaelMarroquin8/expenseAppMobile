import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../core/theme/ThemeProvider';
import { tabularNums } from '../core/theme/tokens';
import { formatMoney } from '../core/utils/format';
import { buildCardStatements, type CardStatementCycle } from '../domain/cardStatements';
import type { FinanceAccount, PaymentCard, Transaction } from '../domain/models';
import { PremiumCard } from './ui';

interface CardStatementCardProps {
  card: PaymentCard;
  accounts: FinanceAccount[];
  transactions: Transaction[];
  currency: string;
  onConfigureDates?: () => void;
  onPayStatement?: (suggestedAmount: number) => void;
}

export function CardStatementCard({
  card,
  accounts,
  transactions,
  currency,
  onConfigureDates,
  onPayStatement,
}: CardStatementCardProps) {
  const { theme } = useAppTheme();

  const overview = useMemo(
    () => buildCardStatements(card, accounts, transactions),
    [accounts, card, transactions],
  );

  const [view, setView] = useState<'closed' | 'open'>(overview.recommendedView);

  useEffect(() => {
    setView(overview.recommendedView);
  }, [card.id, overview.recommendedView]);

  if (card.cardType !== 'credit') return null;

  if (!overview.hasSchedule) {
    return (
      <View style={styles.wrap}>
        <Text style={[styles.eyebrow, { color: theme.textMuted }]}>CICLO DE CORTE</Text>
        <PremiumCard>
          <View style={styles.setupRow}>
            <View style={styles.setupCopy}>
              <Text style={[styles.setupTitle, { color: theme.text }]}>
                Calcula tu extracto estimado
              </Text>
              <Text style={[styles.setupDesc, { color: theme.textMuted }]}>
                Agrega el día de corte y de pago de esta tarjeta para separar compras del periodo actual, cuotas del ciclo y fecha límite.
              </Text>
            </View>
            {onConfigureDates ? (
              <Pressable
                onPress={onConfigureDates}
                style={({ pressed }) => [
                  styles.setupBtn,
                  { backgroundColor: theme.text },
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text style={[styles.setupBtnText, { color: theme.background }]}>Configurar</Text>
              </Pressable>
            ) : null}
          </View>
        </PremiumCard>
      </View>
    );
  }

  const activeCycle: CardStatementCycle | null =
    view === 'closed' ? overview.closedCycle : overview.openCycle;
  if (!activeCycle) return null;

  const badge = (() => {
    if (activeCycle.kind === 'closed') {
      if (activeCycle.isPaid) {
        return { label: 'Al día', bg: `${theme.success}1C`, color: theme.success };
      }
      if (activeCycle.daysUntilDue !== null) {
        if (activeCycle.daysUntilDue < 0) {
          return {
            label: `Venció hace ${Math.abs(activeCycle.daysUntilDue)}d`,
            bg: `${theme.danger}1C`,
            color: theme.danger,
          };
        }
        if (activeCycle.daysUntilDue === 0) {
          return { label: 'Vence hoy', bg: `${theme.danger}1C`, color: theme.danger };
        }
        if (activeCycle.daysUntilDue <= 5) {
          return {
            label: `Vence en ${activeCycle.daysUntilDue}d · ${activeCycle.dueDateLabel}`,
            bg: `${theme.warning}1E`,
            color: theme.warning,
          };
        }
        return {
          label: `Pago ${activeCycle.dueDateLabel}`,
          bg: theme.surface,
          color: theme.text,
        };
      }
      return { label: `Cortó ${activeCycle.cutDateLabel}`, bg: theme.surface, color: theme.textMuted };
    }

    if (activeCycle.daysUntilCut <= 0) {
      return { label: 'Corta hoy', bg: `${theme.warning}1E`, color: theme.warning };
    }
    return {
      label: `Corta en ${activeCycle.daysUntilCut}d · ${activeCycle.cutDateLabel}`,
      bg: theme.surface,
      color: theme.textMuted,
    };
  })();

  const headlineLabel =
    activeCycle.kind === 'closed'
      ? activeCycle.isPaid
        ? 'Extracto cubierto'
        : 'Estimado a pagar del extracto'
      : 'Acumulado para próximo corte';

  const headlineColor =
    activeCycle.kind === 'closed'
      ? activeCycle.isPaid
        ? theme.success
        : theme.danger
      : activeCycle.estimatedToPay > 0
        ? theme.text
        : theme.textMuted;

  return (
    <View style={styles.wrap}>
      <View style={styles.eyebrowRow}>
        <Text style={[styles.eyebrow, { color: theme.textMuted }]}>EXTRACTO POR CORTE</Text>
        <View style={[styles.switcher, { borderColor: theme.border, backgroundColor: theme.card }]}>
          {(
            [
              { id: 'open' as const, label: 'En curso' },
              { id: 'closed' as const, label: 'Último corte' },
            ] as const
          ).map((tab) => {
            const active = view === tab.id;
            const showUnpaidDot =
              tab.id === 'closed' &&
              overview.closedCycle &&
              !overview.closedCycle.isPaid &&
              overview.closedCycle.estimatedToPay > 0;
            return (
              <Pressable
                key={tab.id}
                onPress={() => setView(tab.id)}
                style={[styles.switchPill, active && { backgroundColor: theme.text }]}
              >
                {showUnpaidDot && !active ? (
                  <View style={[styles.unpaidDot, { backgroundColor: theme.warning }]} />
                ) : null}
                <Text
                  style={[
                    styles.switchPillText,
                    { color: active ? theme.background : theme.textMuted },
                  ]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <PremiumCard>
        <View style={styles.topMetaRow}>
          <View style={styles.periodWrap}>
            <Ionicons name="calendar-outline" size={13} color={theme.textMuted} />
            <Text style={[styles.periodText, tabularNums, { color: theme.textMuted }]}>
              {activeCycle.periodLabel}
            </Text>
          </View>
          <View style={[styles.badge, { backgroundColor: badge.bg }]}>
            <Text style={[styles.badgeText, tabularNums, { color: badge.color }]}>
              {badge.label}
            </Text>
          </View>
        </View>

        <Text style={[styles.headlineLabel, { color: theme.textMuted }]}>{headlineLabel}</Text>
        <Text
          style={[styles.headlineAmount, tabularNums, { color: headlineColor }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
        >
          {formatMoney(activeCycle.estimatedToPay, currency)}
        </Text>

        {activeCycle.kind === 'open' && activeCycle.dueDateLabel ? (
          <Text style={[styles.dueHint, { color: theme.textMuted }]}>
            Fecha límite de pago estimada: {activeCycle.dueDateLabel}
          </Text>
        ) : null}

        <View style={[styles.breakdown, { borderTopColor: theme.border }]}>
          <View style={styles.breakRow}>
            <Text style={[styles.breakLabel, { color: theme.textMuted }]}>
              Compras de contado ({activeCycle.oneShotCount})
            </Text>
            <Text style={[styles.breakVal, tabularNums, { color: theme.text }]}>
              {formatMoney(activeCycle.oneShotTotal, currency)}
            </Text>
          </View>

          <View style={styles.breakRow}>
            <Text style={[styles.breakLabel, { color: theme.textMuted }]}>
              Cuotas en este corte ({activeCycle.installmentItems.length})
            </Text>
            <Text style={[styles.breakVal, tabularNums, { color: theme.text }]}>
              {formatMoney(activeCycle.installmentsTotal, currency)}
            </Text>
          </View>

          {activeCycle.installmentItems.length > 0 ? (
            <View style={[styles.quotaMiniList, { backgroundColor: theme.surface }]}>
              {activeCycle.installmentItems.slice(0, 3).map((item) => (
                <View key={item.transaction.id} style={styles.quotaMiniRow}>
                  <Text style={[styles.quotaMiniName, { color: theme.textMuted }]} numberOfLines={1}>
                    {item.transaction.merchant} · {item.installmentNumber}/{item.totalInstallments}
                  </Text>
                  <Text style={[styles.quotaMiniVal, tabularNums, { color: theme.text }]}>
                    {formatMoney(item.quota, currency)}
                  </Text>
                </View>
              ))}
              {activeCycle.installmentItems.length > 3 ? (
                <Text style={[styles.quotaMiniMore, { color: theme.textMuted }]}>
                  +{activeCycle.installmentItems.length - 3} cuotas más en este corte
                </Text>
              ) : null}
            </View>
          ) : null}

          {activeCycle.paymentsApplied > 0 ? (
            <View style={styles.breakRow}>
              <Text style={[styles.breakLabel, { color: theme.textMuted }]}>Pagos aplicados</Text>
              <Text style={[styles.breakVal, tabularNums, { color: theme.success }]}>
                −{formatMoney(activeCycle.paymentsApplied, currency)}
              </Text>
            </View>
          ) : null}
        </View>

        {onPayStatement && activeCycle.estimatedToPay > 0 ? (
          <Pressable
            onPress={() => onPayStatement(activeCycle.estimatedToPay)}
            style={({ pressed }) => [
              styles.payActionBtn,
              {
                borderColor: activeCycle.kind === 'closed' ? theme.text : theme.border,
                backgroundColor: activeCycle.kind === 'closed' ? theme.text : theme.surface,
              },
              pressed && { opacity: 0.8 },
            ]}
          >
            <Text
              style={[
                styles.payActionText,
                tabularNums,
                { color: activeCycle.kind === 'closed' ? theme.background : theme.text },
              ]}
            >
              {activeCycle.kind === 'closed'
                ? `Pagar extracto (${formatMoney(activeCycle.estimatedToPay, currency)})`
                : `Abonar al corte (${formatMoney(activeCycle.estimatedToPay, currency)})`}
            </Text>
          </Pressable>
        ) : null}
      </PremiumCard>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 4, marginBottom: 4 },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    marginLeft: 2,
    gap: 8,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  switcher: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 999,
    padding: 2,
    gap: 2,
  },
  switchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  unpaidDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  switchPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  setupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  setupCopy: { flex: 1 },
  setupTitle: { fontSize: 14, fontWeight: '700', marginBottom: 3 },
  setupDesc: { fontSize: 12, lineHeight: 17 },
  setupBtn: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  setupBtnText: { fontSize: 12, fontWeight: '700' },
  topMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  periodWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  periodText: { fontSize: 12, fontWeight: '600' },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  badgeText: { fontSize: 11, fontWeight: '700' },
  headlineLabel: { fontSize: 12, fontWeight: '500' },
  headlineAmount: {
    fontSize: 25,
    fontWeight: '800',
    letterSpacing: -0.5,
    marginTop: 2,
  },
  dueHint: { fontSize: 11.5, marginTop: 4 },
  breakdown: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 7,
  },
  breakRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  breakLabel: { fontSize: 12.5, fontWeight: '500' },
  breakVal: { fontSize: 13, fontWeight: '700' },
  quotaMiniList: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 5,
  },
  quotaMiniRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  quotaMiniName: { flex: 1, fontSize: 11.5, fontWeight: '500' },
  quotaMiniVal: { fontSize: 11.5, fontWeight: '700' },
  quotaMiniMore: { fontSize: 11, fontWeight: '500', marginTop: 2 },
  payActionBtn: {
    marginTop: 12,
    borderWidth: 1,
    borderRadius: 11,
    alignItems: 'center',
    paddingVertical: 11,
  },
  payActionText: { fontSize: 13, fontWeight: '700' },
});
