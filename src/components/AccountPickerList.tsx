import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../core/theme/ThemeProvider';
import { tabularNums } from '../core/theme/tokens';
import { formatMoney } from '../core/utils/format';
import {
  ACCOUNT_SECTION_ORDER,
  accountLast4,
  defaultIconForKind,
  getAccountDisplayCurrency,
  getAccountDisplayValue,
  isInvestmentKind,
  isLiabilityKind,
  normalizeAccountKind,
} from '../domain/accounts';
import { summarizePositions } from '../domain/investments';
import type { AccountKind, FinanceAccount, InvestmentHolding, PaymentCard } from '../domain/models';

const PICKER_SECTION_TITLES: Record<AccountKind, string> = {
  default: 'BANCOS',
  cash: 'EFECTIVO',
  debit_card: 'TARJETAS DE DÉBITO',
  virtual: 'CUENTAS VIRTUALES',
  credit_card: 'TARJETAS DE CRÉDITO',
  investment: 'INVERSIONES',
  receivable: 'POR COBRAR',
  payable: 'POR PAGAR',
  bank: 'BANCOS',
  wallet: 'CUENTAS VIRTUALES',
  broker: 'INVERSIONES',
};

/**
 * Resuelve los últimos 4 dígitos visibles de una cuenta o de su tarjeta asociada.
 */
export const resolveAccountDisplayLast4 = (
  account: FinanceAccount,
  cards: PaymentCard[],
): string | undefined => {
  const direct = accountLast4(account);
  if (direct) return direct;
  const kind = normalizeAccountKind(account.kind);
  const linked =
    (kind === 'credit_card'
      ? cards.find((card) => card.accountId === account.id && card.cardType === 'credit')
      : undefined) ?? cards.find((card) => card.accountId === account.id);
  return linked?.last4 && /^\d{4}$/.test(linked.last4) ? linked.last4 : undefined;
};

const formatAccountValue = (
  account: FinanceAccount,
  holdings: InvestmentHolding[],
): { label: string; numeric: number } => {
  if (isInvestmentKind(account.kind)) {
    const summary = summarizePositions(account, holdings);
    if (summary.positionCount > 0 && summary.mixed) {
      return { label: 'Varias monedas', numeric: summary.amount };
    }
    return {
      label: formatMoney(summary.amount, summary.currency),
      numeric: summary.amount,
    };
  }
  const value = getAccountDisplayValue(account);
  return {
    label: formatMoney(value, getAccountDisplayCurrency(account)),
    numeric: value,
  };
};

interface AccountPickerListProps {
  accounts: FinanceAccount[];
  cards: PaymentCard[];
  holdings?: InvestmentHolding[];
  selectedId?: string;
  allowNone?: boolean;
  noneLabel?: string;
  noneSubtitle?: string;
  emptyMessage?: string;
  onSelect: (accountId: string | undefined) => void;
}

