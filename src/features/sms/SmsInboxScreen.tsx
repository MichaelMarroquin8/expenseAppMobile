import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { showAppAlert } from '../../core/ui/appAlert';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { AccountPickerList, resolveAccountDisplayLast4 } from '../../components/AccountPickerList';
import { KeyboardSafeScroll } from '../../components/KeyboardSafeScroll';
import { Field, PremiumCard, Screen, SectionTitle, SheetHandle } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import {
  formatAmountInput,
  formatMoney,
  formatShortDate,
  parseAmountInput,
} from '../../core/utils/format';
import {
  accountSupportsMovement,
  defaultIconForKind,
  resolveDetectionAccountId,
} from '../../domain/accounts';
import { budgetCrossingMessage } from '../../domain/budgets';
import {
  INSTALLMENT_PRESETS,
  isCreditCardAccount,
  normalizeInstallmentCount,
} from '../../domain/installments';
import { matchMerchantRule } from '../../domain/merchantRules';
import type { SmsDetection } from '../../domain/models';
import {
  extractCardLast4,
  isTransactionalSms,
  reconcileDetections,
  SmsRawInput,
} from '../../domain/smsParser';
import { useFinanceStore } from '../../store/useFinanceStore';

const mockMessages: SmsRawInput[] = [
  {
    channel: 'sms',
    sender: '85540',
    message:
      'Bancolombia informa compra por $321.900 en UBER EATS tarjeta terminacion 4421 2026-05-04 09:31',
  },
];

type PickerState =
  | { kind: 'category'; detectionId: string }
  | { kind: 'account'; detectionId: string }
  | null;

