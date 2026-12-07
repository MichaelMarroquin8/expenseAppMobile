import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { showAppAlert } from '../../core/ui/appAlert';
import { useAppNavigation } from '../../app/navigation/types';
import { convertToBase, getExchangeRates } from '../../backend/exchangeRates';
import { fetchQuotes } from '../../backend/marketQuotes';
import { ConfirmModal, PremiumCard, SectionTitle } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import { formatMoney, formatShares, formatShortDate, formatSignedPercent } from '../../core/utils/format';
import {
  holdingGain,
  holdingMarketValue,
  holdingsForAccount,
  summarizeTrackedHoldings,
} from '../../domain/investments';
import { FinanceAccount, InvestmentHolding } from '../../domain/models';
import { moneyDiffers } from '../../domain/receivables';
import { useFinanceStore } from '../../store/useFinanceStore';

export function InvestmentLedger({ account }: { account: FinanceAccount }) {
  const { theme } = useAppTheme();
  const navigation = useAppNavigation();
  const holdings = useFinanceStore((state) => state.holdings);
  const applyMarketQuotes = useFinanceStore((state) => state.applyMarketQuotes);
  const alignInvestmentBalance = useFinanceStore((state) => state.alignInvestmentBalance);
  const [refreshing, setRefreshing] = useState(false);
  const [alignOpen, setAlignOpen] = useState(false);
  const [rates, setRates] = useState<Record<string, number> | null>(null);

  const positions = useMemo(
    () =>
      holdingsForAccount(holdings, account.id).sort((left, right) =>
        left.symbol.localeCompare(right.symbol),
      ),
    [account.id, holdings],
  );

  const needsConversion = useMemo(
    () =>
      positions.some(
        (holding) =>
          holding.priceCurrency &&
          holding.priceCurrency.toUpperCase() !== account.currency.toUpperCase(),
      ),
    [account.currency, positions],
  );

  useEffect(() => {
    if (!needsConversion) {
      setRates(null);
      return;
    }
    let cancelled = false;
    getExchangeRates(account.currency)
      .then((result) => {
        if (!cancelled) setRates(result);
      })
      .catch(() => {
        if (!cancelled) setRates(null);
      });
    return () => {
      cancelled = true;
    };
  }, [account.currency, needsConversion]);

  const toAccountCurrency = useCallback(
    (amount: number, fromCurrency: string): number | null => {
      if (fromCurrency.toUpperCase() === account.currency.toUpperCase()) return amount;
      if (!rates) return null;
      return convertToBase(amount, fromCurrency, account.currency, rates);
    },
    [account.currency, rates],
  );

  const summary = useMemo(
    () => summarizeTrackedHoldings(account, holdings, needsConversion ? toAccountCurrency : undefined),
    [account, holdings, needsConversion, toAccountCurrency],
  );

  const unallocated = summary.comparableToAccount
    ? Math.max(0, account.balance - summary.trackedAmount)
    : 0;
  const shortfall =
    summary.comparableToAccount && summary.trackedAmount - account.balance > 0.009;
  const mismatch =
    summary.valuedCount > 0 &&
    summary.comparableToAccount &&
    moneyDiffers(account.balance, summary.trackedAmount);

  const openHolding = (holdingId?: string) => {
    navigation.navigate('InvestmentHolding', { accountId: account.id, holdingId });
  };

  const refreshPrices = async () => {
    const symbols = positions.map((holding) => holding.symbol).filter(Boolean);
    if (symbols.length === 0) return;
    setRefreshing(true);
    try {
      const { ok, failed } = await fetchQuotes(symbols);
      if (ok.length > 0) applyMarketQuotes(ok);
      if (failed.length > 0) {
        showAppAlert(
          'Precios parciales',
          `No se pudo actualizar: ${failed.map((item) => item.symbol).join(', ')}. Si son de Trii, abre la acción y usa Invertí y %.`,
        );
      }
    } catch (error) {
      showAppAlert(
        'No se pudieron actualizar',
        error instanceof Error ? error.message : 'Error al consultar el mercado',
      );
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <View>
      <SectionTitle
        title="Acciones"
        subtitle="Saldo total editable arriba y desglose por posición abajo"
      />

      {/* Resumen comparativo: Saldo total manual vs Acumulado en acciones (igual que Préstamos) */}
      <PremiumCard>
        <View style={styles.summaryRow}>
          <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>Saldo total</Text>
          <Text style={[styles.summaryValue, tabularNums, { color: theme.text }]}>
            {formatMoney(account.balance, account.currency)}
          </Text>
        </View>
        <View style={styles.summaryRow}>
          <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>
            Acumulado en acciones{summary.positionCount > 0 ? ` (${summary.positionCount})` : ''}
          </Text>
          <Text style={[styles.summaryValue, tabularNums, { color: theme.text }]}>
            {summary.valuedCount > 0
              ? formatMoney(summary.trackedAmount, summary.currency)
              : formatMoney(0, account.currency)}
          </Text>
        </View>
        {summary.totalGain && summary.totalCostBasis != null ? (
          <View style={styles.summaryRow}>
            <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>Ganancia / pérdida</Text>
            <Text
              style={[
                styles.summaryValue,
                tabularNums,
                { color: summary.totalGain.amount < 0 ? theme.danger : theme.success },
              ]}
            >
              {summary.totalGain.amount >= 0 ? '+' : ''}
              {formatMoney(summary.totalGain.amount, summary.currency)} (
              {formatSignedPercent(summary.totalGain.percent)})
            </Text>
          </View>
        ) : null}

        {summary.valuedCount > 0 && !summary.comparableToAccount ? (
          <Text style={[styles.notice, { color: theme.textMuted }]}>
            Algunas acciones cotizan en otra moneda ({summary.currency}) distinta a la cuenta ({account.currency}).
          </Text>
        ) : null}

        {unallocated > 0.009 && summary.positionCount > 0 ? (
          <Text style={[styles.notice, { color: theme.warning }]}>
            Sin asignar a acciones: {formatMoney(unallocated, account.currency)}. Este monto está en tu saldo total (efectivo en el bróker o posiciones sin detallar).
          </Text>
        ) : null}

        {shortfall ? (
          <Text style={[styles.notice, { color: theme.warning }]}>
            El acumulado de acciones suma más que el saldo total de la cuenta.
          </Text>
        ) : null}

        {mismatch ? (
          <Pressable
            onPress={() => setAlignOpen(true)}
            style={({ pressed }) => [
              styles.alignButton,
              { borderColor: theme.border },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Igualar el saldo a las acciones"
          >
            <Text style={[styles.alignButtonText, { color: theme.primary }]}>
              Igualar el saldo a las acciones
            </Text>
          </Pressable>
        ) : summary.valuedCount > 0 && summary.comparableToAccount ? (
          <Text style={[styles.matchHint, { color: theme.textMuted }]}>
            El saldo total coincide con tus acciones.
          </Text>
        ) : null}
      </PremiumCard>

      {positions.length === 0 ? (
        <Text style={[styles.empty, { color: theme.textMuted }]}>
          Puedes dejar solo el saldo manual arriba (tocando el lápiz) o agregar cada acción para llevar el desglose por separado.
        </Text>
      ) : (
        positions.map((holding) => (
          <HoldingRow key={holding.id} holding={holding} onPress={() => openHolding(holding.id)} />
        ))
      )}

      <View style={styles.actions}>
        {positions.length > 0 ? (
          <Pressable
            onPress={refreshPrices}
            disabled={refreshing}
            style={({ pressed }) => [
              styles.secondaryButton,
              { borderColor: theme.border, backgroundColor: theme.surface },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Actualizar precios de esta cuenta"
          >
            {refreshing ? (
              <ActivityIndicator color={theme.primary} />
            ) : (
              <>
                <Ionicons name="refresh" size={18} color={theme.text} />
                <Text style={[styles.secondaryText, { color: theme.text }]}>Actualizar precios</Text>
              </>
            )}
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => openHolding(undefined)}
          style={({ pressed }) => [
            styles.addButton,
            { backgroundColor: theme.text },
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Agregar acción"
        >
          <Ionicons name="add" size={18} color={theme.background} />
          <Text style={[styles.addButtonText, { color: theme.background }]}>Agregar acción</Text>
        </Pressable>
      </View>

      <ConfirmModal
        open={alignOpen}
        title="Igualar saldo"
        message={
          shortfall
            ? `El saldo total de ${account.name} pasará a ${formatMoney(summary.trackedAmount, account.currency)}, igual al acumulado de tus acciones.`
            : `El saldo total de ${account.name} pasará a ${formatMoney(summary.trackedAmount, account.currency)} (se ajustará el saldo sin asignar).`
        }
        confirmLabel="Igualar"
        tone="primary"
        icon="swap-horizontal-outline"
        onCancel={() => setAlignOpen(false)}
        onConfirm={() => {
          alignInvestmentBalance(account.id, summary.trackedAmount);
          setAlignOpen(false);
        }}
      />
    </View>
  );
}

function HoldingRow({ holding, onPress }: { holding: InvestmentHolding; onPress: () => void }) {
  const { theme } = useAppTheme();
  const value = holdingMarketValue(holding);
  const gain = holdingGain(holding);
  const currency = holding.priceCurrency || 'USD';
  const title = holding.name && holding.name.toUpperCase() !== holding.symbol ? holding.name : holding.symbol;
  const gainColor = gain == null ? theme.textMuted : gain.amount < 0 ? theme.danger : theme.success;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${holding.symbol}, ${formatShares(holding.quantity)}`}
    >
      <PremiumCard>
        <View style={styles.row}>
          <View style={[styles.badge, { backgroundColor: `${theme.primary}1A` }]}>
            <Text style={[styles.badgeText, { color: theme.primary }]} numberOfLines={1}>
              {holding.symbol.slice(0, 4)}
            </Text>
          </View>
          <View style={styles.body}>
            <Text style={[styles.name, { color: theme.text }]} numberOfLines={1}>
              {title}
            </Text>
            <Text style={[styles.meta, tabularNums, { color: theme.textMuted }]} numberOfLines={1}>
              {formatShares(holding.quantity)}
              {holding.lastPrice != null ? ` · c/u ${formatMoney(holding.lastPrice, currency)}` : ' · Sin valor'}
            </Text>
            {holding.costBasis != null ? (
              <Text style={[styles.meta, tabularNums, { color: theme.textMuted }]} numberOfLines={1}>
                Invertiste {formatMoney(holding.costBasis, currency)}
              </Text>
            ) : holding.priceUpdatedAt ? (
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                Precio del {formatShortDate(holding.priceUpdatedAt)}
              </Text>
            ) : null}
          </View>
          <View style={styles.valueBlock}>
            <Text style={[styles.value, tabularNums, { color: theme.text }]}>
              {value == null ? '—' : formatMoney(value, currency)}
            </Text>
            {gain ? (
              <Text style={[styles.gain, tabularNums, { color: gainColor }]}>
                {formatSignedPercent(gain.percent)}
              </Text>
            ) : null}
            <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
          </View>
        </View>
      </PremiumCard>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 8,
  },
  summaryLabel: { fontSize: 13, flex: 1 },
  summaryValue: { fontSize: 14, fontWeight: '700' },
  notice: { fontSize: 12, lineHeight: 17, marginTop: 4 },
  matchHint: { fontSize: 12, marginTop: 4 },
  alignButton: {
    marginTop: 10,
    borderWidth: 1,
    borderRadius: 12,
    alignItems: 'center',
    paddingVertical: 10,
  },
  alignButtonText: { fontWeight: '700', fontSize: 13 },
  empty: { fontSize: 13, lineHeight: 19, marginBottom: 12, paddingHorizontal: 4 },
  actions: { gap: 10, marginBottom: 14 },
  addButton: {
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  addButtonText: { fontWeight: '700', fontSize: 14 },
  secondaryButton: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  secondaryText: { fontWeight: '600', fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  badge: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 12, fontWeight: '800' },
  body: { flex: 1 },
  name: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 12, marginTop: 2 },
  valueBlock: { alignItems: 'flex-end', gap: 3 },
  value: { fontSize: 14, fontWeight: '700' },
  gain: { fontSize: 12, fontWeight: '700' },
  pressed: { opacity: 0.75, transform: [{ scale: 0.99 }] },
});
