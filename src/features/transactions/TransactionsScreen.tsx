import { Ionicons } from '@expo/vector-icons';
import React, { memo, useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  SectionList,
  type SectionListRenderItemInfo,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '../../app/navigation/types';
import { AccountPickerList, resolveAccountDisplayLast4 } from '../../components/AccountPickerList';
import { ConfirmModal, Field, PremiumCard, Screen, SectionTitle, SheetHandle } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums, type Theme } from '../../core/theme/tokens';
import { formatMoney, formatShortDate, monthKey, monthKeyFromIso } from '../../core/utils/format';
import { isBalanceAdjustment } from '../../domain/accounts';
import type { Transaction } from '../../domain/models';
import { useFinanceStore } from '../../store/useFinanceStore';
import { QuickAddTransactionModal } from './QuickAddTransactionModal';
import { SwipeableRow } from './SwipeableRow';

type MovementFilter = 'all' | 'expense' | 'income' | 'transfer' | 'card_payment';

interface DaySection {
  dayKey: string;
  label: string;
  dayExpense: number;
  dayIncome: number;
  data: Transaction[];
}

const DAY_FORMATTER = new Intl.DateTimeFormat('es-CO', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const DAY_WITH_YEAR_FORMATTER = new Intl.DateTimeFormat('es-CO', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const MONTH_FORMATTER = new Intl.DateTimeFormat('es-CO', {
  month: 'long',
  year: 'numeric',
});
const SHORT_MONTH_FORMATTER = new Intl.DateTimeFormat('es-CO', {
  month: 'short',
  year: '2-digit',
});

const formatDayHeader = (isoDate: string) => {
  const date = new Date(isoDate);
  if (date.getFullYear() !== new Date().getFullYear()) {
    return DAY_WITH_YEAR_FORMATTER.format(date);
  }
  return DAY_FORMATTER.format(date);
};

const formatMonthLabel = (key: string) => {
  const [year, month] = key.split('-').map(Number);
  return MONTH_FORMATTER.format(new Date(year, month - 1, 1));
};

const shiftMonthKey = (key: string, delta: number) => {
  const [year, month] = key.split('-').map(Number);
  return monthKey(new Date(year, month - 1 + delta, 1));
};

const FILTER_OPTIONS: ReadonlyArray<{ id: MovementFilter; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'expense', label: 'Gastos' },
  { id: 'income', label: 'Ingresos' },
  { id: 'transfer', label: 'Movim.' },
  { id: 'card_payment', label: 'Pagos' },
];

interface TransactionRowProps {
  tx: Transaction;
  accountName: string | undefined;
  isShared: boolean;
  currency: string;
  theme: Theme;
  isFirst: boolean;
  isLast: boolean;
  onRowOpened: (close: () => void) => void;
  onPress: (tx: Transaction) => void;
  onEdit: (tx: Transaction) => void;
  onDelete: (tx: Transaction) => void;
}

const TransactionRow = memo(function TransactionRow({
  tx,
  accountName,
  isShared,
  currency,
  theme,
  isFirst,
  isLast,
  onRowOpened,
  onPress,
  onEdit,
  onDelete,
}: TransactionRowProps) {
  const amountColor =
    tx.type === 'income' ? theme.success : tx.type === 'expense' ? theme.danger : theme.primary;

  return (
    <View
      style={[
        styles.sectionRowWrap,
        { backgroundColor: theme.card, borderColor: theme.border },
        isFirst && styles.sectionRowFirst,
        isLast && styles.sectionRowLast,
      ]}
    >
      <SwipeableRow
        backgroundColor={theme.card}
        showDivider={!isLast}
        onOpened={onRowOpened}
        onPress={() => onPress(tx)}
        onEdit={() => onEdit(tx)}
        onDelete={() => onDelete(tx)}
      >
        <View style={styles.movementInfo}>
          <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
            {tx.merchant}
          </Text>
          <Text style={[styles.subtitle, { color: theme.textMuted }]} numberOfLines={1}>
            {tx.category} · {formatShortDate(tx.occurredAt)}
            {accountName ? ` · ${accountName}` : ''}
            {tx.installmentCount && tx.installmentCount >= 2 ? ` · ${tx.installmentCount} cuotas` : ''}
            {isShared ? ' · Compartido' : ''}
            {tx.originalCurrency && tx.originalAmount != null && tx.originalCurrency !== tx.currency
              ? ` · ${formatMoney(tx.originalAmount, tx.originalCurrency)}`
              : ''}
          </Text>
        </View>
        <Text style={[styles.value, tabularNums, { color: amountColor }]}>
          {tx.type === 'income' ? '+' : tx.type === 'expense' ? '-' : ''}
          {formatMoney(tx.amount, currency)}
        </Text>
      </SwipeableRow>
    </View>
  );
});

export function TransactionsScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const navigation = useAppNavigation();

  const { currency, transactions, accounts, cards, holdings, receivables, deleteTransaction } = useFinanceStore(
    useShallow((state) => ({
      currency: state.settings.currency,
      transactions: state.transactions,
      accounts: state.accounts,
      cards: state.cards,
      holdings: state.holdings,
      receivables: state.receivables,
      deleteTransaction: state.deleteTransaction,
    })),
  );
  const sharedTxIds = useMemo(() => {
    const ids = new Set<string>();
    for (const debt of receivables) {
      if (debt.sourceTransactionId) ids.add(debt.sourceTransactionId);
    }
    return ids;
  }, [receivables]);

  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [searchAllHistory, setSearchAllHistory] = useState(true);
  const [accountFilterId, setAccountFilterId] = useState<string | undefined>(undefined);
  const [accountFilterOpen, setAccountFilterOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [deletingTx, setDeletingTx] = useState<Transaction | null>(null);
  const closeOpenRow = useRef<(() => void) | null>(null);
  const [movementFilter, setMovementFilter] = useState<MovementFilter>('all');
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>(() => monthKey());

  const currentMonthKey = monthKey();
  const isAllHistoryMode =
    selectedMonthKey === 'ALL' || (deferredSearch.trim().length > 0 && searchAllHistory);

  const accountNamesById = useMemo(
    () => new Map(accounts.map((item) => [item.id, item.name])),
    [accounts],
  );
  const filteredAccount = useMemo(
    () => (accountFilterId ? accounts.find((acc) => acc.id === accountFilterId) : undefined),
    [accountFilterId, accounts],
  );
  const filteredAccountLabel = useMemo(() => {
    if (!filteredAccount) return 'Cuenta';
    const last4 = resolveAccountDisplayLast4(filteredAccount, cards);
    return last4 ? `${filteredAccount.name} · ••${last4}` : filteredAccount.name;
  }, [cards, filteredAccount]);

  const monthOptions = useMemo(() => {
    const now = new Date();
    const oldestKey = transactions.reduce((oldest, tx) => {
      const key = monthKeyFromIso(tx.occurredAt);
      return key < oldest ? key : oldest;
    }, currentMonthKey);

    const [oldestYear, oldestMonth] = oldestKey.split('-').map(Number);
    const oldestDate = new Date(oldestYear, oldestMonth - 1, 1);
    const months: Array<{ id: string; label: string }> = [{ id: 'ALL', label: 'Todo' }];
    let cursor = new Date(now.getFullYear(), now.getMonth(), 1);

    while (cursor >= oldestDate) {
      const id = monthKey(cursor);
      const offsetMonths =
        (now.getFullYear() - cursor.getFullYear()) * 12 + (now.getMonth() - cursor.getMonth());
      months.push({
        id,
        label:
          offsetMonths === 0
            ? 'Este mes'
            : offsetMonths === 1
              ? 'Mes pasado'
              : SHORT_MONTH_FORMATTER.format(cursor),
      });
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1);
    }

    return months;
  }, [transactions, currentMonthKey]);

  const oldestMonthKey = monthOptions[monthOptions.length - 1]?.id ?? currentMonthKey;
  const canGoNext = selectedMonthKey !== 'ALL' && selectedMonthKey < currentMonthKey;
  const canGoPrev = selectedMonthKey !== 'ALL' && selectedMonthKey > oldestMonthKey;

  const scopedTransactions = useMemo(
    () =>
      transactions.filter((tx) => {
        if (isBalanceAdjustment(tx)) return false;
        if (!isAllHistoryMode && monthKeyFromIso(tx.occurredAt) !== selectedMonthKey) return false;
        if (
          accountFilterId &&
          tx.accountId !== accountFilterId &&
          tx.destinationAccountId !== accountFilterId
        ) {
          return false;
        }
        return true;
      }),
    [accountFilterId, isAllHistoryMode, selectedMonthKey, transactions],
  );

  const filteredTransactions = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return scopedTransactions.filter((tx) => {
      if (movementFilter !== 'all' && tx.type !== movementFilter) return false;
      if (!q) return true;
      const accName = tx.accountId ? (accountNamesById.get(tx.accountId) ?? '').toLowerCase() : '';
      const destName = tx.destinationAccountId
        ? (accountNamesById.get(tx.destinationAccountId) ?? '').toLowerCase()
        : '';
      const note = (tx.note ?? '').toLowerCase();
      return (
        tx.merchant.toLowerCase().includes(q) ||
        tx.category.toLowerCase().includes(q) ||
        note.includes(q) ||
        accName.includes(q) ||
        destName.includes(q)
      );
    });
  }, [accountNamesById, deferredSearch, movementFilter, scopedTransactions]);

  const monthSummary = useMemo(() => {
    const hasActiveFilter =
      deferredSearch.trim().length > 0 || movementFilter !== 'all' || Boolean(accountFilterId);
    const source = hasActiveFilter ? filteredTransactions : scopedTransactions;
    let totalIncome = 0;
    let totalExpense = 0;
    for (const tx of source) {
      if (tx.type === 'income') totalIncome += tx.amount;
      else if (tx.type === 'expense') totalExpense += tx.amount;
    }
    const baseLabel = isAllHistoryMode ? 'Todo el historial' : formatMonthLabel(selectedMonthKey);
    return {
      totalIncome,
      totalExpense,
      net: totalIncome - totalExpense,
      count: source.length,
      monthLabel: hasActiveFilter ? `${baseLabel} · ${source.length}` : baseLabel,
    };
  }, [
    accountFilterId,
    deferredSearch,
    filteredTransactions,
    isAllHistoryMode,
    movementFilter,
    scopedTransactions,
    selectedMonthKey,
  ]);

  const sections = useMemo<DaySection[]>(() => {
    const groups = new Map<string, Transaction[]>();

    for (const tx of filteredTransactions) {
      const key = new Date(tx.occurredAt).toDateString();
      const bucket = groups.get(key);
      if (bucket) bucket.push(tx);
      else groups.set(key, [tx]);
    }

    return Array.from(groups.entries())
      .sort((a, b) => new Date(b[0]).getTime() - new Date(a[0]).getTime())
      .map(([dayKey, items]) => {
        let dayExpense = 0;
        let dayIncome = 0;
        for (const tx of items) {
          if (tx.type === 'expense') dayExpense += tx.amount;
          else if (tx.type === 'income') dayIncome += tx.amount;
        }
        items.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());
        return {
          dayKey,
          label: formatDayHeader(items[0].occurredAt),
          dayExpense,
          dayIncome,
          data: items,
        };
      });
  }, [filteredTransactions]);

  const handleRowOpened = useCallback((close: () => void) => {
    if (closeOpenRow.current && closeOpenRow.current !== close) {
      closeOpenRow.current();
    }
    closeOpenRow.current = close;
  }, []);

  const handleOpenDetail = useCallback(
    (tx: Transaction) => {
      navigation.navigate('TransactionDetail', { transactionId: tx.id });
    },
    [navigation],
  );

  const handleEdit = useCallback((tx: Transaction) => {
    setEditingTx(tx);
    setModalOpen(true);
  }, []);

  const handleDelete = useCallback((tx: Transaction) => {
    setDeletingTx(tx);
  }, []);

  const renderSectionHeader = useCallback(
    ({ section }: { section: DaySection }) => (
      <View style={styles.dayHeader}>
        <Text style={[styles.dayTitle, { color: theme.textMuted }]}>{section.label}</Text>
        <Text style={[styles.dayMeta, tabularNums, { color: theme.textMuted }]}>
          {section.dayExpense > 0 ? `-${formatMoney(section.dayExpense, currency)}` : ''}
          {section.dayExpense > 0 && section.dayIncome > 0 ? '  ·  ' : ''}
          {section.dayIncome > 0 ? `+${formatMoney(section.dayIncome, currency)}` : ''}
        </Text>
      </View>
    ),
    [currency, theme.textMuted],
  );

  const renderItem = useCallback(
    ({ item, index, section }: SectionListRenderItemInfo<Transaction, DaySection>) => (
      <TransactionRow
        tx={item}
        accountName={item.accountId ? accountNamesById.get(item.accountId) : undefined}
        isShared={sharedTxIds.has(item.id)}
        currency={currency}
        theme={theme}
        isFirst={index === 0}
        isLast={index === section.data.length - 1}
        onRowOpened={handleRowOpened}
        onPress={handleOpenDetail}
        onEdit={handleEdit}
        onDelete={handleDelete}
      />
    ),
    [accountNamesById, currency, handleDelete, handleEdit, handleOpenDetail, handleRowOpened, sharedTxIds, theme],
  );

  const listHeader = (
    <View>
      <SectionTitle title="Movimientos" />

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.periodRow}
      >
        {monthOptions.map((option) => {
          const active = option.id === selectedMonthKey;
          return (
            <Pressable
              key={option.id}
              onPress={() => setSelectedMonthKey(option.id)}
              style={styles.periodItem}
            >
              <Text
                style={[
                  styles.periodLabel,
                  { color: active ? theme.text : theme.textMuted },
                  active && styles.periodLabelActive,
                ]}
              >
                {option.label}
              </Text>
              {active ? (
                <View style={[styles.periodUnderline, { backgroundColor: theme.text }]} />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>

      <PremiumCard>
        <View style={styles.monthNav}>
          <Pressable
            onPress={() => canGoPrev && setSelectedMonthKey(shiftMonthKey(selectedMonthKey, -1))}
            disabled={!canGoPrev}
            hitSlop={10}
            style={[styles.monthNavButton, !canGoPrev && styles.monthNavDisabled]}
          >
            <Ionicons
              name="chevron-back"
              size={18}
              color={canGoPrev ? theme.text : theme.textMuted}
            />
          </Pressable>
          <Text style={[styles.monthLabel, { color: theme.text }]}>{monthSummary.monthLabel}</Text>
          <Pressable
            onPress={() => canGoNext && setSelectedMonthKey(shiftMonthKey(selectedMonthKey, 1))}
            disabled={!canGoNext}
            hitSlop={10}
            style={[styles.monthNavButton, !canGoNext && styles.monthNavDisabled]}
          >
            <Ionicons
              name="chevron-forward"
              size={18}
              color={canGoNext ? theme.text : theme.textMuted}
            />
          </Pressable>
        </View>

        <View style={[styles.summaryRow, { borderTopColor: theme.border }]}>
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryCaption, { color: theme.textMuted }]}>Gastos</Text>
            <Text style={[styles.summaryValue, tabularNums, { color: theme.danger }]} numberOfLines={1}>
              {formatMoney(monthSummary.totalExpense, currency)}
            </Text>
          </View>
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryCaption, { color: theme.textMuted }]}>Ingresos</Text>
            <Text style={[styles.summaryValue, tabularNums, { color: theme.success }]} numberOfLines={1}>
              {formatMoney(monthSummary.totalIncome, currency)}
            </Text>
          </View>
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryCaption, { color: theme.textMuted }]}>Balance</Text>
            <Text
              style={[
                styles.summaryValue,
                tabularNums,
                { color: monthSummary.net >= 0 ? theme.text : theme.danger },
              ]}
              numberOfLines={1}
            >
              {formatMoney(monthSummary.net, currency)}
            </Text>
          </View>
        </View>
      </PremiumCard>

      <View style={styles.searchWrap}>
        <Ionicons name="search-outline" size={16} color={theme.textMuted} style={styles.searchIcon} />
        <Field
          placeholder="Buscar comercio, categoría, cuenta o nota…"
          value={search}
          onChangeText={setSearch}
          style={[
            styles.searchInput,
            { color: theme.text, backgroundColor: theme.card, borderColor: theme.border },
          ]}
        />
        {search.length > 0 ? (
          <Pressable hitSlop={8} onPress={() => setSearch('')} style={styles.clearBtn}>
            <Ionicons name="close-circle" size={16} color={theme.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {search.trim().length > 0 && selectedMonthKey !== 'ALL' ? (
        <View style={styles.searchScopeRow}>
          <Text style={[styles.searchScopeHint, { color: theme.textMuted }]}>
            {searchAllHistory
              ? 'Buscando en todo el historial'
              : `Buscando solo en ${formatMonthLabel(selectedMonthKey)}`}
          </Text>
          <Pressable hitSlop={8} onPress={() => setSearchAllHistory((prev) => !prev)}>
            <Text style={[styles.searchScopeToggle, { color: theme.primary }]}>
              {searchAllHistory ? 'Solo este mes' : 'Buscar en todo'}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterRow}
      >
        <Pressable
          onPress={() => {
            if (accountFilterId) setAccountFilterId(undefined);
            else setAccountFilterOpen(true);
          }}
          style={[
            styles.filterPill,
            styles.accountFilterPill,
            { borderColor: accountFilterId ? theme.text : theme.border },
            accountFilterId ? { backgroundColor: theme.text } : null,
          ]}
        >
          <Ionicons
            name="wallet-outline"
            size={13}
            color={accountFilterId ? theme.background : theme.textMuted}
          />
          <Text
            style={[
              styles.filterText,
              { color: accountFilterId ? theme.background : theme.textMuted },
            ]}
            numberOfLines={1}
          >
            {filteredAccountLabel}
          </Text>
          <Ionicons
            name={accountFilterId ? 'close' : 'chevron-down'}
            size={12}
            color={accountFilterId ? theme.background : theme.textMuted}
          />
        </Pressable>

        {FILTER_OPTIONS.map((item) => {
          const active = movementFilter === item.id;
          return (
            <Pressable
              key={item.id}
              onPress={() => setMovementFilter(item.id)}
              style={[
                styles.filterPill,
                { borderColor: active ? theme.text : theme.border },
                active && { backgroundColor: theme.text },
              ]}
            >
              <Text
                style={[
                  styles.filterText,
                  { color: active ? theme.background : theme.textMuted },
                ]}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <Screen>
      <SectionList<Transaction, DaySection>
        sections={sections}
        keyExtractor={(item) => item.id}
        renderSectionHeader={renderSectionHeader}
        renderItem={renderItem}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={
          <View style={[styles.emptyBlock, { borderColor: theme.border }]}>
            <Text style={[styles.emptyText, { color: theme.textMuted }]}>
              No hay movimientos en {monthSummary.monthLabel}
              {deferredSearch.trim() || movementFilter !== 'all' ? ' con esos filtros' : ''}.
            </Text>
          </View>
        }
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={16}
        maxToRenderPerBatch={12}
        windowSize={7}
        removeClippedSubviews={false}
        contentContainerStyle={[
          styles.container,
          { paddingBottom: Math.max(insets.bottom + 88, 100) },
        ]}
      />

      <QuickAddTransactionModal
        open={modalOpen}
        editingTransaction={editingTx}
        onClose={() => {
          setModalOpen(false);
          setEditingTx(null);
        }}
      />

      <ConfirmModal
        open={Boolean(deletingTx)}
        title="Eliminar movimiento"
        message={
          deletingTx
            ? `¿Eliminar “${deletingTx.merchant}”? Esta acción no se puede deshacer.`
            : ''
        }
        confirmLabel="Eliminar"
        onCancel={() => setDeletingTx(null)}
        onConfirm={() => {
          if (!deletingTx) return;
          deleteTransaction(deletingTx.id);
          setDeletingTx(null);
        }}
      />

      <Modal
        visible={accountFilterOpen}
        transparent
        statusBarTranslucent
        animationType="slide"
        onRequestClose={() => setAccountFilterOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable style={styles.sheetDismiss} onPress={() => setAccountFilterOpen(false)} />
          <View
            style={[
              styles.sheetCard,
              {
                backgroundColor: theme.card,
                borderColor: theme.border,
                paddingBottom: Math.max(insets.bottom + 14, 20),
              },
            ]}
          >
            <SheetHandle />
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: theme.text }]}>Filtrar por cuenta</Text>
              <Pressable hitSlop={10} onPress={() => setAccountFilterOpen(false)}>
                <Ionicons name="close" size={20} color={theme.textMuted} />
              </Pressable>
            </View>
            <AccountPickerList
              accounts={accounts}
              cards={cards}
              holdings={holdings}
              selectedId={accountFilterId}
              allowNone
              noneLabel="Todas las cuentas"
              noneSubtitle="Mostrar movimientos de todas las cuentas"
              onSelect={(selectedId) => {
                setAccountFilterId(selectedId);
                setAccountFilterOpen(false);
              }}
            />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 18,
    paddingTop: 12,
  },
  periodRow: {
    gap: 20,
    paddingBottom: 14,
  },
  periodItem: {
    alignItems: 'center',
    paddingBottom: 4,
  },
  periodLabel: {
    fontSize: 14,
    fontWeight: '500',
    textTransform: 'capitalize',
  },
  periodLabelActive: {
    fontWeight: '700',
  },
  periodUnderline: {
    marginTop: 6,
    height: 2,
    width: '100%',
    borderRadius: 2,
  },
  monthNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  monthNavButton: {
    padding: 4,
  },
  monthNavDisabled: {
    opacity: 0.3,
  },
  monthLabel: {
    textTransform: 'capitalize',
    fontWeight: '700',
    fontSize: 15,
    letterSpacing: -0.2,
  },
  summaryRow: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  summaryItem: {
    flex: 1,
  },
  summaryCaption: {
    fontSize: 11,
    fontWeight: '500',
  },
  summaryValue: {
    fontSize: 15,
    fontWeight: '700',
    marginTop: 3,
    letterSpacing: -0.3,
  },
  searchWrap: {
    position: 'relative',
    justifyContent: 'center',
    marginBottom: 10,
  },
  searchIcon: {
    position: 'absolute',
    left: 13,
    zIndex: 1,
  },
  searchInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingLeft: 36,
    paddingRight: 34,
    paddingVertical: 10,
    fontSize: 14,
  },
  clearBtn: {
    position: 'absolute',
    right: 12,
  },
  filterRow: {
    gap: 8,
    paddingBottom: 16,
  },
  filterPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  filterText: {
    fontWeight: '600',
    fontSize: 12,
  },
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingTop: 6,
    paddingBottom: 8,
  },
  dayTitle: {
    fontWeight: '600',
    fontSize: 12,
    textTransform: 'capitalize',
    letterSpacing: 0.2,
  },
  dayMeta: {
    fontSize: 12,
    fontWeight: '600',
  },
  sectionRowWrap: {
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
  sectionRowFirst: {
    borderTopWidth: 1,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  sectionRowLast: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
    marginBottom: 14,
  },
  title: {
    fontWeight: '600',
    fontSize: 15,
  },
  movementInfo: {
    flex: 1,
    paddingRight: 10,
  },
  subtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  value: {
    fontWeight: '700',
    fontSize: 14,
  },
  emptyBlock: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 16,
    paddingVertical: 28,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 13,
    textAlign: 'center',
  },
  searchScopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    marginBottom: 10,
  },
  searchScopeHint: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  searchScopeToggle: {
    fontSize: 12,
    fontWeight: '700',
  },
  accountFilterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    maxWidth: 180,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(9, 9, 11, 0.65)',
    justifyContent: 'flex-end',
  },
  sheetDismiss: {
    flex: 1,
  },
  sheetCard: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 16,
    maxHeight: '72%',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
});