export function SmsInboxScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const {
    detections,
    transactions,
    budgets,
    currency,
    cards,
    accounts,
    merchantRules,
    transactionCategories,
    incomeCategories,
    categoryIcons,
    processSmsBatch,
    updateSmsDetection,
    acceptSms,
    discardSms,
  } = useFinanceStore(
    useShallow((state) => ({
      detections: state.smsDetections,
      transactions: state.transactions,
      budgets: state.budgets,
      currency: state.settings.currency,
      cards: state.cards,
      accounts: state.accounts,
      merchantRules: state.merchantRules,
      transactionCategories: state.transactionCategories,
      incomeCategories: state.incomeCategories,
      categoryIcons: state.categoryIcons,
      processSmsBatch: state.processSmsBatch,
      updateSmsDetection: state.updateSmsDetection,
      acceptSms: state.acceptSms,
      discardSms: state.discardSms,
    })),
  );

  const [editingDetectionId, setEditingDetectionId] = useState<string | null>(null);
  const [editingMerchant, setEditingMerchant] = useState('');
  const [editingAmountRaw, setEditingAmountRaw] = useState('');
  const [showRawMessage, setShowRawMessage] = useState(false);

  const [picker, setPicker] = useState<PickerState>(null);
  const [categorySearch, setCategorySearch] = useState('');

  const [pasteOpen, setPasteOpen] = useState(false);
  const [manualSender, setManualSender] = useState('85540');
  const [manualMessage, setManualMessage] = useState('');
  const [manualChannel, setManualChannel] = useState<'sms' | 'email'>('sms');

  const pending = useMemo(
    () =>
      reconcileDetections(detections, transactions).filter(
        (item) => item.status === 'pending' && !item.duplicate,
      ),
    [detections, transactions],
  );

  const activePickerDetection = useMemo(
    () => (picker ? pending.find((item) => item.id === picker.detectionId) ?? null : null),
    [pending, picker],
  );

  const openInlineEditor = (item: SmsDetection) => {
    if (editingDetectionId === item.id) {
      setEditingDetectionId(null);
      setEditingMerchant('');
      setEditingAmountRaw('');
      setShowRawMessage(false);
      return;
    }
    setEditingDetectionId(item.id);
    setEditingMerchant(item.merchant ?? '');
    setEditingAmountRaw(parseAmountInput(String(item.amount ?? ''), currency));
    setShowRawMessage(false);
  };

  const commitInlineEditor = (item: SmsDetection) => {
    const nextAmount = Number(editingAmountRaw);
    const trimmedMerchant = editingMerchant.trim();
    const patch: Partial<Pick<SmsDetection, 'amount' | 'merchant'>> = {};
    if (trimmedMerchant && trimmedMerchant !== (item.merchant ?? '')) {
      patch.merchant = trimmedMerchant;
    }
    if (!Number.isNaN(nextAmount) && nextAmount > 0 && nextAmount !== item.amount) {
      patch.amount = nextAmount;
    }
    if (Object.keys(patch).length > 0) {
      updateSmsDetection(item.id, patch);
    }
    setEditingDetectionId(null);
    setEditingMerchant('');
    setEditingAmountRaw('');
    setShowRawMessage(false);
  };

  const openCategoryPicker = (detectionId: string) => {
    setCategorySearch('');
    setPicker({ kind: 'category', detectionId });
  };

  const openAccountPicker = (detectionId: string) => {
    setPicker({ kind: 'account', detectionId });
  };

  const closePicker = () => {
    setPicker(null);
    setCategorySearch('');
  };

  const processManualInput = () => {
    const normalized = manualMessage.trim();
    if (!normalized) return;
    if (!isTransactionalSms(normalized)) {
      showAppAlert(
        'No parece un movimiento',
        'Ese texto no contiene un pago, compra, retiro o transferencia con monto válido.',
      );
      return;
    }
    processSmsBatch([
      {
        sender: manualSender.trim() || undefined,
        message: normalized,
        channel: manualChannel,
      },
    ]);
    setManualMessage('');
    setPasteOpen(false);
  };

  const pickerCategories = useMemo(() => {
    if (!activePickerDetection || picker?.kind !== 'category') return [];
    const baseList =
      activePickerDetection.direction === 'in' ? incomeCategories : transactionCategories;
    const query = categorySearch.trim().toLowerCase();
    if (!query) return baseList;
    return baseList.filter((name) => name.toLowerCase().includes(query));
  }, [activePickerDetection, categorySearch, incomeCategories, picker?.kind, transactionCategories]);

  const pickerAccounts = useMemo(() => {
    if (!activePickerDetection || picker?.kind !== 'account') return [];
    const role = activePickerDetection.direction === 'in' ? 'income_destination' : 'expense_source';
    return accounts.filter((account) => accountSupportsMovement(account.kind, role));
  }, [accounts, activePickerDetection, picker?.kind]);

  const pickerActiveAccountId = useMemo(() => {
    if (!activePickerDetection || picker?.kind !== 'account') return undefined;
    if (activePickerDetection.accountCleared) return undefined;
    const resolvedLast4 = activePickerDetection.accountLast4
      ? undefined
      : activePickerDetection.last4 ?? extractCardLast4(activePickerDetection.rawMessage);
    const linkedCard = activePickerDetection.accountLast4
      ? undefined
      : (activePickerDetection.cardId
          ? cards.find((card) => card.id === activePickerDetection.cardId)
          : undefined) ??
        (resolvedLast4 ? cards.find((card) => card.last4 === resolvedLast4) : undefined);
    return resolveDetectionAccountId({
      accounts,
      cards,
      explicitAccountId: activePickerDetection.accountId,
      accountLast4: activePickerDetection.accountLast4,
      last4: resolvedLast4,
      cardId: linkedCard?.id,
      bank: activePickerDetection.bank,
    });
  }, [accounts, activePickerDetection, cards, picker?.kind]);

  return (
    <Screen>
      <KeyboardSafeScroll
        contentContainerStyle={[
          styles.container,
          { paddingBottom: Math.max(insets.bottom + 88, 100) },
        ]}
      >
        <SectionTitle
          title="Pendientes"
          subtitle={
            pending.length === 0
              ? 'Sin movimientos por revisar'
              : pending.length === 1
                ? '1 movimiento detectado · toca para ajustar antes de confirmar'
                : `${pending.length} movimientos detectados · toca para ajustar antes de confirmar`
          }
        />

        {pending.length === 0 ? (
          <View style={[styles.emptyBlock, { borderColor: theme.border }]}>
            <Ionicons name="checkmark-circle-outline" size={26} color={theme.textMuted} />
            <Text style={[styles.emptyTitle, { color: theme.text }]}>Todo al día</Text>
            <Text style={[styles.empty, { color: theme.textMuted }]}>
              Los pagos detectados por SMS o Google Wallet aparecerán aquí para confirmar en un toque.
            </Text>
          </View>
        ) : null}

        {pending.map((item) => {
          const isIncome = item.direction === 'in';
          const kind = isIncome ? 'income' : 'expense';
          const resolvedLast4 = item.accountLast4
            ? undefined
            : item.last4 ?? extractCardLast4(item.rawMessage);
          const linkedCard = item.accountLast4
            ? undefined
            : (item.cardId ? cards.find((card) => card.id === item.cardId) : undefined) ??
              (resolvedLast4 ? cards.find((card) => card.last4 === resolvedLast4) : undefined);
          const resolvedAccountId = item.accountCleared
            ? undefined
            : resolveDetectionAccountId({
                accounts,
                cards,
                explicitAccountId: item.accountId,
                accountLast4: item.accountLast4,
                last4: resolvedLast4,
                cardId: linkedCard?.id,
                bank: item.bank,
              });
          const linkedAccount = resolvedAccountId
            ? accounts.find((account) => account.id === resolvedAccountId)
            : undefined;
          const effectiveCategory =
            item.categoryEdited && item.categoryGuess
              ? item.categoryGuess
              : matchMerchantRule(merchantRules, item.merchant, kind)?.category ??
                item.categoryGuess ??
                (isIncome ? 'Otros ingresos' : 'Otros');
          const catIconName =
            (categoryIcons[effectiveCategory] as keyof typeof Ionicons.glyphMap | undefined) ??
            'pricetag-outline';
          const isEditing = editingDetectionId === item.id;

          const budgetWarning =
            !isIncome && item.amount && item.amount > 0
              ? budgetCrossingMessage(
                  budgets,
                  transactions,
                  {
                    amount: item.amount,
                    category: effectiveCategory,
                    occurredAt: item.occurredAt ?? new Date().toISOString(),
                    alreadyIncluded: false,
                  },
                  currency,
                )
              : null;

          const linkedAccountLast4 = linkedAccount
            ? resolveAccountDisplayLast4(linkedAccount, cards)
            : undefined;
          const accountChipLabel = linkedAccount
            ? linkedAccountLast4
              ? `${linkedAccount.name} · ••${linkedAccountLast4}`
              : linkedCard && !item.accountId
                ? `${linkedAccount.name} · ${linkedCard.alias}`
                : linkedAccount.name
            : item.accountCleared
              ? 'Sin cuenta'
              : item.accountLast4
                ? `Sin cuenta (••${item.accountLast4})`
                : resolvedLast4
                  ? `Sin cuenta (••${resolvedLast4})`
                  : 'Sin cuenta';

          return (
            <PremiumCard key={item.id}>
              {/* Fila principal: comercio y monto (ambos tocables para editar) */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Editar comercio o monto de ${item.merchant ?? 'movimiento'}`}
                onPress={() => openInlineEditor(item)}
                style={({ pressed }) => [styles.topRow, pressed && styles.pressedSoft]}
              >
                <View style={styles.merchantCol}>
                  <View style={styles.merchantLine}>
                    <Text style={[styles.merchant, { color: theme.text }]} numberOfLines={1}>
                      {item.merchant ?? 'Comercio detectado'}
                    </Text>
                    <Ionicons
                      name={isEditing ? 'chevron-up' : 'create-outline'}
                      size={14}
                      color={theme.textMuted}
                    />
                  </View>
                  <View style={styles.subMetaRow}>
                    <Text style={[styles.subMeta, { color: theme.textMuted }]} numberOfLines={1}>
                      {item.bank ?? 'Banco'}
                      {item.occurredAt ? ` · ${formatShortDate(item.occurredAt)}` : ''}
                      {isIncome ? ' · Ingreso' : ''}
                    </Text>
                    {item.trustedSource ? (
                      <Ionicons name="checkmark-circle" size={13} color={theme.textMuted} />
                    ) : null}
                  </View>
                </View>

                <Text
                  style={[
                    styles.amount,
                    tabularNums,
                    { color: isIncome ? theme.success : theme.danger },
                  ]}
                >
                  {isIncome ? '+' : '-'}
                  {formatMoney(item.amount ?? 0, currency)}
                </Text>
              </Pressable>

              {/* Selectores rápidos de 1 toque: Categoría y Cuenta */}
              <View style={[styles.quickChipsRow, { borderTopColor: theme.border }]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Cambiar categoría, actual ${effectiveCategory}`}
                  onPress={() => openCategoryPicker(item.id)}
                  style={({ pressed }) => [
                    styles.quickChip,
                    { borderColor: theme.border, backgroundColor: theme.background },
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons name={catIconName} size={13} color={theme.text} />
                  <Text style={[styles.quickChipText, { color: theme.text }]} numberOfLines={1}>
                    {effectiveCategory}
                  </Text>
                  <Ionicons name="chevron-down" size={12} color={theme.textMuted} />
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Cambiar cuenta, actual ${accountChipLabel}`}
                  onPress={() => openAccountPicker(item.id)}
                  style={({ pressed }) => [
                    styles.quickChip,
                    { borderColor: theme.border, backgroundColor: theme.background },
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name={linkedAccount ? ((linkedAccount.icon ?? defaultIconForKind(linkedAccount.kind)) as keyof typeof Ionicons.glyphMap) : 'wallet-outline'}
                    size={13}
                    color={linkedAccount ? linkedAccount.color : theme.textMuted}
                  />
                  <Text
                    style={[
                      styles.quickChipText,
                      { color: linkedAccount ? theme.text : theme.textMuted },
                    ]}
                    numberOfLines={1}
                  >
                    {accountChipLabel}
                  </Text>
                  <Ionicons name="chevron-down" size={12} color={theme.textMuted} />
                </Pressable>
              </View>

              {/* Selector de cuotas de 1 toque cuando es compra con tarjeta de crédito */}
              {!isIncome && isCreditCardAccount(resolvedAccountId, accounts, cards) ? (
                <View style={styles.inboxInstallmentsWrap}>
                  <View style={styles.inboxInstallmentsHead}>
                    <Text style={[styles.inboxInstallmentsLabel, { color: theme.textMuted }]}>
                      Cuotas
                    </Text>
                    {item.installmentCount && item.installmentCount >= 2 && item.amount && item.amount > 0 ? (
                      <Text style={[styles.inboxInstallmentsCalc, tabularNums, { color: theme.text }]}>
                        {item.installmentCount} × {formatMoney(Math.round((item.amount / item.installmentCount) * 100) / 100, currency)}/mes
                      </Text>
                    ) : (
                      <Text style={[styles.inboxInstallmentsCalc, { color: theme.textMuted }]}>
                        Contado
                      </Text>
                    )}
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.inboxInstallmentsRow}
                  >
                    {INSTALLMENT_PRESETS.map((count) => {
                      const currentCount = normalizeInstallmentCount(item.installmentCount) ?? 1;
                      const active = currentCount === count;
                      return (
                        <Pressable
                          key={count}
                          onPress={() =>
                            updateSmsDetection(item.id, {
                              installmentCount: count === 1 ? undefined : count,
                            })
                          }
                          style={[
                            styles.inboxInstallmentPill,
                            {
                              borderColor: active ? theme.text : theme.border,
                              backgroundColor: active ? theme.text : theme.background,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.inboxInstallmentPillText,
                              tabularNums,
                              { color: active ? theme.background : theme.textMuted },
                            ]}
                          >
                            {count === 1 ? '1' : `${count}x`}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              ) : null}

              {/* Editor en línea: Tipo, Comercio, Monto y mensaje original */}
              {isEditing ? (
                <View style={[styles.inlineEditor, { borderTopColor: theme.border }]}>
                  <View style={styles.directionRow}>
                    {(['out', 'in'] as const).map((dir) => {
                      const active = (item.direction ?? 'out') === dir;
                      return (
                        <Pressable
                          key={dir}
                          onPress={() => {
                            if (active) return;
                            const nextPool = dir === 'in' ? incomeCategories : transactionCategories;
                            const nextCat = nextPool.includes(effectiveCategory)
                              ? effectiveCategory
                              : nextPool[0] ?? (dir === 'in' ? 'Otros ingresos' : 'Otros');
                            updateSmsDetection(item.id, {
                              direction: dir,
                              categoryGuess: nextCat,
                              categoryEdited: true,
                            });
                          }}
                          style={[
                            styles.dirPill,
                            { borderColor: active ? theme.text : theme.border },
                            active && { backgroundColor: theme.text },
                          ]}
                        >
                          <Text
                            style={[
                              styles.dirPillText,
                              { color: active ? theme.background : theme.textMuted },
                            ]}
                          >
                            {dir === 'out' ? 'Gasto' : 'Ingreso'}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Comercio</Text>
                  <Field
                    value={editingMerchant}
                    onChangeText={setEditingMerchant}
                    placeholder="Nombre del comercio"
                    style={[styles.input, { color: theme.text, borderColor: theme.border }]}
                  />

                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Monto</Text>
                  <View style={styles.editAmountBox}>
                    <Field
                      value={formatAmountInput(editingAmountRaw, currency)}
                      onChangeText={(val) => setEditingAmountRaw(parseAmountInput(val, currency))}
                      placeholder="Monto"
                      keyboardType="decimal-pad"
                      style={[
                        styles.input,
                        styles.editAmountInput,
                        tabularNums,
                        { color: theme.text, borderColor: theme.border },
                      ]}
                    />
                    <Pressable
                      style={({ pressed }) => [
                        styles.saveAmountBtn,
                        { backgroundColor: theme.text },
                        pressed && styles.pressed,
                      ]}
                      onPress={() => commitInlineEditor(item)}
                    >
                      <Text style={[styles.saveAmountText, { color: theme.background }]}>
                        Guardar
                      </Text>
                    </Pressable>
                  </View>

                  <Pressable
                    onPress={() => setShowRawMessage((prev) => !prev)}
                    style={styles.rawToggle}
                  >
                    <Text style={[styles.rawToggleText, { color: theme.textMuted }]}>
                      {showRawMessage ? 'Ocultar mensaje original' : 'Ver mensaje original'}
                    </Text>
                    <Ionicons
                      name={showRawMessage ? 'chevron-up' : 'chevron-down'}
                      size={13}
                      color={theme.textMuted}
                    />
                  </Pressable>

                  {showRawMessage ? (
                    <Text
                      style={[
                        styles.rawMessageBox,
                        {
                          color: theme.textMuted,
                          backgroundColor: theme.background,
                          borderColor: theme.border,
                        },
                      ]}
                    >
                      {item.rawMessage}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {budgetWarning ? (
                <Text style={[styles.budgetNote, { color: theme.warning }]}>{budgetWarning}</Text>
              ) : null}

              {/* Acciones principales */}
              <View style={styles.actions}>
                <Pressable
                  style={({ pressed }) => [
                    styles.primaryAction,
                    { backgroundColor: theme.text },
                    pressed && styles.pressed,
                  ]}
                  disabled={!item.amount || item.amount <= 0}
                  onPress={() => {
                    if (isEditing) {
                      commitInlineEditor(item);
                    }
                    acceptSms(item.id);
                    const state = useFinanceStore.getState();
                    const updated = state.smsDetections.find((det) => det.id === item.id);
                    const finalDirection = updated?.direction ?? item.direction;
                    const finalAmount = updated?.amount ?? item.amount;
                    if (finalDirection === 'in' || !finalAmount) return;
                    const finalCategory =
                      updated?.categoryEdited && updated?.categoryGuess
                        ? updated.categoryGuess
                        : effectiveCategory;
                    const message = budgetCrossingMessage(
                      state.budgets,
                      state.transactions,
                      {
                        amount: finalAmount,
                        category: finalCategory,
                        occurredAt: item.occurredAt ?? new Date().toISOString(),
                        alreadyIncluded: true,
                      },
                      state.settings.currency,
                    );
                    if (message) showAppAlert('Presupuesto', message);
                  }}
                >
                  <Text style={[styles.primaryActionText, { color: theme.background }]}>
                    Confirmar
                  </Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [
                    styles.secondaryAction,
                    { borderColor: theme.border },
                    pressed && styles.pressed,
                  ]}
                  onPress={() => {
                    if (isEditing) setEditingDetectionId(null);
                    discardSms(item.id);
                  }}
                >
                  <Text style={[styles.secondaryActionText, { color: theme.textMuted }]}>
                    Descartar
                  </Text>
                </Pressable>
              </View>
            </PremiumCard>
          );
        })}

        {/* Utilidad secundaria fuera del molde de tarjeta principal */}
        <View style={[styles.manualSection, { borderTopColor: theme.border }]}>
          <Pressable
            android_ripple={null}
            style={({ pressed }) => [styles.manualToggle, pressed && styles.pressed]}
            onPress={() => setPasteOpen((open) => !open)}
          >
            <View style={styles.manualToggleLeft}>
              <Ionicons name="add-circle-outline" size={18} color={theme.textMuted} />
              <Text style={[styles.manualToggleText, { color: theme.text }]}>
                Pegar SMS o correo manualmente
              </Text>
            </View>
            <Ionicons
              name={pasteOpen ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={theme.textMuted}
            />
          </Pressable>

          {pasteOpen ? (
            <PremiumCard style={styles.manualCard}>
              <View style={styles.channelRow}>
                {(['sms', 'email'] as const).map((channel) => {
                  const active = manualChannel === channel;
                  return (
                    <Pressable
                      key={channel}
                      onPress={() => setManualChannel(channel)}
                      style={[
                        styles.channelChip,
                        { borderColor: active ? theme.text : theme.border },
                        active && { backgroundColor: theme.text },
                      ]}
                    >
                      <Text
                        style={[
                          styles.channelChipText,
                          { color: active ? theme.background : theme.textMuted },
                        ]}
                      >
                        {channel === 'sms' ? 'SMS' : 'Correo'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Field
                value={manualSender}
                onChangeText={setManualSender}
                placeholder={manualChannel === 'sms' ? 'Remitente (85540)' : 'Correo remitente'}
                style={[styles.input, { color: theme.text, borderColor: theme.border }]}
              />
              <Field
                value={manualMessage}
                onChangeText={setManualMessage}
                placeholder="Pega aquí el texto del banco…"
                multiline
                style={[
                  styles.input,
                  styles.textArea,
                  { color: theme.text, borderColor: theme.border },
                ]}
              />
              <Pressable
                style={({ pressed }) => [
                  styles.primaryAction,
                  { backgroundColor: theme.text },
                  pressed && styles.pressed,
                ]}
                onPress={processManualInput}
              >
                <Text style={[styles.primaryActionText, { color: theme.background }]}>
                  Procesar texto
                </Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.textAction, pressed && styles.pressed]}
                onPress={() => processSmsBatch(mockMessages)}
              >
                <Text style={[styles.textActionLabel, { color: theme.textMuted }]}>
                  Probar con un SMS de ejemplo
                </Text>
              </Pressable>
            </PremiumCard>
          ) : null}
        </View>
      </KeyboardSafeScroll>

      {/* Bottom sheet: selector rápido de Categoría o Cuenta */}
      <Modal
        visible={Boolean(picker && activePickerDetection)}
        transparent
        statusBarTranslucent
        animationType="slide"
        onRequestClose={closePicker}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable style={styles.sheetDismissArea} onPress={closePicker} />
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
              <Text style={[styles.sheetTitle, { color: theme.text }]}>
                {picker?.kind === 'category' ? 'Elegir categoría' : 'Elegir cuenta'}
              </Text>
              <Pressable hitSlop={10} onPress={closePicker}>
                <Ionicons name="close" size={20} color={theme.textMuted} />
              </Pressable>
            </View>

            {picker?.kind === 'category' && activePickerDetection ? (
              <>
                <View style={styles.sheetSearchWrap}>
                  <Ionicons
                    name="search-outline"
                    size={15}
                    color={theme.textMuted}
                    style={styles.sheetSearchIcon}
                  />
                  <Field
                    value={categorySearch}
                    onChangeText={setCategorySearch}
                    placeholder="Buscar categoría…"
                    style={[
                      styles.sheetSearchInput,
                      {
                        color: theme.text,
                        backgroundColor: theme.background,
                        borderColor: theme.border,
                      },
                    ]}
                  />
                </View>

                <ScrollView
                  style={styles.sheetScroll}
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                >
                  {pickerCategories.map((cat, idx) => {
                    const currentCat =
                      activePickerDetection.categoryEdited && activePickerDetection.categoryGuess
                        ? activePickerDetection.categoryGuess
                        : matchMerchantRule(
                            merchantRules,
                            activePickerDetection.merchant,
                            activePickerDetection.direction === 'in' ? 'income' : 'expense',
                          )?.category ?? activePickerDetection.categoryGuess;
                    const selected = currentCat === cat;
                    const iconName =
                      (categoryIcons[cat] as keyof typeof Ionicons.glyphMap | undefined) ??
                      'pricetag-outline';
                    return (
                      <Pressable
                        key={cat}
                        onPress={() => {
                          updateSmsDetection(activePickerDetection.id, {
                            categoryGuess: cat,
                            categoryEdited: true,
                          });
                          closePicker();
                        }}
                        style={({ pressed }) => [
                          styles.sheetRow,
                          idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                          pressed && { opacity: 0.65 },
                        ]}
                      >
                        <View
                          style={[
                            styles.sheetIconBadge,
                            {
                              backgroundColor: selected ? theme.text : theme.background,
                              borderColor: theme.border,
                            },
                          ]}
                        >
                          <Ionicons
                            name={iconName}
                            size={16}
                            color={selected ? theme.background : theme.text}
                          />
                        </View>
                        <Text
                          style={[
                            styles.sheetRowTitle,
                            { color: theme.text },
                            selected && styles.sheetRowTitleSelected,
                          ]}
                        >
                          {cat}
                        </Text>
                        {selected ? (
                          <Ionicons name="checkmark" size={18} color={theme.primary} />
                        ) : null}
                      </Pressable>
                    );
                  })}
                  {pickerCategories.length === 0 ? (
                    <Text style={[styles.sheetEmpty, { color: theme.textMuted }]}>
                      Sin categorías que coincidan.
                    </Text>
                  ) : null}
                </ScrollView>
              </>
            ) : null}

            {picker?.kind === 'account' && activePickerDetection ? (
              <AccountPickerList
                accounts={pickerAccounts}
                cards={cards}
                selectedId={pickerActiveAccountId}
                allowNone
                onSelect={(selectedAccountId) => {
                  if (!selectedAccountId) {
                    updateSmsDetection(activePickerDetection.id, {
                      accountCleared: true,
                      accountId: undefined,
                    });
                  } else {
                    updateSmsDetection(activePickerDetection.id, {
                      accountId: selectedAccountId,
                      accountCleared: false,
                    });
                  }
                  closePicker();
                }}
              />
            ) : null}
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
  emptyBlock: {
    alignItems: 'center',
    paddingVertical: 32,
    paddingHorizontal: 20,
    borderWidth: 1,
    borderRadius: 16,
    borderStyle: 'dashed',
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    marginTop: 10,
  },
  empty: {
    marginTop: 6,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  merchantCol: {
    flex: 1,
  },
  merchantLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  merchant: {
    fontWeight: '700',
    fontSize: 16,
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  subMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  subMeta: {
    fontSize: 12,
    flexShrink: 1,
  },
  amount: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  quickChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  quickChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  quickChipText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
  },
  inlineEditor: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  directionRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  dirPill: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    alignItems: 'center',
    paddingVertical: 7,
  },
  dirPillText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  fieldLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    marginBottom: 5,
  },
  editAmountBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  editAmountInput: {
    flex: 1,
    marginBottom: 0,
  },
  saveAmountBtn: {
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  saveAmountText: {
    fontWeight: '700',
    fontSize: 13,
  },
  rawToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 10,
    alignSelf: 'flex-start',
  },
  rawToggleText: {
    fontSize: 12,
    fontWeight: '500',
  },
  rawMessageBox: {
    marginTop: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  budgetNote: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 8,
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
  },
  primaryAction: {
    flex: 1,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
  },
  primaryActionText: {
    fontWeight: '700',
    fontSize: 14,
  },
  secondaryAction: {
    flex: 1,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
  },
  secondaryActionText: {
    fontWeight: '600',
    fontSize: 14,
  },
  manualSection: {
    marginTop: 12,
    paddingTop: 14,
    borderTopWidth: 1,
  },
  manualToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  manualToggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  manualToggleText: {
    fontSize: 14,
    fontWeight: '600',
  },
  manualCard: {
    marginTop: 10,
  },
  channelRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  channelChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  channelChipText: {
    fontWeight: '600',
    fontSize: 12,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  textArea: {
    minHeight: 86,
    textAlignVertical: 'top',
  },
  textAction: {
    marginTop: 12,
    alignSelf: 'center',
  },
  textActionLabel: {
    fontWeight: '600',
    fontSize: 12,
  },
  pressed: {
    opacity: 0.75,
    transform: [{ scale: 0.98 }],
  },
  pressedSoft: {
    opacity: 0.82,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(9, 9, 11, 0.65)',
    justifyContent: 'flex-end',
  },
  sheetDismissArea: {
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
  sheetSearchWrap: {
    position: 'relative',
    justifyContent: 'center',
    marginBottom: 8,
  },
  sheetSearchIcon: {
    position: 'absolute',
    left: 12,
    zIndex: 1,
  },
  sheetSearchInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingLeft: 34,
    paddingRight: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  sheetScroll: {
    flexGrow: 0,
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  sheetIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetRowBody: {
    flex: 1,
  },
  sheetRowTitle: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '500',
  },
  sheetRowTitleSelected: {
    fontWeight: '700',
  },
  sheetRowSub: {
    fontSize: 12,
    marginTop: 2,
  },
  sheetEmpty: {
    textAlign: 'center',
    fontSize: 13,
    paddingVertical: 20,
  },
  inboxInstallmentsWrap: {
    marginTop: 8,
    gap: 6,
  },
  inboxInstallmentsHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  inboxInstallmentsLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  inboxInstallmentsCalc: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  inboxInstallmentsRow: {
    gap: 6,
  },
  inboxInstallmentPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 4,
    minWidth: 38,
    alignItems: 'center',
  },
  inboxInstallmentPillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
});
