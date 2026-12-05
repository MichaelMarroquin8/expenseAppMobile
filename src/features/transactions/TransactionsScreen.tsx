import { Ionicons } from '@expo/vector-icons';
import React, { memo, useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import {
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
import { ConfirmModal, Field, PremiumCard, Screen } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import type { Theme } from '../../core/theme/tokens';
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
  weekday: 'long',
  day: 'numeric',
  month: 'short',
});
const MONTH_FORMATTER = new Intl.DateTimeFormat('es-CO', {
  month: 'long',
  year: 'numeric',
});
const SHORT_MONTH_FORMATTER = new Intl.DateTimeFormat('es-CO', {
  month: 'short',
  year: '2-digit',
});

const formatDayHeader = (isoDate: string) => DAY_FORMATTER.format(new Date(isoDate));

const formatMonthLabel = (key: string) => {
  const [year, month] = key.split('-').map(Number);
  return MONTH_FORMATTER.format(new Date(year, month - 1, 1));
};

const shiftMonthKey = (key: string, delta: number) => {
  const [year, month] = key.split('-').map(Number);
  return monthKey(new Date(year, month - 1 + delta, 1));
};

const FILTER_OPTIONS = [
  { id: 'expense', label: 'Gastos' },
  { id: 'income', label: 'Ingresos' },
  { id: 'transfer', label: 'Movim.' },
  { id: 'card_payment', label: 'Pagos' },
] as const;

interface TransactionRowProps {
  tx: Transaction;
  accountName: string | undefined;
  currency: string;
  theme: Theme;
  isLast: boolean;
  onRowOpened: (close: () => void) => void;
  onPress: (tx: Transaction) => void;
  onEdit: (tx: Transaction) => void;
  onDelete: (tx: Transaction) => void;
}

