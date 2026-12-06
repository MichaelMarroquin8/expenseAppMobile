import { Ionicons } from '@expo/vector-icons';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ConfirmModal, PremiumCard, Screen } from '../../components/ui';
import { CardStatementCard } from '../../components/CardStatementCard';
import { InstallmentsSection } from '../../components/InstallmentsSection';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import { formatMoney, formatShortDate } from '../../core/utils/format';
import { cardAvailable, cardDebt, cardMovements, firstLiquidAccountId, linkedAccount } from '../../domain/cardLedger';
import { useFinanceStore } from '../../store/useFinanceStore';
import { QuickAddTransactionModal } from '../transactions/QuickAddTransactionModal';

type DetailRoute = RouteProp<{ CardDetail: { cardId: string } }, 'CardDetail'>;
type Nav = NativeStackNavigationProp<{
  CardDetail: { cardId: string };
  CardForm: { cardId?: string; accountId?: string };
  TransactionDetail: { transactionId: string };
}>;

export function CardDetailScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<Nav>();
  const route = useRoute<DetailRoute>();
  const currency = useFinanceStore((state) => state.settings.currency);
  const cards = useFinanceStore((state) => state.cards);
  const accounts = useFinanceStore((state) => state.accounts);
  const transactions = useFinanceStore((state) => state.transactions);
  const deleteCard = useFinanceStore((state) => state.deleteCard);
  const deleteAccount = useFinanceStore((state) => state.deleteAccount);
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState<number | undefined>(undefined);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const card = cards.find((item) => item.id === route.params.cardId);
  if (!card) {
    return (
      <Screen>
        <View style={styles.missing}>
          <Text style={{ color: theme.text }}>No encontramos esta tarjeta.</Text>
        </View>
      </Screen>
    );
  }

  const account = linkedAccount(card, accounts);
  const debt = cardDebt(card, accounts);
  const available = cardAvailable(card, accounts);
  const movements = cardMovements(card, transactions);
  const payFromId = firstLiquidAccountId(accounts, card.accountId);
  const canPay = card.cardType === 'credit' && !!card.accountId && !!payFromId;
  const accent = card.color || theme.primary;
  const usedPct =
    card.cardType === 'credit' && card.limit && card.limit > 0
      ? Math.min(100, Math.max(0, (debt / card.limit) * 100))
      : null;

  return (
    <Screen>
      <ScrollView contentContainerStyle={[styles.container, { paddingBottom: Math.max(insets.bottom + 36, 48) }]}>
        <PremiumCard>
          <View style={styles.heroHeader}>
            <View style={[styles.iconBadge, { backgroundColor: `${accent}1E` }]}>
              <Ionicons
                name={card.cardType === 'credit' ? 'card-outline' : 'wallet-outline'}
                size={20}
                color={accent}
              />
            </View>
            <View style={styles.heroInfo}>
              <Text style={[styles.heroTitle, { color: theme.text }]} numberOfLines={1}>
                {card.alias}
              </Text>
              <Text style={[styles.heroSub, tabularNums, { color: theme.textMuted }]}>
                {card.cardType === 'credit' ? 'Crédito' : 'Débito'} · {card.bank} · •••• {card.last4}
              </Text>
            </View>
            <Pressable
              onPress={() => navigation.navigate('CardForm', { cardId: card.id })}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Editar tarjeta"
              style={({ pressed }) => [
                styles.iconAction,
                { borderColor: theme.border, backgroundColor: theme.surface },
                pressed && { opacity: 0.7 },
              ]}
            >
              <Ionicons name="pencil-outline" size={16} color={theme.text} />
            </Pressable>
          </View>

          {card.cardType === 'credit' ? (
            <>
              <View style={styles.figures}>
                <View style={styles.figure}>
                  <Text style={[styles.figureLabel, { color: theme.textMuted }]}>Deuda</Text>
                  <Text
                    style={[
                      styles.figureValue,
                      tabularNums,
                      { color: debt > 0 ? theme.warning : theme.text },
                    ]}
                  >
                    {formatMoney(debt, currency)}
                  </Text>
                </View>
                <View style={styles.figure}>
                  <Text style={[styles.figureLabel, { color: theme.textMuted }]}>Disponible</Text>
                  <Text
                    style={[
                      styles.figureValue,
                      tabularNums,
                      { color: available != null && available < 0 ? theme.danger : theme.text },
                    ]}
                  >
                    {available != null ? formatMoney(available, currency) : '—'}
                  </Text>
                </View>
                <View style={styles.figure}>
                  <Text style={[styles.figureLabel, { color: theme.textMuted }]}>Cupo</Text>
                  <Text style={[styles.figureValue, tabularNums, { color: theme.textMuted }]}>
                    {card.limit != null ? formatMoney(card.limit, currency) : 'Sin cupo'}
                  </Text>
                </View>
              </View>
              {usedPct !== null ? (
                <View style={[styles.usageTrack, { backgroundColor: theme.surface }]}>
                  <View
                    style={[
                      styles.usageFill,
                      {
                        width: `${Math.max(usedPct > 0 ? 3 : 0, usedPct)}%`,
                        backgroundColor: usedPct >= 85 ? theme.danger : usedPct >= 60 ? theme.warning : theme.text,
                      },
                    ]}
                  />
                </View>
              ) : null}
            </>
          ) : (
            <Text style={[styles.debitNote, { color: theme.textMuted }]}>
              Cada compra sale de {account?.name ?? 'la cuenta ligada'} el mismo día. Esta tarjeta no acumula deuda.
            </Text>
          )}

          {card.cardType === 'credit' && (card.dueDay || card.statementDay) ? (
            <View style={[styles.reminder, { borderColor: theme.border, backgroundColor: theme.surface }]}>
              <Ionicons name="calendar-outline" size={15} color={theme.textMuted} />
              <Text style={[styles.reminderText, { color: theme.textMuted }]}>
                {card.statementDay ? `Corte día ${card.statementDay}` : ''}
                {card.statementDay && card.dueDay ? ' · ' : ''}
                {card.dueDay ? `Pago día ${card.dueDay}` : ''}
                {debt > 0 ? '. El pago sale de tu banco y reduce esta deuda.' : ''}
              </Text>
            </View>
          ) : null}

          {canPay ? (
            <Pressable
              style={({ pressed }) => [
                styles.payButton,
                { backgroundColor: theme.text },
                pressed && { opacity: 0.85 },
              ]}
              onPress={() => {
                setPayAmount(debt);
                setPayOpen(true);
              }}
            >
              <Text style={[styles.payButtonText, { color: theme.background }]}>Registrar pago</Text>
            </Pressable>
          ) : null}
        </PremiumCard>

        {card.cardType === 'credit' ? (
          <CardStatementCard
            card={card}
            accounts={accounts}
            transactions={transactions}
            currency={currency}
            onConfigureDates={() => navigation.navigate('CardForm', { cardId: card.id })}
            onPayStatement={
              canPay
                ? (suggestedAmount) => {
                    setPayAmount(suggestedAmount);
                    setPayOpen(true);
                  }
                : undefined
            }
          />
        ) : null}

        {card.cardType === 'credit' ? (
          <InstallmentsSection
            transactions={transactions}
            currency={currency}
            accountId={card.accountId}
            cardId={card.id}
            onSelectTransaction={(tx) =>
              navigation.navigate('TransactionDetail', { transactionId: tx.id })
            }
          />
        ) : null}

        <Text style={[styles.section, { color: theme.textMuted }]}>MOVIMIENTOS</Text>
        {movements.length === 0 ? (
          <PremiumCard>
            <Text style={[styles.empty, { color: theme.textMuted }]}>
              Todavía no hay compras ni pagos en esta tarjeta.
            </Text>
          </PremiumCard>
        ) : (
          <PremiumCard style={styles.listCard}>
            {movements.map((movement, index) => {
              const isPayment = movement.type === 'transfer' || movement.type === 'card_payment';
              return (
                <Pressable
                  key={movement.id}
                  onPress={() => navigation.navigate('TransactionDetail', { transactionId: movement.id })}
                  style={({ pressed }) => [
                    styles.row,
                    index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <View
                    style={[
                      styles.rowDot,
                      { backgroundColor: isPayment ? `${theme.success}1C` : `${theme.danger}1C` },
                    ]}
                  >
                    <Ionicons
                      name={isPayment ? 'arrow-down-outline' : 'arrow-up-outline'}
                      size={14}
                      color={isPayment ? theme.success : theme.danger}
                    />
                  </View>
                  <View style={styles.rowText}>
                    <Text style={[styles.merchant, { color: theme.text }]} numberOfLines={1}>
                      {isPayment ? 'Pago de tarjeta' : movement.merchant}
                    </Text>
                    <Text style={[styles.date, { color: theme.textMuted }]}>
                      {formatShortDate(movement.occurredAt)}
                      {movement.category && !isPayment ? ` · ${movement.category}` : ''}
                      {movement.installmentCount && movement.installmentCount >= 2
                        ? ` · ${movement.installmentCount} cuotas`
                        : ''}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.amount,
                      tabularNums,
                      { color: isPayment ? theme.success : theme.danger },
                    ]}
                  >
                    {isPayment ? '+' : '−'}
                    {formatMoney(movement.amount, currency)}
                  </Text>
                </Pressable>
              );
            })}
          </PremiumCard>
        )}

        <Pressable onPress={() => setDeleteOpen(true)} style={styles.deleteBtn}>
          <Text style={{ color: theme.danger, fontWeight: '700', fontSize: 14 }}>Eliminar tarjeta</Text>
        </Pressable>
      </ScrollView>

      {canPay ? (
        <QuickAddTransactionModal
          open={payOpen}
          onClose={() => setPayOpen(false)}
          initialType="card_payment"
          presetAccountId={payFromId}
          presetDestinationAccountId={card.accountId}
          presetAmount={payAmount ?? debt}
        />
      ) : null}

      <ConfirmModal
        open={deleteOpen}
        title="Eliminar tarjeta"
        message={
          card.cardType === 'credit'
            ? `¿Eliminar “${card.alias}”? Se eliminará la tarjeta y su cuenta de crédito en Cuentas. El historial de movimientos se conserva.`
            : `¿Eliminar “${card.alias}”? Tu cuenta bancaria y sus movimientos se conservan.`
        }
        confirmLabel="Eliminar"
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => {
          deleteCard(card.id);
          if (card.cardType === 'credit' && card.accountId) {
            deleteAccount(card.accountId);
          }
          setDeleteOpen(false);
          navigation.goBack();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16 },
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  heroHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 },
  iconBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroInfo: { flex: 1, minWidth: 0 },
  heroTitle: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  heroSub: { fontSize: 12, marginTop: 2 },
  iconAction: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  figures: { flexDirection: 'row', gap: 8 },
  figure: { flex: 1 },
  figureLabel: { fontSize: 11, fontWeight: '500', marginBottom: 3 },
  figureValue: { fontSize: 14, fontWeight: '700' },
  usageTrack: { height: 5, borderRadius: 999, overflow: 'hidden', marginTop: 12 },
  usageFill: { height: 5, borderRadius: 999 },
  debitNote: { fontSize: 13, lineHeight: 18 },
  reminder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    marginTop: 14,
  },
  reminderText: { flex: 1, fontSize: 12, lineHeight: 17 },
  payButton: { marginTop: 14, borderRadius: 12, alignItems: 'center', paddingVertical: 13 },
  payButtonText: { fontWeight: '700', fontSize: 14 },
  section: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 8,
    marginTop: 6,
    marginLeft: 2,
  },
  listCard: { paddingVertical: 4, paddingHorizontal: 14 },
  empty: { fontSize: 13, lineHeight: 19 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 12 },
  rowDot: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1, minWidth: 0 },
  merchant: { fontWeight: '600', fontSize: 14 },
  date: { marginTop: 2, fontSize: 12 },
  amount: { fontWeight: '700', fontSize: 14 },
  deleteBtn: { alignItems: 'center', paddingVertical: 16 },
});
