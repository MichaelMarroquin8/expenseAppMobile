import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { showAppAlert } from '../../core/ui/appAlert';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '../../app/navigation/types';
import { convertToBase, getExchangeRates } from '../../backend/exchangeRates';
import { fetchQuotes } from '../../backend/marketQuotes';
import { PremiumCard, Screen } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import { formatMoney, formatQuantity, formatShortDate } from '../../core/utils/format';
import {
  ACCOUNT_SECTION_ORDER,
  accountLast4,
  getAccountDisplayCurrency,
  getAccountDisplayValue,
  getAccountKindLabel,
  isInvestmentKind,
  isLiabilityKind,
  normalizeAccountKind,
} from '../../domain/accounts';
import { holdingsForAccount, summarizePositions } from '../../domain/investments';
import { accountValueInBase, summarizeNetWorth } from '../../domain/netWorth';
import { AccountKind, FinanceAccount } from '../../domain/models';
import { useFinanceStore } from '../../store/useFinanceStore';

type SectionGroup = {
  kind: AccountKind;
  label: string;
  accounts: FinanceAccount[];
};

export function AccountsScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const navigation = useAppNavigation();
  const { baseCurrency, accounts, cards, holdings, applyMarketQuotes } = useFinanceStore(
    useShallow((state) => ({
      baseCurrency: state.settings.currency,
      accounts: state.accounts,
      cards: state.cards,
      holdings: state.holdings,
      applyMarketQuotes: state.applyMarketQuotes,
    })),
  );

  const [rates, setRates] = useState<Record<string, number> | null>(null);
  const [refreshingPrices, setRefreshingPrices] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getExchangeRates(baseCurrency)
      .then((result) => {
        if (!cancelled) setRates(result);
      })
      .catch(() => {
        if (!cancelled) setRates({ [baseCurrency]: 1 });
      });
    return () => {
      cancelled = true;
    };
  }, [baseCurrency]);

  const toBase = useCallback(
    (amount: number, currency: string): number => {
      if (currency === baseCurrency) return amount;
      if (!rates) return 0;
      return convertToBase(amount, currency, baseCurrency, rates) ?? 0;
    },
    [baseCurrency, rates],
  );

  const valueInBase = useCallback(
    (account: FinanceAccount): number => accountValueInBase(account, holdings, baseCurrency, toBase),
    [baseCurrency, holdings, toBase],
  );

  const displayValue = useCallback(
    (account: FinanceAccount): { amount: number; currency: string } => {
      if (!isInvestmentKind(account.kind)) {
        return {
          amount: getAccountDisplayValue(account),
          currency: getAccountDisplayCurrency(account),
        };
      }
      const summary = summarizePositions(
        account,
        holdings,
        rates ? (amount, currency) => toBase(amount, currency) : undefined,
        baseCurrency,
      );
      return { amount: summary.amount, currency: summary.currency };
    },
    [baseCurrency, holdings, rates, toBase],
  );

  const { assetsBase, liabilitiesBase, netWorthBase } = useMemo(() => {
    const summary = summarizeNetWorth(accounts, holdings, baseCurrency, toBase, Boolean(rates));
    return {
      assetsBase: summary.assets,
      liabilitiesBase: summary.liabilities,
      netWorthBase: summary.net,
    };
  }, [accounts, baseCurrency, holdings, rates, toBase]);

  const sections = useMemo((): SectionGroup[] => {
    const map = new Map<AccountKind, FinanceAccount[]>();
    for (const account of accounts) {
      const kind = normalizeAccountKind(account.kind);
      const list = map.get(kind) ?? [];
      list.push(account);
      map.set(kind, list);
    }
    const ordered: SectionGroup[] = [];
    for (const kind of ACCOUNT_SECTION_ORDER) {
      const list = map.get(kind);
      if (!list?.length) continue;
      ordered.push({ kind, label: getAccountKindLabel(kind), accounts: list });
      map.delete(kind);
    }
    for (const [kind, list] of map) {
      ordered.push({ kind, label: getAccountKindLabel(kind), accounts: list });
    }
    return ordered;
  }, [accounts]);

  const quotedSymbols = useMemo(() => {
    const symbols = holdings.map((holding) => holding.symbol.trim()).filter(Boolean);
    for (const account of accounts) {
      if (isInvestmentKind(account.kind) && account.symbol?.trim()) symbols.push(account.symbol.trim());
    }
    return [...new Set(symbols.map((symbol) => symbol.toUpperCase()))];
  }, [accounts, holdings]);

  const sectionSubtotalBase = (list: FinanceAccount[], asLiability: boolean): number => {
    let sum = 0;
    for (const account of list) {
      if (account.excludeFromTotal) continue;
      if (asLiability === isLiabilityKind(account.kind)) {
        sum += valueInBase(account);
      }
    }
    return sum;
  };

  const refreshInvestmentPrices = async () => {
    if (quotedSymbols.length === 0) return;
    setRefreshingPrices(true);
    try {
      const { ok, failed } = await fetchQuotes(quotedSymbols);
      if (ok.length > 0) applyMarketQuotes(ok);
      if (failed.length > 0) {
        showAppAlert(
          'Precios parcialmente actualizados',
          `Se actualizaron ${ok.length}. Fallaron: ${failed.map((item) => item.symbol).join(', ')}`,
        );
      } else {
        showAppAlert('Listo', `Se actualizaron ${ok.length} precio(s) de mercado.`);
      }
    } catch (error) {
      showAppAlert(
        'Error',
        error instanceof Error ? error.message : 'No se pudieron actualizar los precios',
      );
    } finally {
      setRefreshingPrices(false);
    }
  };

  return (
    <Screen>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.container, { paddingBottom: Math.max(insets.bottom + 36, 48) }]}
      >
        {/* Hero directo sobre el lienzo — alineado con Dashboard */}
        <View style={styles.hero}>
          <Text style={[styles.heroLabel, { color: theme.textMuted }]}>Patrimonio neto</Text>
          <Text
            style={[styles.heroFigure, tabularNums, { color: theme.text }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.72}
          >
            {formatMoney(netWorthBase, baseCurrency)}
          </Text>
          <View style={[styles.summaryRow, { borderTopColor: theme.border }]}>
            <View style={styles.summaryCol}>
              <Text style={[styles.summarySmallLabel, { color: theme.textMuted }]}>Activos</Text>
              <Text style={[styles.summarySmallValue, tabularNums, { color: theme.text }]}>
                {formatMoney(assetsBase, baseCurrency)}
              </Text>
            </View>
            <View style={[styles.verticalHairline, { backgroundColor: theme.border }]} />
            <View style={styles.summaryCol}>
              <Text style={[styles.summarySmallLabel, { color: theme.textMuted }]}>Pasivos</Text>
              <Text
                style={[
                  styles.summarySmallValue,
                  tabularNums,
                  { color: liabilitiesBase > 0 ? theme.warning : theme.text },
                ]}
              >
                {formatMoney(liabilitiesBase, baseCurrency)}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.topActions}>
          <Pressable
            style={({ pressed }) => [
              styles.primaryBtn,
              { backgroundColor: theme.text },
              pressed && styles.pressed,
            ]}
            onPress={() => navigation.navigate('AccountForm')}
          >
            <Ionicons name="add" size={18} color={theme.background} />
            <Text style={[styles.primaryBtnText, { color: theme.background }]}>Añadir cuenta</Text>
          </Pressable>

          {quotedSymbols.length > 0 ? (
            <Pressable
              onPress={() => {
                void refreshInvestmentPrices();
              }}
              disabled={refreshingPrices}
              style={({ pressed }) => [
                styles.secondaryBtn,
                { borderColor: theme.border, backgroundColor: theme.card },
                pressed && styles.pressed,
              ]}
            >
              {refreshingPrices ? (
                <ActivityIndicator size="small" color={theme.text} />
              ) : (
                <>
                  <Ionicons name="refresh-outline" size={16} color={theme.text} />
                  <Text style={[styles.secondaryBtnText, { color: theme.text }]}>Precios</Text>
                </>
              )}
            </Pressable>
          ) : null}
        </View>

        {sections.length === 0 ? (
          <View style={[styles.emptyBlock, { borderColor: theme.border }]}>
            <Text style={[styles.emptyText, { color: theme.textMuted }]}>
              Aún no tienes cuentas. Añade efectivo, bancos o un bróker como Hapi, XTB o Trii.
            </Text>
          </View>
        ) : (
          sections.map((section) => {
            const liability = isLiabilityKind(section.kind);
            const subtotal = sectionSubtotalBase(section.accounts, liability);
            return (
              <View key={section.kind} style={styles.section}>
                <View style={styles.sectionHeader}>
                  <Text style={[styles.sectionTitle, { color: theme.textMuted }]}>
                    {section.label.toUpperCase()}
                  </Text>
                  <Text style={[styles.sectionTotal, tabularNums, { color: theme.textMuted }]}>
                    {formatMoney(subtotal, baseCurrency)}
                  </Text>
                </View>

                <PremiumCard style={styles.groupCard}>
                  {section.accounts.map((account, index) => {
                    const shown = displayValue(account);
                    const positions = isInvestmentKind(account.kind)
                      ? holdingsForAccount(holdings, account.id)
                      : [];
                    const iconName = (account.icon ?? 'wallet-outline') as keyof typeof Ionicons.glyphMap;
                    const linkedCard = cards.find((card) => card.accountId === account.id);
                    const digits =
                      accountLast4(account) ??
                      (linkedCard && /^\d{4}$/.test(linkedCard.last4) ? linkedCard.last4 : undefined);
                    const positionMeta =
                      positions.length === 1
                        ? `${formatQuantity(positions[0].quantity)} × ${positions[0].symbol}${
                            positions[0].priceUpdatedAt ? ` · ${formatShortDate(positions[0].priceUpdatedAt)}` : ''
                          }`
                        : positions.length > 1
                          ? `${positions.length} acciones`
                          : null;
                    const badgeColor = account.color || theme.primary;

                    return (
                      <Pressable
                        key={account.id}
                        onPress={() => navigation.navigate('AccountDetail', { accountId: account.id })}
                        style={({ pressed }) => [
                          styles.accountRow,
                          index > 0 && { borderTopWidth: 1, borderTopColor: theme.border },
                          pressed && styles.pressedSoft,
                        ]}
                      >
                        <View style={[styles.iconWrap, { backgroundColor: `${badgeColor}20` }]}>
                          <Ionicons name={iconName} size={18} color={badgeColor} />
                        </View>
                        <View style={styles.accountBody}>
                          <Text style={[styles.accountName, { color: theme.text }]} numberOfLines={1}>
                            {account.name}
                          </Text>
                          <Text style={[styles.accountMeta, { color: theme.textMuted }]} numberOfLines={1}>
                            {positionMeta ??
                              [
                                account.provider,
                                digits ? `•••• ${digits}` : null,
                                liability ? 'Deuda' : null,
                                account.excludeFromTotal ? 'Excluida' : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                          </Text>
                        </View>
                        <View style={styles.accountRight}>
                          <Text
                            style={[
                              styles.balance,
                              tabularNums,
                              { color: liability && shown.amount > 0 ? theme.warning : theme.text },
                            ]}
                          >
                            {formatMoney(shown.amount, shown.currency)}
                          </Text>
                          <Ionicons name="chevron-forward" size={15} color={theme.textMuted} />
                        </View>
                      </Pressable>
                    );
                  })}
                </PremiumCard>
              </View>
            );
          })
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 18,
    paddingTop: 8,
  },
  hero: {
    paddingBottom: 18,
  },
  heroLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  heroFigure: {
    fontSize: 36,
    fontWeight: '700',
    letterSpacing: -1.2,
    marginTop: 6,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
  },
  summaryCol: {
    flex: 1,
  },
  verticalHairline: {
    width: 1,
    height: 28,
    marginHorizontal: 14,
  },
  summarySmallLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  summarySmallValue: {
    fontSize: 15,
    fontWeight: '700',
    marginTop: 3,
  },
  topActions: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 20,
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    paddingVertical: 12,
  },
  primaryBtnText: {
    fontWeight: '700',
    fontSize: 14,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  secondaryBtnText: {
    fontWeight: '600',
    fontSize: 14,
  },
  emptyBlock: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 16,
    paddingVertical: 28,
    paddingHorizontal: 18,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
  },
  section: {
    marginBottom: 8,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  sectionTitle: {
    fontWeight: '700',
    fontSize: 11,
    letterSpacing: 0.7,
  },
  sectionTotal: {
    fontSize: 12,
    fontWeight: '600',
  },
  groupCard: {
    padding: 0,
    overflow: 'hidden',
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountBody: {
    flex: 1,
  },
  accountName: {
    fontWeight: '600',
    fontSize: 15,
  },
  accountMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  accountRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  balance: {
    fontWeight: '700',
    fontSize: 14,
  },
  pressed: {
    opacity: 0.76,
    transform: [{ scale: 0.98 }],
  },
  pressedSoft: {
    opacity: 0.7,
  },
});