const TransactionRow = memo(function TransactionRow({
  tx,
  accountName,
  currency,
  theme,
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
        isLast && styles.sectionRowLast,
      ]}
    >
      <SwipeableRow
        backgroundColor={theme.card}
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
            {tx.category} • {formatShortDate(tx.occurredAt)} • {accountName ?? tx.source}
            {tx.originalCurrency && tx.originalAmount != null && tx.originalCurrency !== tx.currency
              ? ` • ${formatMoney(tx.originalAmount, tx.originalCurrency)}`
              : ''}
          </Text>
        </View>
        <Text style={[styles.value, { color: amountColor }]}>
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

  const { currency, transactions, accounts, deleteTransaction } = useFinanceStore(
    useShallow((state) => ({
      currency: state.settings.currency,
      transactions: state.transactions,
      accounts: state.accounts,
      deleteTransaction: state.deleteTransaction,
    })),
  );

  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [deletingTx, setDeletingTx] = useState<Transaction | null>(null);
  const closeOpenRow = useRef<(() => void) | null>(null);
  const [movementFilter, setMovementFilter] = useState<MovementFilter>('all');
  const [selectedMonthKey, setSelectedMonthKey] = useState(() => monthKey());

  const currentMonthKey = monthKey();

  const accountNamesById = useMemo(
    () => new Map(accounts.map((item) => [item.id, item.name])),
    [accounts],
  );

  const monthOptions = useMemo(() => {
    const now = new Date();
    const oldestKey = transactions.reduce((oldest, tx) => {
      const key = monthKeyFromIso(tx.occurredAt);
      return key < oldest ? key : oldest;
    }, currentMonthKey);

    const [oldestYear, oldestMonth] = oldestKey.split('-').map(Number);
    const oldestDate = new Date(oldestYear, oldestMonth - 1, 1);
    const months: Array<{ id: string; label: string }> = [];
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
  const canGoNext = selectedMonthKey < currentMonthKey;
  const canGoPrev = selectedMonthKey > oldestMonthKey;

  const monthlyTransactions = useMemo(
    () =>
      transactions.filter(
        (tx) => !isBalanceAdjustment(tx) && monthKeyFromIso(tx.occurredAt) === selectedMonthKey,
      ),
    [transactions, selectedMonthKey],
  );

  const monthSummary = useMemo(() => {
    let totalIncome = 0;
    let totalExpense = 0;
    for (const tx of monthlyTransactions) {
      if (tx.type === 'income') totalIncome += tx.amount;
      else if (tx.type === 'expense') totalExpense += tx.amount;
    }
    return {
      totalIncome,
      totalExpense,
      net: totalIncome - totalExpense,
      monthLabel: formatMonthLabel(selectedMonthKey),
    };
  }, [monthlyTransactions, selectedMonthKey]);

  const sections = useMemo<DaySection[]>(() => {
    const q = deferredSearch.trim().toLowerCase();
    const groups = new Map<string, Transaction[]>();

    for (const tx of monthlyTransactions) {
      if (movementFilter !== 'all' && tx.type !== movementFilter) continue;
      if (q && !tx.merchant.toLowerCase().includes(q) && !tx.category.toLowerCase().includes(q)) {
        continue;
      }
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
  }, [deferredSearch, monthlyTransactions, movementFilter]);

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
      <View
        style={[
          styles.sectionHeaderWrap,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}
      >
        <View style={styles.dayHeader}>
          <Text style={[styles.dayTitle, { color: theme.text }]}>{section.label}</Text>
          <Text style={[styles.dayMeta, { color: theme.textMuted }]}>
            Gastos: {formatMoney(section.dayExpense, currency)} • Ingresos:{' '}
            {formatMoney(section.dayIncome, currency)}
          </Text>
        </View>
      </View>
    ),
    [currency, theme.border, theme.card, theme.text, theme.textMuted],
  );

  const renderItem = useCallback(
    ({ item, index, section }: SectionListRenderItemInfo<Transaction, DaySection>) => (
      <TransactionRow
        tx={item}
        accountName={item.accountId ? accountNamesById.get(item.accountId) : undefined}
        currency={currency}
        theme={theme}
        isLast={index === section.data.length - 1}
        onRowOpened={handleRowOpened}
        onPress={handleOpenDetail}
        onEdit={handleEdit}
        onDelete={handleDelete}
      />
    ),
    [accountNamesById, currency, handleDelete, handleEdit, handleOpenDetail, handleRowOpened, theme],
  );

  const listHeader = (
    <View>
      <View style={styles.headerCopy}>
        <Text style={[styles.headerTitle, { color: theme.text }]}>Movimientos</Text>
        <Text style={[styles.headerSubtitle, { color: theme.textMuted }]}>
          El libro del mes que elijas
        </Text>
      </View>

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
                  { color: active ? theme.primary : theme.textMuted },
                  active && styles.periodLabelActive,
                ]}
              >
                {option.label}
              </Text>
              {active ? (
                <View style={[styles.periodUnderline, { backgroundColor: theme.primary }]} />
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
              size={20}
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
              size={20}
              color={canGoNext ? theme.text : theme.textMuted}
            />
          </Pressable>
        </View>

        <View style={styles.summaryRow}>
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryCaption, { color: theme.textMuted }]}>Gastos</Text>
            <Text style={[styles.summaryValue, { color: theme.danger }]}>
              {formatMoney(monthSummary.totalExpense, currency)}
            </Text>
          </View>
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryCaption, { color: theme.textMuted }]}>Ingresos</Text>
            <Text style={[styles.summaryValue, { color: theme.success }]}>
              {formatMoney(monthSummary.totalIncome, currency)}
            </Text>
          </View>
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryCaption, { color: theme.textMuted }]}>Saldo</Text>
            <Text style={[styles.summaryValue, { color: theme.text }]}>
              {formatMoney(monthSummary.net, currency)}
            </Text>
          </View>
        </View>

        <View style={styles.segmentGroup}>
          <Pressable
            onPress={() => setMovementFilter('all')}
            style={[
              styles.segmentChipFull,
              { borderColor: theme.border },
              movementFilter === 'all' && {
                backgroundColor: theme.primary,
                borderColor: theme.primary,
              },
            ]}
          >
            <Text
              style={[
                styles.segmentText,
                { color: movementFilter === 'all' ? '#fff' : theme.text },
              ]}
            >
              Todos
            </Text>
          </Pressable>
          <View style={styles.segmentRow}>
            {FILTER_OPTIONS.map((item) => (
              <Pressable
                key={item.id}
                onPress={() => setMovementFilter(item.id)}
                style={[
                  styles.segmentChip,
                  { borderColor: theme.border },
                  movementFilter === item.id && {
                    backgroundColor: theme.primary,
                    borderColor: theme.primary,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: movementFilter === item.id ? '#fff' : theme.text },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <Field
          placeholder="Buscar por comercio o categoría"
          placeholderTextColor={theme.textMuted}
          value={search}
          onChangeText={setSearch}
          style={[styles.input, styles.inputLast, { color: theme.text, borderColor: theme.border }]}
        />
      </PremiumCard>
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
          <PremiumCard>
            <Text style={[styles.emptyText, { color: theme.textMuted }]}>
              No hay movimientos en {monthSummary.monthLabel}
              {deferredSearch.trim() || movementFilter !== 'all' ? ' con los filtros actuales' : ''}.
            </Text>
          </PremiumCard>
        }
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={16}
        maxToRenderPerBatch={12}
        windowSize={7}
        removeClippedSubviews
        contentContainerStyle={[
          styles.container,
          { paddingBottom: Math.max(insets.bottom + 170, 190) },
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
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 40 },
  headerCopy: { marginBottom: 12 },
  headerTitle: { fontSize: 18, fontWeight: '700' },
  headerSubtitle: { fontSize: 13, marginTop: 2 },
  periodRow: {
    gap: 18,
    paddingHorizontal: 4,
    paddingBottom: 12,
  },
  periodItem: {
    alignItems: 'center',
    paddingBottom: 6,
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
    marginBottom: 10,
  },
  monthNavButton: {
    padding: 4,
  },
  monthNavDisabled: {
    opacity: 0.35,
  },
  monthLabel: {
    textTransform: 'capitalize',
    fontWeight: '700',
    fontSize: 16,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  summaryItem: { flex: 1 },
  summaryCaption: { fontSize: 12 },
  summaryValue: { fontSize: 16, fontWeight: '700', marginTop: 2 },
  segmentGroup: { gap: 8, marginBottom: 10 },
  segmentRow: { flexDirection: 'row', gap: 8 },
  segmentChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 9,
    alignItems: 'center',
  },
  segmentChipFull: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 9,
    alignItems: 'center',
  },
  segmentText: { fontWeight: '600', fontSize: 12 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  inputLast: {
    marginBottom: 0,
  },
  sectionHeaderWrap: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 4,
  },
  sectionRowWrap: {
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  sectionRowLast: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 18,
    paddingBottom: 6,
    marginBottom: 14,
  },
  dayHeader: {
    marginBottom: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#94a3b822',
    paddingBottom: 8,
  },
  dayTitle: {
    fontWeight: '700',
    fontSize: 16,
    textTransform: 'capitalize',
  },
  dayMeta: {
    marginTop: 2,
    fontSize: 12,
  },
  title: { fontWeight: '700', fontSize: 16 },
  movementInfo: { flex: 1, paddingRight: 8 },
  subtitle: { fontSize: 12, marginTop: 3, maxWidth: 220 },
  value: { fontWeight: '700' },
  emptyText: { fontSize: 13 },
});
