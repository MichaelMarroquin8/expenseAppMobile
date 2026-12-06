import { Ionicons } from '@expo/vector-icons';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardSafeScroll } from '../../components/KeyboardSafeScroll';
import { ConfirmModal, Field, PremiumCard, Screen } from '../../components/ui';
import { inkSeries, tabularNums } from '../../core/theme/tokens';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { formatAmountInput, formatMoney, parseAmountInput } from '../../core/utils/format';
import { accountLast4, defaultIconForKind, isBankAccount, normalizeAccountKind } from '../../domain/accounts';
import { cardAvailable, cardDebt } from '../../domain/cardLedger';
import { FinanceAccount, PaymentCard } from '../../domain/models';
import { useFinanceStore } from '../../store/useFinanceStore';

type Nav = NativeStackNavigationProp<{
  Cards: undefined;
  CardDetail: { cardId: string };
  CardForm: { cardId?: string; accountId?: string };
}>;

type CardFormParams = {
  CardForm: { cardId?: string; accountId?: string };
};

type CardFieldErrors = {
  alias?: string;
  bank?: string;
  last4?: string;
  limit?: string;
  days?: string;
};

const palette: readonly string[] = inkSeries;

const parseDay = (raw: string): number | null => {
  if (!/^\d{1,2}$/.test(raw.trim())) return null;
  const day = Number(raw);
  if (day < 1 || day > 31) return null;
  return day;
};

const sameBank = (account: FinanceAccount, bank: string): boolean => {
  const key = bank.trim().toLowerCase();
  if (!key) return false;
  return account.provider.trim().toLowerCase() === key || account.name.trim().toLowerCase() === key;
};

type CardEditorProps = {
  cardId?: string;
  accountId?: string;
  afterSave: 'reset' | 'back';
  scrollRef?: React.RefObject<ScrollView | null>;
};

