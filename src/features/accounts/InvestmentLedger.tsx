import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppNavigation } from '../../app/navigation/types';
import { fetchQuotes } from '../../backend/marketQuotes';
import { PremiumCard, SectionTitle } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { formatMoney, formatShares, formatShortDate, formatSignedPercent } from '../../core/utils/format';
import { holdingGain, holdingMarketValue, holdingsForAccount } from '../../domain/investments';
import { FinanceAccount, InvestmentHolding } from '../../domain/models';
import { useFinanceStore } from '../../store/useFinanceStore';

export function InvestmentLedger({ account }: { account: FinanceAccount }) {
  const { theme } = useAppTheme();
  const navigation = useAppNavigation();
  const holdings = useFinanceStore((state) => state.holdings);
  const applyMarketQuotes = useFinanceStore((state) => state.applyMarketQuotes);
  const [refreshing, setRefreshing] = useState(false);

  const positions = useMemo(
    () =>
      holdingsForAccount(holdings, account.id).sort((left, right) =>
        left.symbol.localeCompare(right.symbol),
      ),
    [account.id, holdings],
  );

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
        Alert.alert(
          'Precios parciales',
          `No se pudo actualizar: ${failed.map((item) => item.symbol).join(', ')}. Si son de Trii, abre la acción y usa Invertí y %.`,
        );
      }
    } catch (error) {
      Alert.alert(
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
        subtitle="La cantidad y el monto, como salen en Hapi o Trii"
      />

      {positions.length === 0 ? (
        <Text style={[styles.empty, { color: theme.textMuted }]}>
          Todavía no hay acciones. En Hapi anota las fracciones y el valor de la derecha. En Trii, las acciones, lo invertido y el %.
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
            style={[styles.secondaryButton, { borderColor: theme.border, backgroundColor: theme.surface }]}
            accessibilityRole="button"
            accessibilityLabel="Actualizar precios de esta cuenta"
          >
            {refreshing ? (
              <ActivityIndicator color={theme.primary} />
            ) : (
              <>
                <Ionicons name="refresh" size={18} color={theme.primary} />
                <Text style={[styles.secondaryText, { color: theme.text }]}>Actualizar precios</Text>
              </>
            )}
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => openHolding(undefined)}
          style={[styles.addButton, { backgroundColor: theme.primary }]}
          accessibilityRole="button"
          accessibilityLabel="Agregar acción"
        >
          <Ionicons name="add" size={18} color="#fff" />
          <Text style={styles.addButtonText}>Agregar acción</Text>
        </Pressable>
      </View>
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
          <View style={[styles.badge, { backgroundColor: `${theme.primary}22` }]}>
            <Text style={[styles.badgeText, { color: theme.primary }]} numberOfLines={1}>
              {holding.symbol.slice(0, 4)}
            </Text>
          </View>
          <View style={styles.body}>
            <Text style={[styles.name, { color: theme.text }]} numberOfLines={1}>
              {title}
            </Text>
            <Text style={[styles.meta, { color: theme.textMuted }]} numberOfLines={1}>
              {formatShares(holding.quantity)}
              {holding.lastPrice != null ? ` · c/u ${formatMoney(holding.lastPrice, currency)}` : ' · Sin valor'}
            </Text>
            {holding.costBasis != null ? (
              <Text style={[styles.meta, { color: theme.textMuted }]} numberOfLines={1}>
                Invertiste {formatMoney(holding.costBasis, currency)}
              </Text>
            ) : holding.priceUpdatedAt ? (
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                Precio del {formatShortDate(holding.priceUpdatedAt)}
              </Text>
            ) : null}
          </View>
          <View style={styles.valueBlock}>
            <Text style={[styles.value, { color: theme.text }]}>
              {value == null ? '—' : formatMoney(value, currency)}
            </Text>
            {gain ? (
              <Text style={[styles.gain, { color: gainColor }]}>{formatSignedPercent(gain.percent)}</Text>
            ) : null}
            <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
          </View>
        </View>
      </PremiumCard>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  empty: { fontSize: 14, lineHeight: 20, marginBottom: 12, paddingHorizontal: 4 },
  actions: { gap: 10, marginBottom: 8 },
  addButton: {
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  addButtonText: { color: '#fff', fontWeight: '700' },
  secondaryButton: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  secondaryText: { fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  badge: {
    width: 46,
    height: 46,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 12, fontWeight: '800' },
  body: { flex: 1 },
  name: { fontSize: 16, fontWeight: '700' },
  meta: { fontSize: 12, marginTop: 2 },
  valueBlock: { alignItems: 'flex-end', gap: 4 },
  value: { fontSize: 14, fontWeight: '800' },
  gain: { fontSize: 12, fontWeight: '800' },
});