export function AccountPickerList({
  accounts,
  cards,
  holdings = [],
  selectedId,
  allowNone = false,
  noneLabel = 'Sin cuenta',
  noneSubtitle = 'Opcional · no afecta saldos',
  emptyMessage = 'Sin cuentas disponibles.',
  onSelect,
}: AccountPickerListProps) {
  const { theme } = useAppTheme();

  const sections = useMemo(() => {
    const byKind = new Map<AccountKind, FinanceAccount[]>();
    for (const acc of accounts) {
      const kind = normalizeAccountKind(acc.kind);
      const bucket = byKind.get(kind);
      if (bucket) bucket.push(acc);
      else byKind.set(kind, [acc]);
    }
    const ordered: Array<{ kind: AccountKind; title: string; items: FinanceAccount[] }> = [];
    for (const kind of ACCOUNT_SECTION_ORDER) {
      const list = byKind.get(kind);
      if (!list || list.length === 0) continue;
      const sorted = [...list].sort((a, b) => {
        const diff = getAccountDisplayValue(b) - getAccountDisplayValue(a);
        if (Math.abs(diff) > 0.01) return diff;
        return a.name.localeCompare(b.name, 'es');
      });
      ordered.push({
        kind,
        title: PICKER_SECTION_TITLES[kind] ?? 'CUENTAS',
        items: sorted,
      });
    }
    return ordered;
  }, [accounts]);

  if (accounts.length === 0 && !allowNone) {
    return <Text style={[styles.empty, { color: theme.textMuted }]}>{emptyMessage}</Text>;
  }

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      bounces={false}
    >
      {allowNone ? (
        <View style={[styles.groupCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Pressable
            onPress={() => onSelect(undefined)}
            accessibilityRole="button"
            accessibilityState={{ selected: !selectedId }}
            accessibilityLabel="Sin cuenta"
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <View
              style={[
                styles.iconBadge,
                {
                  backgroundColor: !selectedId ? theme.text : theme.background,
                  borderColor: theme.border,
                  borderWidth: 1,
                },
              ]}
            >
              <Ionicons
                name="remove-circle-outline"
                size={16}
                color={!selectedId ? theme.background : theme.textMuted}
              />
            </View>
            <View style={styles.rowBody}>
              <Text
                style={[
                  styles.rowTitle,
                  { color: theme.text },
                  !selectedId && styles.rowTitleSelected,
                ]}
              >
                {noneLabel}
              </Text>
              <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                {noneSubtitle}
              </Text>
            </View>
            {!selectedId ? <Ionicons name="checkmark" size={18} color={theme.primary} /> : null}
          </Pressable>
        </View>
      ) : null}

      {sections.map((section) => (
        <View key={section.kind} style={styles.sectionBlock}>
          <Text style={[styles.kicker, { color: theme.textMuted }]}>{section.title}</Text>
          <View style={[styles.groupCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            {section.items.map((acc, idx) => {
              const selected = selectedId === acc.id;
              const iconName = (acc.icon ??
                defaultIconForKind(acc.kind)) as keyof typeof Ionicons.glyphMap;
              const last4 = resolveAccountDisplayLast4(acc, cards);
              const liability = isLiabilityKind(acc.kind);
              const money = formatAccountValue(acc, holdings);

              const subtitleParts: string[] = [];
              if (acc.provider && acc.provider.trim().toLowerCase() !== acc.name.trim().toLowerCase()) {
                subtitleParts.push(acc.provider.trim());
              }
              if (last4) {
                subtitleParts.push(`•••• ${last4}`);
              }
              const subtitle = subtitleParts.join(' · ');

              return (
                <Pressable
                  key={acc.id}
                  onPress={() => onSelect(acc.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`${acc.name}${last4 ? ` terminación ${last4}` : ''}, ${money.label}`}
                  style={({ pressed }) => [
                    styles.row,
                    idx > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: theme.border,
                    },
                    selected && { backgroundColor: `${theme.primary}10` },
                    pressed && styles.pressed,
                  ]}
                >
                  <View
                    style={[
                      styles.iconBadge,
                      { backgroundColor: `${acc.color || theme.primary}1C` },
                    ]}
                  >
                    <Ionicons name={iconName} size={17} color={acc.color || theme.primary} />
                  </View>

                  <View style={styles.rowBody}>
                    <Text
                      style={[
                        styles.rowTitle,
                        { color: theme.text },
                        selected && styles.rowTitleSelected,
                      ]}
                      numberOfLines={1}
                    >
                      {acc.name}
                    </Text>
                    {subtitle ? (
                      <Text
                        style={[styles.rowSub, tabularNums, { color: theme.textMuted }]}
                        numberOfLines={1}
                      >
                        {subtitle}
                      </Text>
                    ) : null}
                  </View>

                  <View style={styles.rightCol}>
                    {liability ? (
                      <Text style={[styles.debtLabel, { color: theme.textMuted }]}>Deuda</Text>
                    ) : null}
                    <Text
                      style={[
                        styles.balance,
                        tabularNums,
                        {
                          color: liability
                            ? money.numeric > 0
                              ? theme.warning
                              : theme.textMuted
                            : theme.text,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {money.label}
                    </Text>
                  </View>

                  {selected ? (
                    <Ionicons
                      name="checkmark"
                      size={17}
                      color={theme.primary}
                      style={styles.checkIcon}
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    paddingBottom: 6,
  },
  empty: {
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 20,
  },
  sectionBlock: {
    marginTop: 14,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 6,
    paddingHorizontal: 4,
  },
  groupCard: {
    borderWidth: 1,
    borderRadius: 14,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  rowTitleSelected: {
    fontWeight: '700',
  },
  rowSub: {
    fontSize: 12,
    marginTop: 2,
  },
  rightCol: {
    alignItems: 'flex-end',
  },
  debtLabel: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  balance: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  checkIcon: {
    marginLeft: 2,
  },
  pressed: {
    opacity: 0.72,
  },
});