function CardEditor({ cardId, accountId, afterSave, scrollRef }: CardEditorProps) {
  const { theme } = useAppTheme();
  const navigation = useNavigation<Nav>();
  const currency = useFinanceStore((state) => state.settings.currency);
  const cards = useFinanceStore((state) => state.cards);
  const accounts = useFinanceStore((state) => state.accounts);
  const upsertCard = useFinanceStore((state) => state.upsertCard);
  const upsertAccount = useFinanceStore((state) => state.upsertAccount);
  const deleteCard = useFinanceStore((state) => state.deleteCard);
  const deleteAccount = useFinanceStore((state) => state.deleteAccount);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const editingCard = cardId ? cards.find((card) => card.id === cardId) : undefined;
  const linkedDebtAccount = useMemo(() => {
    const debtId = editingCard?.cardType === 'credit' ? editingCard.accountId : accountId;
    const account = debtId ? accounts.find((item) => item.id === debtId) : undefined;
    return account && normalizeAccountKind(account.kind) === 'credit_card' ? account : undefined;
  }, [accountId, accounts, editingCard]);

  const bankAccounts = useMemo(
    () => accounts.filter((account) => isBankAccount(account.kind) && Boolean(accountLast4(account))),
    [accounts],
  );

  const [alias, setAlias] = useState(editingCard?.alias ?? linkedDebtAccount?.name ?? '');
  const [cardType, setCardType] = useState<'credit' | 'debit'>(
    editingCard?.cardType ?? (linkedDebtAccount ? 'credit' : 'credit'),
  );
  const [last4, setLast4] = useState(editingCard?.last4 ?? '');
  const [limitRaw, setLimitRaw] = useState(
    editingCard?.limit != null ? String(editingCard.limit) : '',
  );
  const [selectedBankId, setSelectedBankId] = useState<string | undefined>(() => {
    if (!editingCard) return undefined;
    return bankAccounts.find((account) => sameBank(account, editingCard.bank))?.id;
  });
  const [statementRaw, setStatementRaw] = useState(
    editingCard?.statementDay != null ? String(editingCard.statementDay) : '',
  );
  const [dueRaw, setDueRaw] = useState(editingCard?.dueDay != null ? String(editingCard.dueDay) : '');
  const [errors, setErrors] = useState<CardFieldErrors>({});
  const last4Ref = useRef<TextInput>(null);
  const limitRef = useRef<TextInput>(null);
  const dueRef = useRef<TextInput>(null);

  const selectedBank = bankAccounts.find((account) => account.id === selectedBankId);
  const editing = Boolean(editingCard || linkedDebtAccount);
  const typeLocked = editing;

  const clearError = (field: keyof CardFieldErrors) => {
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  };

  const selectType = (next: 'credit' | 'debit') => {
    if (typeLocked) return;
    setCardType(next);
    setSelectedBankId(undefined);
    setErrors({});
  };

  const resetForm = () => {
    setAlias('');
    setLast4('');
    setLimitRaw('');
    setSelectedBankId(undefined);
    setStatementRaw('');
    setDueRaw('');
    setErrors({});
  };

  const saveCard = () => {
    const normalizedAlias = alias.trim();
    const normalizedBank = (selectedBank?.provider.trim() || selectedBank?.name.trim() || '').trim();
    const normalizedLast4 = last4.replace(/\D/g, '').slice(-4);
    const limit = Number(limitRaw || 0);
    const statement = parseDay(statementRaw);
    const due = parseDay(dueRaw);
    const nextErrors: CardFieldErrors = {};
    if (!normalizedAlias) nextErrors.alias = 'Escribe un nombre para la tarjeta.';
    if (!selectedBank || !normalizedBank) {
      nextErrors.bank =
        bankAccounts.length === 0
          ? 'En Cuentas, abre el banco y anota sus últimos 4 dígitos.'
          : 'Elige la cuenta de banco de esta tarjeta.';
    }
    if (normalizedLast4.length !== 4) {
      nextErrors.last4 = 'Ingresa los últimos 4 dígitos.';
    } else if (
      normalizedBank &&
      cards.some(
        (card) =>
          card.id !== editingCard?.id &&
          card.last4 === normalizedLast4 &&
          card.bank.trim().toLowerCase() === normalizedBank.toLowerCase(),
      )
    ) {
      nextErrors.last4 = 'Ya guardaste una tarjeta de ese banco con esos 4 dígitos.';
    }
    if (cardType === 'credit') {
      if (!(limit > 0)) nextErrors.limit = 'Escribe el cupo de la tarjeta.';
      if (statement == null || due == null) nextErrors.days = 'El corte y el pago van del día 1 al 31.';
    }
    if (nextErrors.alias || nextErrors.bank || nextErrors.last4 || nextErrors.limit || nextErrors.days) {
      setErrors(nextErrors);
      scrollRef?.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    if (!selectedBank) return;

    const color = editingCard?.color ?? linkedDebtAccount?.color ?? palette[Math.floor(Math.random() * palette.length)];
    let linkedAccountId = selectedBank.id;
    if (cardType === 'credit') {
      const debtAccount: FinanceAccount = linkedDebtAccount
        ? {
            ...linkedDebtAccount,
            name: normalizedAlias,
            provider: normalizedBank,
            currency: selectedBank.currency || linkedDebtAccount.currency || currency,
            icon: linkedDebtAccount.icon ?? defaultIconForKind('credit_card'),
          }
        : {
            id: `acc_${Date.now()}`,
            name: normalizedAlias,
            provider: normalizedBank,
            kind: 'credit_card',
            balance: 0,
            currency: selectedBank.currency || currency,
            color,
            icon: defaultIconForKind('credit_card'),
          };
      upsertAccount(debtAccount);
      linkedAccountId = debtAccount.id;
    }

    const nextCard: PaymentCard = {
      id: editingCard?.id ?? `card_${Date.now()}`,
      alias: normalizedAlias,
      bank: normalizedBank,
      cardType,
      last4: normalizedLast4,
      color,
      icon: cardType === 'credit' ? 'card-outline' : 'wallet-outline',
      accountId: linkedAccountId,
      limit: cardType === 'credit' && limit > 0 ? limit : undefined,
      statementDay: cardType === 'credit' ? statement ?? undefined : undefined,
      dueDay: cardType === 'credit' ? due ?? undefined : undefined,
    };
    setErrors({});
    upsertCard(nextCard);
    if (afterSave === 'back') {
      navigation.goBack();
      return;
    }
    resetForm();
  };

  return (
      <PremiumCard>
        <Text style={[styles.formTitle, { color: theme.text }]}>
          {editing ? 'Editar tarjeta' : 'Agregar tarjeta'}
        </Text>
        {errors.alias || errors.bank || errors.last4 || errors.limit || errors.days ? (
          <View
            accessibilityLiveRegion="polite"
            style={[styles.errorBanner, { backgroundColor: `${theme.danger}18`, borderColor: theme.danger }]}
          >
            <Ionicons name="alert-circle" size={18} color={theme.danger} />
            <Text style={[styles.errorText, { color: theme.danger }]}>
              Revisa los campos marcados para guardar la tarjeta.
            </Text>
          </View>
        ) : null}

        <View style={styles.segmentRow}>
          {(['credit', 'debit'] as const).map((item) => {
            const active = item === cardType;
            return (
              <Pressable
                key={item}
                onPress={() => selectType(item)}
                disabled={typeLocked}
                style={[
                  styles.segment,
                  {
                    borderColor: active ? theme.text : theme.border,
                    backgroundColor: active ? theme.text : 'transparent',
                  },
                  typeLocked && !active && { opacity: 0.4 },
                ]}
              >
                <Text style={[styles.segmentText, { color: active ? theme.background : theme.text }]}>
                  {item === 'credit' ? 'Crédito' : 'Débito'}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.inlineFields}>
          <Field
            value={alias}
            onChangeText={(value) => {
              setAlias(value);
              if (value.trim()) clearError('alias');
            }}
            onSubmitEditing={() => last4Ref.current?.focus()}
            returnKeyType="next"
            blurOnSubmit={false}
            autoCorrect={false}
            placeholder="Nombre"
            placeholderTextColor={theme.textMuted}
            style={[
              styles.input,
              styles.aliasInput,
              { color: theme.text, borderColor: errors.alias ? theme.danger : theme.border },
            ]}
          />
          <Field
            ref={last4Ref}
            value={last4}
            onChangeText={(value) => {
              const digits = value.replace(/\D/g, '').slice(0, 4);
              setLast4(digits);
              if (digits.length === 4) {
                clearError('last4');
                if (cardType === 'credit') limitRef.current?.focus();
              }
            }}
            placeholder="4 dígitos"
            placeholderTextColor={theme.textMuted}
            keyboardType="number-pad"
            maxLength={4}
            style={[
              styles.input,
              styles.last4Input,
              { color: theme.text, borderColor: errors.last4 ? theme.danger : theme.border },
            ]}
          />
        </View>
        {errors.alias ? <Text style={[styles.fieldError, { color: theme.danger }]}>{errors.alias}</Text> : null}
        {errors.last4 ? <Text style={[styles.fieldError, { color: theme.danger }]}>{errors.last4}</Text> : null}

        {cardType === 'credit' ? (
          <>
            <Text style={[styles.pickerTitle, { color: errors.limit || errors.days ? theme.danger : theme.text }]}>
              Cupo y días
            </Text>
            <View style={styles.inlineFields}>
              <Field
                ref={limitRef}
                value={formatAmountInput(limitRaw, currency)}
                onChangeText={(value) => {
                  setLimitRaw(parseAmountInput(value, currency));
                  if (Number(parseAmountInput(value, currency)) > 0) clearError('limit');
                }}
                placeholder={`Cupo ${currency}`}
                placeholderTextColor={theme.textMuted}
                keyboardType="decimal-pad"
                style={[
                  styles.input,
                  styles.limitInput,
                  { color: theme.text, borderColor: errors.limit ? theme.danger : theme.border },
                ]}
              />
              <Field
                value={statementRaw}
                onChangeText={(value) => {
                  const digits = value.replace(/\D/g, '').slice(0, 2);
                  setStatementRaw(digits);
                  clearError('days');
                  if (digits.length === 2) dueRef.current?.focus();
                }}
                placeholder="Corte"
                placeholderTextColor={theme.textMuted}
                keyboardType="number-pad"
                maxLength={2}
                style={[
                  styles.input,
                  styles.dayInput,
                  { color: theme.text, borderColor: errors.days ? theme.danger : theme.border },
                ]}
              />
              <Field
                ref={dueRef}
                value={dueRaw}
                onChangeText={(value) => {
                  setDueRaw(value.replace(/\D/g, '').slice(0, 2));
                  clearError('days');
                }}
                placeholder="Pago"
                placeholderTextColor={theme.textMuted}
                keyboardType="number-pad"
                maxLength={2}
                style={[
                  styles.input,
                  styles.dayInput,
                  { color: theme.text, borderColor: errors.days ? theme.danger : theme.border },
                ]}
              />
            </View>
            {errors.limit ? <Text style={[styles.fieldError, { color: theme.danger }]}>{errors.limit}</Text> : null}
            {errors.days ? <Text style={[styles.fieldError, { color: theme.danger }]}>{errors.days}</Text> : null}
          </>
        ) : null}

        <Text style={[styles.pickerTitle, { color: errors.bank ? theme.danger : theme.text }]}>
          Cuenta del banco
        </Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {bankAccounts.length === 0
            ? 'Solo aparecen las cuentas de banco que ya tienen los últimos 4 dígitos. Anótalos al editar la cuenta.'
            : cardType === 'credit'
              ? 'La deuda de la tarjeta se guarda en una cuenta de este banco y sigue visible en Cuentas.'
              : 'Las compras salen de esta cuenta el mismo día.'}
        </Text>
        {bankAccounts.length === 0 ? (
          <Text style={[styles.fieldError, { color: theme.textMuted, marginTop: 0 }]}>
            En Cuentas, abre el banco y anota sus últimos 4 dígitos.
          </Text>
        ) : (
          <ScrollView
            horizontal
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.dayRow}
          >
            {bankAccounts.map((account) => {
              const selected = account.id === selectedBankId;
              const digits = accountLast4(account);
              return (
                <Pressable
                  key={account.id}
                  onPress={() => {
                    setSelectedBankId(account.id);
                    clearError('bank');
                  }}
                  style={[
                    styles.dayChip,
                    {
                      borderColor: selected ? theme.text : errors.bank ? theme.danger : theme.border,
                      backgroundColor: selected ? theme.text : 'transparent',
                      paddingHorizontal: 12,
                    },
                  ]}
                >
                  <Text style={[styles.dayText, { color: selected ? theme.background : theme.text }]}>
                    {account.name}
                    {digits ? ` · ${digits}` : ''}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
        {errors.bank ? <Text style={[styles.fieldError, { color: theme.danger }]}>{errors.bank}</Text> : null}

        <Pressable style={[styles.saveButton, { backgroundColor: theme.text }]} onPress={saveCard}>
          <Text style={[styles.saveButtonText, { color: theme.background }]}>
            {editing ? 'Guardar cambios' : 'Guardar tarjeta'}
          </Text>
        </Pressable>

        {editing ? (
          <Pressable
            style={({ pressed }) => [styles.deleteButton, pressed && { opacity: 0.7 }]}
            onPress={() => setDeleteOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Eliminar tarjeta"
          >
            <Text style={[styles.deleteButtonText, { color: theme.danger }]}>Eliminar tarjeta</Text>
          </Pressable>
        ) : null}

        <ConfirmModal
          open={deleteOpen}
          title="Eliminar tarjeta"
          message={
            cardType === 'credit'
              ? `¿Eliminar “${editingCard?.alias ?? linkedDebtAccount?.name ?? 'esta tarjeta'}”? Se eliminará la tarjeta y su cuenta de crédito en Cuentas. El historial de movimientos se conserva.`
              : `¿Eliminar “${editingCard?.alias ?? 'esta tarjeta'}”? Tu cuenta bancaria y sus movimientos se conservan.`
          }
          confirmLabel="Eliminar"
          onCancel={() => setDeleteOpen(false)}
          onConfirm={() => {
            const removedAccountId = linkedDebtAccount?.id;
            if (editingCard) {
              deleteCard(editingCard.id);
            }
            if (removedAccountId) {
              deleteAccount(removedAccountId);
            }
            setDeleteOpen(false);
            const state = navigation.getState();
            const prevRoute = state ? state.routes[state.index - 1] : undefined;
            if (removedAccountId && (prevRoute?.name as string | undefined) === 'AccountDetail') {
              navigation.pop(2);
            } else {
              navigation.goBack();
            }
          }}
        />
      </PremiumCard>
  );
}

export function CardFormScreen() {
  const navigation = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  const route = useRoute<RouteProp<CardFormParams, 'CardForm'>>();
  const cards = useFinanceStore((state) => state.cards);
  const scrollRef = useRef<ScrollView>(null);
  const accountId = route.params?.accountId;
  const cardId =
    route.params?.cardId ?? (accountId ? cards.find((card) => card.accountId === accountId)?.id : undefined);

  useLayoutEffect(() => {
    navigation.setOptions({ title: cardId || accountId ? 'Editar tarjeta' : 'Agregar tarjeta' });
  }, [accountId, cardId, navigation]);

  return (
    <Screen>
      <KeyboardSafeScroll
        ref={scrollRef}
        style={styles.flex}
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.container, { paddingBottom: Math.max(insets.bottom + 24, 32) }]}
      >
        <CardEditor cardId={cardId} accountId={accountId} afterSave="back" scrollRef={scrollRef} />
      </KeyboardSafeScroll>
    </Screen>
  );
}

export function CardsScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<Nav>();
  const currency = useFinanceStore((state) => state.settings.currency);
  const cards = useFinanceStore((state) => state.cards);
  const accounts = useFinanceStore((state) => state.accounts);
  const scrollRef = useRef<ScrollView>(null);

  return (
    <Screen>
      <KeyboardSafeScroll
        ref={scrollRef}
        style={styles.flex}
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.container, { paddingBottom: Math.max(insets.bottom + 36, 48) }]}
      >
        <Text style={[styles.eyebrow, { color: theme.textMuted }]}>NUEVA TARJETA</Text>
        <CardEditor afterSave="reset" scrollRef={scrollRef} />

        {cards.length > 0 ? (
          <Text style={[styles.eyebrow, { color: theme.textMuted }]}>TUS TARJETAS</Text>
        ) : null}

        {cards.map((card) => {
          const debt = cardDebt(card, accounts);
          const available = cardAvailable(card, accounts);
          const accent = card.color || theme.primary;
          return (
            <Pressable
              key={card.id}
              onPress={() => navigation.navigate('CardDetail', { cardId: card.id })}
              style={({ pressed }) => [pressed && { opacity: 0.85 }]}
            >
              <PremiumCard>
                <View style={styles.cardTopRow}>
                  <View style={[styles.cardBadge, { backgroundColor: `${accent}1E` }]}>
                    <Ionicons
                      name={card.cardType === 'credit' ? 'card-outline' : 'wallet-outline'}
                      size={18}
                      color={accent}
                    />
                  </View>
                  <View style={styles.cardInfo}>
                    <View style={styles.header}>
                      <Text style={[styles.alias, { color: theme.text }]} numberOfLines={1}>
                        {card.alias}
                      </Text>
                      <View style={[styles.typeBadge, { backgroundColor: theme.surface }]}>
                        <Text style={[styles.type, { color: theme.textMuted }]}>
                          {card.cardType === 'credit' ? 'CRÉDITO' : 'DÉBITO'}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.bank, tabularNums, { color: theme.textMuted }]}>
                      {card.bank} · •••• {card.last4}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                </View>
                {card.cardType === 'credit' ? (
                  <View style={[styles.creditStrip, { borderTopColor: theme.border }]}>
                    <View>
                      <Text style={[styles.creditLabel, { color: theme.textMuted }]}>Deuda actual</Text>
                      <Text
                        style={[
                          styles.creditValue,
                          tabularNums,
                          { color: debt > 0 ? theme.warning : theme.text },
                        ]}
                      >
                        {formatMoney(debt, currency)}
                      </Text>
                    </View>
                    {available != null ? (
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={[styles.creditLabel, { color: theme.textMuted }]}>Cupo disponible</Text>
                        <Text
                          style={[
                            styles.creditValue,
                            tabularNums,
                            { color: available < 0 ? theme.danger : theme.text },
                          ]}
                        >
                          {formatMoney(available, currency)}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ) : (
                  <Text style={[styles.metaLine, { color: theme.textMuted }]}>Toca para ver movimientos</Text>
                )}
              </PremiumCard>
            </Pressable>
          );
        })}
      </KeyboardSafeScroll>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { padding: 16 },
  formTitle: { fontWeight: '700', fontSize: 16, marginBottom: 10 },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  errorText: { flex: 1, fontSize: 13, fontWeight: '600', lineHeight: 18 },
  fieldError: { fontSize: 12, fontWeight: '600', marginTop: -4, marginBottom: 10 },
  hint: { fontSize: 12, marginBottom: 8, lineHeight: 17 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  inlineFields: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  aliasInput: { flex: 1, marginBottom: 8 },
  last4Input: { width: 108, marginBottom: 8, textAlign: 'center' },
  limitInput: { flex: 1.4, marginBottom: 8 },
  segmentRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  segment: { flex: 1, borderWidth: 1, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  segmentText: { fontWeight: '600' },
  pickerTitle: { fontSize: 12, fontWeight: '700', marginBottom: 4, marginTop: 4 },
  dayRow: { gap: 8, marginBottom: 8 },
  dayChip: {
    borderWidth: 1,
    borderRadius: 999,
    minWidth: 34,
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 8,
  },
  dayText: { fontWeight: '600' },
  dayInput: { flex: 0.8, marginBottom: 8 },
  saveButton: { borderRadius: 12, alignItems: 'center', paddingVertical: 12, marginTop: 4 },
  saveButtonText: { fontWeight: '700' },
  deleteButton: { alignItems: 'center', paddingTop: 14, paddingBottom: 4 },
  deleteButtonText: { fontWeight: '700', fontSize: 14 },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 8,
    marginLeft: 2,
  },
  cardTopRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardBadge: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardInfo: { flex: 1, minWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  alias: { fontSize: 15, fontWeight: '700', flexShrink: 1 },
  typeBadge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  type: { fontSize: 10, fontWeight: '700', letterSpacing: 0.5 },
  bank: { marginTop: 2, fontSize: 12 },
  creditStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  creditLabel: { fontSize: 11, fontWeight: '500', marginBottom: 2 },
  creditValue: { fontSize: 14, fontWeight: '700' },
  metaLine: { marginTop: 10, fontSize: 12 },
});
