import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  Animated,
  BackHandler,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { showAppAlert } from '../../core/ui/appAlert';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  convertToBase,
  getExchangeRates,
  getUnitsOfBasePerOne,
} from '../../backend/exchangeRates';
import { AccountPickerList, resolveAccountDisplayLast4 } from '../../components/AccountPickerList';
import { ConfirmModal, Field } from '../../components/ui';
import { KeyboardSafeScroll } from '../../components/KeyboardSafeScroll';
import { findCurrency } from '../../core/constants/currencies';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import {
  amountToRaw,
  formatAmountInput,
  formatMoney,
  getCurrencyFractionDigits,
  parseAmountInput,
} from '../../core/utils/format';
import {
  accountSupportsMovement,
  defaultIconForKind,
  getAccountDisplayCurrency,
  getAccountDisplayValue,
  isInvestmentKind,
  isLiabilityKind,
  type AccountMovementRole,
} from '../../domain/accounts';
import { summarizePositions } from '../../domain/investments';
import { budgetCrossingMessage } from '../../domain/budgets';
import {
  INSTALLMENT_PRESETS,
  isCreditCardAccount,
  MAX_INSTALLMENTS,
  normalizeInstallmentCount,
} from '../../domain/installments';
import { FinanceAccount, Transaction } from '../../domain/models';
import { matchMerchantRule } from '../../domain/merchantRules';
import { useFinanceStore } from '../../store/useFinanceStore';
import { TransactionCurrencyPicker } from './TransactionCurrencyPicker';

const accountMoneyLabel = (account: FinanceAccount, holdings: Parameters<typeof summarizePositions>[1]): string => {
  if (!isInvestmentKind(account.kind)) {
    return formatMoney(getAccountDisplayValue(account), getAccountDisplayCurrency(account));
  }
  const summary = summarizePositions(account, holdings);
  if (summary.positionCount === 0) {
    return formatMoney(summary.amount, summary.currency);
  }
  if (summary.mixed) return 'Varias monedas';
  return formatMoney(summary.amount, summary.currency);
};

type MovementType = 'income' | 'expense' | 'transfer' | 'card_payment';

const isPairedMovement = (movement: MovementType) => movement === 'transfer' || movement === 'card_payment';

interface QuickAddTransactionModalProps {
  open: boolean;
  onClose: () => void;
  initialType?: MovementType;
  editingTransaction?: Transaction | null;
  presetAccountId?: string;
  presetDestinationAccountId?: string;
  /** Deuda a prellenar cuando el movimiento es un pago de tarjeta. */
  presetAmount?: number;
  /** Frecuencia recurrente inicial al abrir desde la pantalla de Recurrentes. */
  presetRecurringRule?: 'daily' | 'weekly' | 'monthly';
}

const formatDateLabel = (date: Date) =>
  new Intl.DateTimeFormat('es-CO', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);

const toLocalDateInput = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const parseLocalDateInput = (input: string): Date | null => {
  const normalized = input.trim();
  const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
};

const formatMonthLabel = (date: Date) =>
  new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric' }).format(date);

const buildCalendarDays = (baseMonth: Date): Date[] => {
  const year = baseMonth.getFullYear();
  const month = baseMonth.getMonth();
  const firstDay = new Date(year, month, 1);
  const leading = (firstDay.getDay() + 6) % 7; // Monday = 0
  const start = new Date(year, month, 1 - leading);
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
};

const PROTECTED_CATEGORIES = ['Otros', 'Salario', 'Otros ingresos'];

const sourceRoleFor = (movement: MovementType): AccountMovementRole => {
  if (movement === 'income') return 'income_destination';
  if (movement === 'transfer') return 'transfer_source';
  if (movement === 'card_payment') return 'card_payment_source';
  return 'expense_source';
};

const destinationRoleFor = (movement: MovementType): AccountMovementRole =>
  movement === 'card_payment' ? 'card_payment_destination' : 'transfer_destination';

const CATEGORY_ICON_MAP: Record<string, keyof typeof Ionicons.glyphMap> = {
  Comida: 'fast-food-outline',
  Transporte: 'car-outline',
  Supermercado: 'basket-outline',
  Entretenimiento: 'game-controller-outline',
  Servicios: 'flash-outline',
  Otros: 'apps-outline',
  Salario: 'cash-outline',
  Freelance: 'briefcase-outline',
  Inversiones: 'trending-up-outline',
  Ventas: 'storefront-outline',
  Regalo: 'gift-outline',
  'Otros ingresos': 'wallet-outline',
};

export function QuickAddTransactionModal({
  open,
  onClose,
  initialType = 'expense',
  editingTransaction = null,
  presetAccountId,
  presetDestinationAccountId,
  presetAmount,
  presetRecurringRule,
}: QuickAddTransactionModalProps) {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const defaultCurrency = useFinanceStore((state) => state.settings.currency);
  const expenseCategories = useFinanceStore((state) => state.transactionCategories);
  const incomeCategories = useFinanceStore((state) => state.incomeCategories);
  const categoryIcons = useFinanceStore((state) => state.categoryIcons);
  const accounts = useFinanceStore((state) => state.accounts);
  const holdings = useFinanceStore((state) => state.holdings);
  const cards = useFinanceStore((state) => state.cards);
  const merchantRules = useFinanceStore((state) => state.merchantRules);
  const addTransactionCategory = useFinanceStore((state) => state.addTransactionCategory);
  const removeTransactionCategory = useFinanceStore((state) => state.removeTransactionCategory);
  const addTransaction = useFinanceStore((state) => state.addTransaction);
  const updateTransaction = useFinanceStore((state) => state.updateTransaction);
  const ignoreNextCategoryPress = useRef(false);
  const lastSuggestedKey = useRef('');
  const appliedDraft = useRef('');

  const [step, setStep] = useState<'category' | 'amount'>('category');
  const [categoryPicked, setCategoryPicked] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [type, setType] = useState<MovementType>(initialType);
  const [amountRaw, setAmountRaw] = useState('');
  const [merchant, setMerchant] = useState('');
  const [note, setNote] = useState('');
  const [category, setCategory] = useState('Comida');
  const [accountId, setAccountId] = useState<string | undefined>(undefined);
  const [destinationAccountId, setDestinationAccountId] = useState<string | undefined>(undefined);
  const [transferSlot, setTransferSlot] = useState<'source' | 'destination' | null>(null);
  const [cardId, setCardId] = useState<string | undefined>(undefined);
  const [newCategory, setNewCategory] = useState('');
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [occurredAtInput, setOccurredAtInput] = useState(toLocalDateInput(new Date()));
  const [showCalendar, setShowCalendar] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(new Date());
  const [entryCurrency, setEntryCurrency] = useState(defaultCurrency);
  const [recurringRule, setRecurringRule] = useState<Transaction['recurringRule']>(undefined);
  const [installmentCount, setInstallmentCount] = useState<number>(1);
  const [customInstallmentsOpen, setCustomInstallmentsOpen] = useState(false);
  const [customInstallmentsRaw, setCustomInstallmentsRaw] = useState('');
  const [currencyPickerOpen, setCurrencyPickerOpen] = useState(false);
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [categoryDeleteOpen, setCategoryDeleteOpen] = useState(false);
  const [rates, setRates] = useState<Record<string, number> | null>(null);
  const [formError, setFormError] = useState<{
    field: 'amount' | 'accounts' | 'rate';
    message: string;
  } | null>(null);
  const keypadAnim = useRef(new Animated.Value(1)).current;
  const amountShakeAnim = useRef(new Animated.Value(0)).current;

  const triggerAmountShake = () => {
    amountShakeAnim.setValue(0);
    Animated.sequence([
      Animated.timing(amountShakeAnim, { toValue: 8, duration: 45, useNativeDriver: true }),
      Animated.timing(amountShakeAnim, { toValue: -8, duration: 45, useNativeDriver: true }),
      Animated.timing(amountShakeAnim, { toValue: 5, duration: 40, useNativeDriver: true }),
      Animated.timing(amountShakeAnim, { toValue: 0, duration: 40, useNativeDriver: true }),
    ]).start();
  };

  const draftKey = open
    ? [
        editingTransaction?.id ?? 'new',
        initialType,
        presetAccountId ?? '',
        presetDestinationAccountId ?? '',
        presetAmount ?? '',
        defaultCurrency,
      ].join('|')
    : '';

  useEffect(() => {
    if (!open) {
      appliedDraft.current = '';
      setAccountSheetOpen(false);
      setFormError(null);
      lastSuggestedKey.current = '';
      return;
    }
    if (appliedDraft.current === draftKey) return;
    appliedDraft.current = draftKey;
    if (editingTransaction) {
      const txDate = new Date(editingTransaction.occurredAt);
      const validDate = Number.isNaN(txDate.getTime()) ? new Date() : txDate;
      const entry = editingTransaction.originalCurrency ?? editingTransaction.currency;
      const entryAmount = editingTransaction.originalAmount ?? editingTransaction.amount;
      setType(editingTransaction.type);
      setEntryCurrency(entry);
      setAmountRaw(amountToRaw(entryAmount, entry));
      setMerchant(editingTransaction.merchant);
      setNote(editingTransaction.note ?? '');
      setNewCategory('');
      setCategory(editingTransaction.category);
      setAccountId(editingTransaction.accountId);
      setDestinationAccountId(
        editingTransaction.destinationAccountId ??
          accounts.find(
            (account) =>
              account.id !== editingTransaction.accountId &&
              accountSupportsMovement(account.kind, destinationRoleFor(editingTransaction.type)),
          )?.id,
      );
      setCardId(editingTransaction.cardId);
      setOccurredAtInput(toLocalDateInput(validDate));
      setRecurringRule(editingTransaction.recurring ? editingTransaction.recurringRule : undefined);
      const savedInstallments = editingTransaction.installmentCount ?? 1;
      setInstallmentCount(savedInstallments);
      const isCustomSaved =
        savedInstallments >= 2 &&
        !(INSTALLMENT_PRESETS as readonly number[]).includes(savedInstallments);
      setCustomInstallmentsOpen(isCustomSaved);
      setCustomInstallmentsRaw(isCustomSaved ? String(savedInstallments) : '');
      setCalendarMonth(new Date(validDate.getFullYear(), validDate.getMonth(), 1));
      setShowCalendar(false);
      setCurrencyPickerOpen(false);
      setStep('amount');
      setCategoryPicked(true);
      setDeleteArmed(false);
      setTransferSlot(null);
      return;
    }

    const startType = initialType;
    const role = sourceRoleFor(startType);
    const eligibleSources = accounts.filter((account) => accountSupportsMovement(account.kind, role));
    const presetSource =
      presetAccountId && eligibleSources.some((account) => account.id === presetAccountId)
        ? presetAccountId
        : undefined;
    const initialSourceId = presetSource;
    const presetDestination =
      presetDestinationAccountId &&
      presetDestinationAccountId !== initialSourceId &&
      accounts.some(
        (account) =>
          account.id === presetDestinationAccountId &&
          accountSupportsMovement(account.kind, destinationRoleFor(startType)),
      )
        ? presetDestinationAccountId
        : undefined;
    const paired = isPairedMovement(startType);
    setType(startType);
    setAmountRaw(
      typeof presetAmount === 'number' && presetAmount > 0 ? amountToRaw(presetAmount, defaultCurrency) : '',
    );
    setMerchant('');
    setNote('');
    setNewCategory('');
    setCategory(startType === 'income' ? 'Salario' : startType === 'card_payment' ? 'Pago de tarjeta' : 'Comida');
    setAccountId(paired ? presetSource : initialSourceId);
    setCardId(undefined);
    setDestinationAccountId(paired ? presetDestination : undefined);
    setTransferSlot(null);
    setOccurredAtInput(toLocalDateInput(new Date()));
    setRecurringRule(presetRecurringRule);
    setInstallmentCount(1);
    setCustomInstallmentsOpen(false);
    setCustomInstallmentsRaw('');
    setCalendarMonth(new Date());
    setShowCalendar(false);
    setEntryCurrency(defaultCurrency);
    setCurrencyPickerOpen(false);
    setStep(paired ? 'amount' : 'category');
    setCategoryPicked(paired);
    setDeleteArmed(false);
  }, [open, draftKey, initialType, accounts, editingTransaction, defaultCurrency, presetAccountId, presetDestinationAccountId, presetAmount, presetRecurringRule]);

  useEffect(() => {
    if (!open || entryCurrency === defaultCurrency) {
      setRates(null);
      return;
    }
    let cancelled = false;
    getExchangeRates(defaultCurrency)
      .then((result) => {
        if (!cancelled) setRates(result);
      })
      .catch(() => {
        if (!cancelled) setRates(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, entryCurrency, defaultCurrency]);

  useEffect(() => {
    if (!open || editingTransaction || (type !== 'expense' && type !== 'income')) return;
    const rule = matchMerchantRule(merchantRules, merchant, type);
    const key = rule?.merchantKey ?? '';
    if (key === lastSuggestedKey.current) return;
    lastSuggestedKey.current = key;
    if (!rule) return;
    setCategory(rule.category);
    setCategoryPicked(true);
  }, [editingTransaction, merchant, merchantRules, open, type]);

  useEffect(() => {
    if (!accountSheetOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setAccountSheetOpen(false);
      if (isPairedMovement(type)) setTransferSlot(null);
      return true;
    });
    return () => sub.remove();
  }, [accountSheetOpen, type]);

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    Animated.timing(keypadAnim, {
      toValue: keyboardVisible ? 0 : 1,
      duration: 170,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [keyboardVisible, keypadAnim]);

  const sourceRole = sourceRoleFor(type);
  const sourceAccounts = useMemo(() => {
    const eligible = accounts.filter((account) => accountSupportsMovement(account.kind, sourceRole));
    const savedId = editingTransaction?.type === type ? editingTransaction.accountId : undefined;
    if (!savedId || eligible.some((account) => account.id === savedId)) return eligible;
    const saved = accounts.find((account) => account.id === savedId);
    return saved ? [saved, ...eligible] : eligible;
  }, [accounts, editingTransaction, sourceRole, type]);
  const destinationAccounts = useMemo(() => {
    const eligible = accounts.filter(
      (account) => account.id !== accountId && accountSupportsMovement(account.kind, destinationRoleFor(type)),
    );
    const savedId =
      editingTransaction && isPairedMovement(editingTransaction.type)
        ? editingTransaction.destinationAccountId
        : undefined;
    if (!savedId || savedId === accountId || eligible.some((account) => account.id === savedId)) return eligible;
    const saved = accounts.find((account) => account.id === savedId);
    return saved ? [saved, ...eligible] : eligible;
  }, [accountId, accounts, editingTransaction, type]);

  useEffect(() => {
    if (!open) return;
    const savedId = editingTransaction?.type === type ? editingTransaction.accountId : undefined;
    if (accountId && (accountId === savedId || sourceAccounts.some((account) => account.id === accountId))) return;
    if (isPairedMovement(type) && !editingTransaction) {
      const presetOk = !!presetAccountId && sourceAccounts.some((account) => account.id === presetAccountId);
      if (!accountId && presetOk) setAccountId(presetAccountId);
      else if (!accountId && type === 'card_payment' && sourceAccounts.length === 1) setAccountId(sourceAccounts[0].id);
      else if (accountId) setAccountId(presetOk ? presetAccountId : undefined);
      return;
    }
    const presetOk = !!presetAccountId && sourceAccounts.some((account) => account.id === presetAccountId);
    if (presetOk && !accountId && !editingTransaction) {
      return;
    }
    if (accountId && accountId !== savedId) setAccountId(undefined);
  }, [accountId, editingTransaction, open, presetAccountId, sourceAccounts, type]);

  useEffect(() => {
    if (!open || !isPairedMovement(type)) return;
    const presetDestinationOk =
      !!presetDestinationAccountId &&
      presetDestinationAccountId !== accountId &&
      destinationAccounts.some((account) => account.id === presetDestinationAccountId);
    if (presetDestinationOk) {
      if (destinationAccountId !== presetDestinationAccountId) setDestinationAccountId(presetDestinationAccountId);
      return;
    }
    const savedId =
      editingTransaction && isPairedMovement(editingTransaction.type)
        ? editingTransaction.destinationAccountId
        : undefined;
    if (
      destinationAccountId &&
      destinationAccountId !== accountId &&
      (destinationAccountId === savedId || destinationAccounts.some((account) => account.id === destinationAccountId))
    ) {
      return;
    }
    if (editingTransaction && isPairedMovement(editingTransaction.type) && savedId && savedId !== accountId) {
      setDestinationAccountId(savedId);
      return;
    }
    if (type === 'card_payment' && !editingTransaction && destinationAccounts.length === 1) {
      setDestinationAccountId(destinationAccounts[0].id);
      return;
    }
    if (destinationAccountId) setDestinationAccountId(undefined);
  }, [
    accountId,
    destinationAccountId,
    destinationAccounts,
    editingTransaction,
    open,
    presetDestinationAccountId,
    type,
  ]);

  const accountCards = useMemo(
    () => (type === 'expense' ? cards.filter((card) => card.accountId === accountId) : []),
    [accountId, cards, type],
  );
  const isCreditCardExpense = useMemo(
    () => type === 'expense' && isCreditCardAccount(accountId, accounts, cards),
    [accountId, accounts, cards, type],
  );

  useEffect(() => {
    if (!open || type !== 'expense' || !cardId) return;
    if (accountCards.some((card) => card.id === cardId)) return;
    setCardId(undefined);
  }, [accountCards, cardId, open, type]);

  const activeCategories = type === 'income' ? incomeCategories : expenseCategories;
  const sortedCategories = useMemo(
    () => activeCategories.slice().sort((a, b) => a.localeCompare(b)),
    [activeCategories],
  );

  const close = () => {
    Keyboard.dismiss();
    onClose();
  };

  const resolvePersistedAmount = (entryAmount: number) => {
    if (entryCurrency === defaultCurrency) {
      return {
        amount: entryAmount,
        currency: defaultCurrency,
        originalAmount: undefined as number | undefined,
        originalCurrency: undefined as string | undefined,
        exchangeRate: undefined as number | undefined,
      };
    }
    if (!rates) return null;
    const exchangeRate = getUnitsOfBasePerOne(rates, defaultCurrency, entryCurrency);
    const converted = convertToBase(entryAmount, entryCurrency, defaultCurrency, rates);
    if (exchangeRate == null || converted == null) return null;
    const digits = getCurrencyFractionDigits(defaultCurrency);
    const rounded =
      digits === 0 ? Math.round(converted) : Math.round(converted * 10 ** digits) / 10 ** digits;
    return {
      amount: rounded,
      currency: defaultCurrency,
      originalAmount: entryAmount,
      originalCurrency: entryCurrency,
      exchangeRate,
    };
  };

  const submit = () => {
    const entryAmount = Number(parseAmountInput(amountRaw, entryCurrency));
    const paymentCardId =
    type === 'card_payment'
      ? cards.find((card) => card.accountId === destinationAccountId && card.cardType === 'credit')?.id
      : undefined;
  const pairedCategory = type === 'card_payment' ? 'Pago de tarjeta' : 'Transferencia';
  const normalizedMerchant =
    merchant.trim() ||
    (type === 'card_payment'
      ? `Pago de ${accounts.find((account) => account.id === destinationAccountId)?.name ?? 'tarjeta'}`
      : type === 'transfer'
        ? 'Transferencia'
        : type === 'income'
          ? 'Ingreso'
          : category);
    if (Number.isNaN(entryAmount) || entryAmount <= 0) {
      Keyboard.dismiss();
      setFormError({
        field: 'amount',
        message: 'Ingresa un monto mayor a 0 para guardar.',
      });
      triggerAmountShake();
      return;
    }
    if (isPairedMovement(type)) {
      if (!accountId || !destinationAccountId) {
        Keyboard.dismiss();
        setFormError({
          field: 'accounts',
          message:
            type === 'card_payment'
              ? 'Elige la cuenta de origen y la tarjeta a pagar.'
              : 'Elige la cuenta de origen y la cuenta de destino.',
        });
        return;
      }
      if (accountId === destinationAccountId) {
        Keyboard.dismiss();
        setFormError({
          field: 'accounts',
          message: 'La cuenta de origen y la de destino no pueden ser la misma.',
        });
        return;
      }
      if (
        !sourceAccounts.some((account) => account.id === accountId) ||
        !destinationAccounts.some((account) => account.id === destinationAccountId)
      ) {
        Keyboard.dismiss();
        setFormError({
          field: 'accounts',
          message: 'Selecciona cuentas válidas para completar este movimiento.',
        });
        return;
      }
    }
    const validAccountId =
      accountId && sourceAccounts.some((account) => account.id === accountId) ? accountId : undefined;
    const resolvedCardId = type === 'expense' && validAccountId ? cardId : paymentCardId;
    const resolvedPaymentMethod: 'card' | 'transfer' | 'cash' =
      type === 'expense' && resolvedCardId ? 'card' : validAccountId ? 'transfer' : 'cash';
    const persisted = resolvePersistedAmount(entryAmount);
    if (!persisted) {
      Keyboard.dismiss();
      setFormError({
        field: 'rate',
        message: `Esperando la tasa de cambio para convertir ${entryCurrency} a ${defaultCurrency}.`,
      });
      return;
    }
    setFormError(null);
    const selectedDate = parseLocalDateInput(occurredAtInput) ?? new Date();
    const baseTime = editingTransaction ? new Date(editingTransaction.occurredAt) : new Date();
    const safeTime = Number.isNaN(baseTime.getTime()) ? new Date() : baseTime;
    const occurredAt = new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate(),
      safeTime.getHours(),
      safeTime.getMinutes(),
      safeTime.getSeconds(),
      0,
    ).toISOString();

    const warnBudget = () => {
      if (type !== 'expense') return;
      const state = useFinanceStore.getState();
      const message = budgetCrossingMessage(
        state.budgets,
        state.transactions,
        {
          amount: persisted.amount,
          category,
          occurredAt,
          alreadyIncluded: true,
        },
        state.settings.currency,
      );
      if (message) showAppAlert('Presupuesto', message);
    };

    const repetition = recurringRule
      ? { recurring: true as const, recurringRule }
      : { recurring: false as const, recurringRule: undefined };
    const persistedInstallments = isCreditCardExpense
      ? normalizeInstallmentCount(installmentCount)
      : undefined;
    const normalizedNote = note.trim() ? note.trim().slice(0, 2000) : undefined;

    if (editingTransaction) {
      updateTransaction(editingTransaction.id, {
        type,
        amount: persisted.amount,
        currency: persisted.currency,
        originalAmount: persisted.originalAmount,
        originalCurrency: persisted.originalCurrency,
        exchangeRate: persisted.exchangeRate,
        category: isPairedMovement(type) ? pairedCategory : category,
        merchant: normalizedMerchant,
        note: normalizedNote,
        accountId: validAccountId,
        destinationAccountId: isPairedMovement(type) ? destinationAccountId : undefined,
        cardId: resolvedCardId,
        paymentMethod: resolvedPaymentMethod,
        occurredAt,
        installmentCount: persistedInstallments,
        ...repetition,
      });
      warnBudget();
      close();
      return;
    }

    addTransaction({
      type,
      amount: persisted.amount,
      currency: persisted.currency,
      originalAmount: persisted.originalAmount,
      originalCurrency: persisted.originalCurrency,
      exchangeRate: persisted.exchangeRate,
      category: isPairedMovement(type) ? pairedCategory : category,
      tags: [],
      paymentMethod: resolvedPaymentMethod,
      merchant: normalizedMerchant,
      note: normalizedNote,
      accountId: validAccountId,
      cardId: resolvedCardId,
      destinationAccountId: isPairedMovement(type) ? destinationAccountId : undefined,
      occurredAt,
      installmentCount: persistedInstallments,
      source: 'manual',
      ...repetition,
    });
    warnBudget();
    close();
  };

  const addCategory = () => {
    const normalized = newCategory.trim();
    if (!normalized) return;
    const kind = type === 'income' ? 'income' : 'expense';
    const existing = activeCategories.find((item) => item.toLowerCase() === normalized.toLowerCase());
    addTransactionCategory(normalized, kind);
    setCategory(existing ?? normalized);
    setNewCategory('');
    setCategoryPicked(true);
    setStep('amount');
  };

  const selectType = (option: MovementType) => {
    if (option === type) return;
    setType(option);
    setDeleteArmed(false);
    setAccountSheetOpen(false);
    setFormError(null);
    if (isPairedMovement(option)) {
      setStep('amount');
      setTransferSlot(null);
      setCategory(option === 'card_payment' ? 'Pago de tarjeta' : 'Transferencia');
      setCategoryPicked(true);
      if (!editingTransaction) {
        setAccountId(undefined);
        setDestinationAccountId(undefined);
      }
      return;
    }
    setTransferSlot(null);
    const targetList = option === 'income' ? incomeCategories : expenseCategories;
    const fallback = option === 'income' ? 'Salario' : 'Comida';
    setCategory(targetList.includes(fallback) ? fallback : (targetList[0] ?? fallback));
    setCategoryPicked(false);
    setStep('category');
  };

  const chooseCategory = (item: string) => {
    if (ignoreNextCategoryPress.current) {
      ignoreNextCategoryPress.current = false;
      return;
    }
    setCategory(item);
    setCategoryPicked(true);
    setDeleteArmed(false);
    setStep('amount');
  };

  const holdCategory = (item: string) => {
    ignoreNextCategoryPress.current = true;
    setCategory(item);
    setCategoryPicked(true);
    setDeleteArmed(true);
    setTimeout(() => {
      ignoreNextCategoryPress.current = false;
    }, 450);
  };

  const canDeleteSelected =
    deleteArmed &&
    categoryPicked &&
    !isPairedMovement(type) &&
    activeCategories.includes(category) &&
    !PROTECTED_CATEGORIES.includes(category);

  const confirmDeleteSelected = () => {
    if (!canDeleteSelected) return;
    setCategoryDeleteOpen(true);
  };

  const deleteSelectedCategory = () => {
    const target = category;
    const kind = type === 'income' ? 'income' : 'expense';
    removeTransactionCategory(target, kind);
    const remaining = activeCategories.filter((item) => item !== target);
    const fallback = kind === 'income' ? 'Salario' : 'Comida';
    setCategory(remaining.includes(fallback) ? fallback : (remaining[0] ?? fallback));
    setCategoryPicked(false);
    setDeleteArmed(false);
    setCategoryDeleteOpen(false);
  };

  const iconFor = (item: string): keyof typeof Ionicons.glyphMap =>
    (categoryIcons[item] as keyof typeof Ionicons.glyphMap | undefined) ??
    CATEGORY_ICON_MAP[item] ??
    'ellipse-outline';

  const onHeaderLeft = () => {
    if (accountSheetOpen) {
      setAccountSheetOpen(false);
      if (isPairedMovement(type)) setTransferSlot(null);
      return;
    }
    if (step === 'amount' && !isPairedMovement(type) && !editingTransaction) {
      Keyboard.dismiss();
      setDeleteArmed(false);
      setAccountSheetOpen(false);
      setStep('category');
      return;
    }
    close();
  };

  const fractionDigits = getCurrencyFractionDigits(entryCurrency);
  const entryAmountValue = Number(amountRaw);
  const convertedPreview =
    entryCurrency !== defaultCurrency && rates && !Number.isNaN(entryAmountValue) && entryAmountValue > 0
      ? convertToBase(entryAmountValue, entryCurrency, defaultCurrency, rates)
      : null;
  const entryCurrencyMeta = findCurrency(entryCurrency);
  const keypadExpandedHeight = 280 + Math.max(insets.bottom, 8);
  const keypad = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '00', '.'];
  const appendKey = (key: string) => {
    if (formError?.field === 'amount') setFormError(null);
    setAmountRaw((prev) => {
      if (key === '.' && fractionDigits === 0) return prev;
      if (key === '.' && prev.includes('.')) return prev;
      if ((key === '0' || key === '00') && (!prev || prev === '0')) return prev === '0' ? prev : '0';
      const next = `${prev}${key}`;
      return parseAmountInput(next, entryCurrency);
    });
  };

  const backspace = () => setAmountRaw((prev) => prev.slice(0, -1));
  const clearAmount = () => setAmountRaw('');
  const applyPresetDay = (offsetDays: number) => {
    const base = new Date();
    base.setDate(base.getDate() + offsetDays);
    setOccurredAtInput(toLocalDateInput(base));
  };
  const selectedDate = parseLocalDateInput(occurredAtInput) ?? new Date();
  const todayInput = toLocalDateInput(new Date());
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterdayInput = toLocalDateInput(yesterdayDate);
  const calendarDays = useMemo(() => buildCalendarDays(calendarMonth), [calendarMonth]);
  const calendarWeeks = useMemo(() => {
    const weeks: Date[][] = [];
    for (let i = 0; i < calendarDays.length; i += 7) {
      weeks.push(calendarDays.slice(i, i + 7));
    }
    return weeks;
  }, [calendarDays]);

  const categoryPrompt = type === 'income' ? '¿Qué tipo de ingreso es?' : '¿En qué lo gastaste?';
  const transferReady = isPairedMovement(type) && !!accountId && !!destinationAccountId && !transferSlot;
  const transferPickerAccounts = (transferSlot === 'source' ? sourceAccounts : destinationAccounts).filter(
    (account) => account.id !== (transferSlot === 'source' ? destinationAccountId : accountId),
  );
  const selectedSource = sourceAccounts.find((account) => account.id === accountId);
  const sheetAccounts = isPairedMovement(type) ? transferPickerAccounts : sourceAccounts;
  const sheetSelectedId =
    isPairedMovement(type) ? (transferSlot === 'destination' ? destinationAccountId : accountId) : accountId;
  const sheetTitle = !isPairedMovement(type)
    ? 'Cuentas'
    : transferSlot === 'destination'
      ? type === 'card_payment'
        ? '¿Qué tarjeta pagas?'
        : '¿A dónde va?'
      : type === 'card_payment'
        ? '¿Desde qué cuenta?'
        : '¿De dónde sale?';
  const sheetEmpty =
    type === 'card_payment' && transferSlot === 'destination' && destinationAccounts.length === 0
      ? 'Crea una cuenta de tarjeta de crédito en Más > Cuentas.'
      : isPairedMovement(type)
      ? accounts.length < 2
        ? 'Crea al menos 2 cuentas en Más > Cuentas para registrar transferencias.'
        : transferSlot === 'source'
          ? 'No hay una cuenta de origen válida.'
          : 'Agrega otra cuenta para elegir el destino.'
      : accounts.length === 0
        ? 'Sin cuentas registradas. El movimiento se guardará sin cuenta.'
        : type === 'expense'
          ? 'Ninguna cuenta puede pagar este gasto. Inversiones y deudas no salen aquí.'
          : 'Ninguna cuenta puede recibir este ingreso.';

  const chooseTransferAccount = (id: string) => {
    if (transferSlot === 'destination') {
      setDestinationAccountId(id);
      if (!accountId) {
        setTransferSlot('source');
        return;
      }
      setTransferSlot(null);
      setAccountSheetOpen(false);
      return;
    }
    setAccountId(id);
    if (destinationAccountId === id) {
      setDestinationAccountId(undefined);
      setTransferSlot('destination');
      return;
    }
    if (!destinationAccountId) {
      setTransferSlot('destination');
      return;
    }
    setTransferSlot(null);
    setAccountSheetOpen(false);
  };

  const dismissAccountSheet = () => {
    setAccountSheetOpen(false);
    if (isPairedMovement(type)) setTransferSlot(null);
  };

  const selectAccountFromSheet = (id?: string) => {
    if (formError?.field === 'accounts') setFormError(null);
    if (isPairedMovement(type)) {
      if (id) chooseTransferAccount(id);
      return;
    }
    setAccountId(id);
    if (!id) setCardId(undefined);
    setAccountSheetOpen(false);
  };

  const renderTransferSlot = (slot: 'source' | 'destination') => {
    const selectedId = slot === 'source' ? accountId : destinationAccountId;
    const account = accounts.find((item) => item.id === selectedId);
    const active = transferSlot === slot;
    const missingHighlight = formError?.field === 'accounts' && !selectedId;
    return (
      <Pressable
        onPress={() => {
          Keyboard.dismiss();
          setTransferSlot(slot);
          setAccountSheetOpen(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={
          account
            ? `${slot === 'source' ? 'Origen' : 'Destino'} ${account.name}. Toca para cambiarla`
            : slot === 'source'
              ? 'Elegir cuenta de origen'
              : 'Elegir a dónde va'
        }
        style={[
          styles.transferSlot,
          {
            borderColor: missingHighlight ? theme.danger : active ? theme.primary : theme.border,
            backgroundColor: theme.card,
          },
          active && { backgroundColor: `${theme.primary}14` },
        ]}
      >
        {account ? (
          <>
            <View style={[styles.transferIcon, { backgroundColor: account.color || theme.primary }]}>
              <Ionicons
                name={(account.icon ?? defaultIconForKind(account.kind)) as keyof typeof Ionicons.glyphMap}
                size={26}
                color="#fff"
              />
            </View>
            {isLiabilityKind(account.kind) ? (
              <Text style={[styles.transferKind, { color: theme.textMuted }]} numberOfLines={1}>
                Dinero que debo
              </Text>
            ) : null}
            <Text style={[styles.transferName, { color: theme.text }]} numberOfLines={2}>
              {account.name}
            </Text>
            <Text style={[styles.transferBalance, { color: theme.textMuted }]} numberOfLines={1}>
              {`Saldo ${accountMoneyLabel(account, holdings)}`}
            </Text>
          </>
        ) : (
          <>
            <View style={[styles.transferIcon, { backgroundColor: `${theme.textMuted}22` }]}>
              <Ionicons name="add" size={28} color={theme.textMuted} />
            </View>
            <Text style={[styles.transferName, { color: theme.textMuted }]}>
              {slot === 'source' ? 'Desde' : type === 'card_payment' ? 'Tarjeta' : 'Hacia'}
            </Text>
          </>
        )}
      </Pressable>
    );
  };
  const typeSegment = (
    <View style={styles.segmentRow}>
      {(['expense', 'income', 'transfer', 'card_payment'] as const).map((option) => {
        const active = type === option;
        return (
          <Pressable
            key={option}
            onPress={() => selectType(option)}
            style={[
              styles.segment,
              { borderColor: active ? theme.text : theme.border },
              active && { backgroundColor: theme.text },
            ]}
          >
            <Text
              style={[
                styles.segmentLabel,
                { color: active ? theme.background : theme.textMuted },
              ]}
            >
              {option === 'expense'
                ? 'Gasto'
                : option === 'income'
                  ? 'Ingreso'
                  : option === 'transfer'
                    ? 'Mover'
                    : 'Pago'}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <Modal visible={open} animationType="slide" transparent onRequestClose={onHeaderLeft}>
      <View style={styles.modalOverlay}>
        <KeyboardAvoidingView
          style={styles.keyboardWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={Platform.OS === 'ios' ? 18 : 0}
        >
        <Pressable
          style={styles.backdropSpacer}
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel="Cerrar"
        />
        <View
          style={[
            styles.modalCard,
            step === 'category' ? styles.modalCardCategory : styles.modalCardAmount,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <View style={styles.header}>
            <Pressable android_ripple={null} onPress={onHeaderLeft} style={styles.headerSide}>
              <Text style={[styles.headerAction, { color: theme.textMuted }]}>
                {step === 'amount' && !isPairedMovement(type) && !editingTransaction ? 'Atrás' : 'Cancelar'}
              </Text>
            </Pressable>
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              {editingTransaction ? 'Editar' : 'Agregar'}
            </Text>
            {step === 'amount' ? (
              <View style={[styles.headerSide, styles.headerSideRight, styles.headerActions]}>
                <Pressable
                  android_ripple={null}
                  onPress={() => {
                    Keyboard.dismiss();
                    setCurrencyPickerOpen(true);
                  }}
                  hitSlop={8}
                  style={[styles.fxButton, { borderColor: theme.border, backgroundColor: `${theme.primary}18` }]}
                >
                  <Ionicons name="swap-horizontal" size={18} color={theme.primary} />
                </Pressable>
                <Pressable android_ripple={null} onPress={submit}>
                  <Text style={[styles.headerAction, { color: theme.text }]}>Guardar</Text>
                </Pressable>
              </View>
            ) : canDeleteSelected ? (
              <Pressable
                android_ripple={null}
                onPress={confirmDeleteSelected}
                style={[styles.headerSide, styles.headerSideRight]}
              >
                <Text style={[styles.headerAction, { color: theme.danger }]}>Eliminar</Text>
              </Pressable>
            ) : (
              <View style={styles.headerSide} />
            )}
          </View>

          {step === 'category' ? (
            <KeyboardSafeScroll
              style={styles.stepScroll}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.scrollContent}
            >
              {typeSegment}
              <Text style={[styles.stepTitle, { color: theme.text }]}>{categoryPrompt}</Text>
              <Text style={[styles.stepHint, { color: theme.textMuted }]}>
                Toca una categoría para seguir con el monto. Mantén pulsada si quieres eliminarla.
              </Text>
              {canDeleteSelected ? (
                <Pressable
                  onPress={confirmDeleteSelected}
                  style={[
                    styles.deleteCategoryBar,
                    { borderColor: theme.danger, backgroundColor: `${theme.danger}14` },
                  ]}
                >
                  <Ionicons name="trash-outline" size={16} color={theme.danger} />
                  <Text style={[styles.deleteCategoryLabel, { color: theme.danger }]}>
                    Eliminar {category}
                  </Text>
                </Pressable>
              ) : null}
              <View style={styles.categoryGrid}>
                {sortedCategories.map((item) => {
                  const selected = categoryPicked && item === category;
                  return (
                    <View key={item} style={styles.categoryCell}>
                      <Pressable
                        style={[
                          styles.categoryTile,
                          { borderColor: theme.border, backgroundColor: theme.card },
                          selected && { borderColor: theme.primary, backgroundColor: `${theme.primary}20` },
                        ]}
                        onPress={() => chooseCategory(item)}
                        onLongPress={() => holdCategory(item)}
                        delayLongPress={280}
                      >
                        <View
                          style={[
                            styles.categoryIconWrap,
                            { backgroundColor: selected ? `${theme.primary}22` : `${theme.textMuted}22` },
                          ]}
                        >
                          <Ionicons
                            name={iconFor(item)}
                            size={16}
                            color={selected ? theme.primary : theme.textMuted}
                          />
                        </View>
                        <Text style={[styles.categoryLabel, { color: theme.text }]} numberOfLines={2}>
                          {item}
                        </Text>
                      </Pressable>
                      {selected && deleteArmed && !PROTECTED_CATEGORIES.includes(item) ? (
                        <Pressable
                          onPress={confirmDeleteSelected}
                          hitSlop={6}
                          style={[styles.deleteBadge, { backgroundColor: theme.danger }]}
                        >
                          <Ionicons name="trash-outline" size={14} color="#fff" />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
              </View>

              <View style={styles.addCategoryRow}>
                <Field
                  value={newCategory}
                  onChangeText={setNewCategory}
                  placeholder="Nueva categoría"
                  placeholderTextColor={theme.textMuted}
                  style={[styles.input, styles.addCategoryInput, { color: theme.text, borderColor: theme.border }]}
                />
                <Pressable style={[styles.addCategoryButton, { backgroundColor: theme.primary }]} onPress={addCategory}>
                  <Text style={styles.primaryButtonText}>Agregar</Text>
                </Pressable>
              </View>
            </KeyboardSafeScroll>
          ) : (
            <KeyboardSafeScroll
              style={styles.stepScroll}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.scrollContent}
            >
              {typeSegment}
              <View style={styles.heroRow}>
                {!isPairedMovement(type) ? (
                  <Pressable
                    onPress={() => setStep('category')}
                    accessibilityRole="button"
                    accessibilityLabel={`Categoría ${category}. Toca para cambiarla`}
                    style={[styles.categoryBox, { borderColor: theme.border, backgroundColor: `${theme.primary}14` }]}
                  >
                    <View style={[styles.categoryBoxIcon, { backgroundColor: `${theme.primary}22` }]}>
                      <Ionicons name={iconFor(category)} size={18} color={theme.primary} />
                    </View>
                    <View style={styles.categoryBoxLabelWrap}>
                      <Text
                        style={[styles.categoryBoxLabel, { color: theme.text }]}
                        numberOfLines={2}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                        ellipsizeMode="tail"
                      >
                        {category}
                      </Text>
                    </View>
                  </Pressable>
                ) : null}

                <Animated.View
                  style={[
                    styles.amountCard,
                    {
                      borderColor: formError?.field === 'amount' ? theme.danger : theme.border,
                      backgroundColor: theme.card,
                      transform: [{ translateX: amountShakeAnim }],
                    },
                  ]}
                >
                  <View style={styles.amountRow}>
                    <Pressable
                      android_ripple={null}
                      onPress={() => {
                        Keyboard.dismiss();
                        setCurrencyPickerOpen(true);
                      }}
                      style={[styles.currencyBadge, { backgroundColor: `${theme.primary}22` }]}
                    >
                      <Text style={[styles.currencyBadgeText, { color: theme.primary }]}>
                        {entryCurrency}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={styles.amountInputHit}
                      onPress={() => Keyboard.dismiss()}
                      accessibilityRole="text"
                      accessibilityLabel={
                        amountRaw
                          ? `Monto ${formatAmountInput(amountRaw, entryCurrency)}`
                          : 'Monto en cero'
                      }
                    >
                      <Text
                        style={[
                          styles.amountValue,
                          tabularNums,
                          {
                            color: !amountRaw
                              ? theme.textMuted
                              : type === 'expense'
                                ? theme.danger
                                : type === 'income'
                                  ? theme.success
                                  : theme.text,
                          },
                        ]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.65}
                      >
                        {formatAmountInput(amountRaw, entryCurrency) || '0'}
                      </Text>
                    </Pressable>
                  </View>
                  {convertedPreview != null ? (
                    <Text style={[styles.conversionHint, { color: theme.textMuted }]}>
                      ≈ {formatMoney(convertedPreview, defaultCurrency)}
                    </Text>
                  ) : entryCurrency !== defaultCurrency && !rates ? (
                    <Text style={[styles.conversionHint, { color: theme.textMuted }]}>
                      Cargando conversión…
                    </Text>
                  ) : entryCurrencyMeta && entryCurrency !== defaultCurrency ? (
                    <Text style={[styles.conversionHint, { color: theme.textMuted }]}>
                      Se guardará en {defaultCurrency}
                    </Text>
                  ) : null}
                </Animated.View>
              </View>
              {formError ? (
                <View
                  accessibilityLiveRegion="polite"
                  style={[
                    styles.errorBanner,
                    { backgroundColor: `${theme.danger}16`, borderColor: theme.danger },
                  ]}
                >
                  <Ionicons name="alert-circle" size={16} color={theme.danger} />
                  <Text style={[styles.errorBannerText, { color: theme.danger }]}>
                    {formError.message}
                  </Text>
                </View>
              ) : null}
              {isPairedMovement(type) ? (
                <View style={styles.transferPair}>
                  {renderTransferSlot('source')}
                  <Ionicons name="arrow-forward" size={18} color={theme.textMuted} />
                  {renderTransferSlot('destination')}
                </View>
              ) : null}
              {isPairedMovement(type) && !transferSlot && !transferReady ? (
                <Text style={[styles.stepHint, { color: theme.textMuted }]}>
                  {type === 'card_payment'
                    ? 'Elige de dónde sale la plata y la tarjeta. El monto de arriba es el que se paga.'
                    : 'Toca un cuadro para elegir de dónde sale y a dónde va. El monto de arriba no cambia.'}
                </Text>
              ) : null}
              <Field
                value={merchant}
                onChangeText={setMerchant}
                placeholder={isPairedMovement(type) ? 'Descripción (opcional)' : 'Comercio o descripción'}
                placeholderTextColor={theme.textMuted}
                style={[styles.input, { color: theme.text, borderColor: theme.border }]}
              />
              {!isPairedMovement(type) || note.length > 0 ? (
                <Field
                  value={note}
                  onChangeText={setNote}
                  placeholder="Nota opcional (ej. factura, detalle…)"
                  placeholderTextColor={theme.textMuted}
                  maxLength={500}
                  style={[styles.input, styles.noteInput, { color: theme.text, borderColor: theme.border }]}
                />
              ) : null}

              {!isPairedMovement(type) ? (
              <>
              <Text style={[styles.blockTitle, { color: theme.text }]}>
                {type === 'expense' ? 'Sale de (opcional)' : 'Entra a (opcional)'}
              </Text>
              {sourceAccounts.length === 0 ? (
                <Text style={[styles.bannerHint, { color: theme.textMuted, marginBottom: 8 }]}>
                  {accounts.length === 0
                    ? 'Sin cuentas registradas (se guardará como movimiento general).'
                    : type === 'expense'
                      ? 'Ninguna cuenta puede pagar este gasto. Inversiones y deudas no salen aquí.'
                      : 'Ninguna cuenta puede recibir este ingreso.'}
                </Text>
              ) : (
                <Pressable
                  onPress={() => {
                    Keyboard.dismiss();
                    setAccountSheetOpen(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={
                    selectedSource
                      ? `${type === 'expense' ? 'Sale de' : 'Entra a'} ${selectedSource.name}. Toca para cambiarla`
                      : 'Elegir cuenta'
                  }
                  style={[styles.accountTrigger, { backgroundColor: theme.card, borderColor: theme.border }]}
                >
                  {selectedSource ? (
                    <View
                      style={[
                        styles.accountGlyph,
                        { backgroundColor: `${selectedSource.color || theme.primary}1C` },
                      ]}
                    >
                      <Ionicons
                        name={
                          (selectedSource.icon ??
                            defaultIconForKind(selectedSource.kind)) as keyof typeof Ionicons.glyphMap
                        }
                        size={20}
                        color={selectedSource.color || theme.primary}
                      />
                    </View>
                  ) : (
                    <View style={[styles.accountGlyph, { backgroundColor: `${theme.textMuted}22` }]}>
                      <Ionicons name="wallet-outline" size={20} color={theme.textMuted} />
                    </View>
                  )}
                  <View style={styles.accountTriggerBody}>
                    <Text
                      style={[styles.accountTriggerName, { color: selectedSource ? theme.text : theme.textMuted }]}
                      numberOfLines={1}
                    >
                      {selectedSource?.name ?? 'Sin cuenta'}
                    </Text>
                    {selectedSource ? (
                      (() => {
                        const last4 = resolveAccountDisplayLast4(selectedSource, cards);
                        const parts: string[] = [];
                        if (isLiabilityKind(selectedSource.kind)) parts.push('Deuda');
                        if (last4) parts.push(`•••• ${last4}`);
                        return parts.length > 0 ? (
                          <Text style={[styles.accountSheetMeta, { color: theme.textMuted }]}>
                            {parts.join(' · ')}
                          </Text>
                        ) : null;
                      })()
                    ) : (
                      <Text style={[styles.accountSheetMeta, { color: theme.textMuted }]}>
                        Opcional · no afecta saldos
                      </Text>
                    )}
                  </View>
                  {selectedSource ? (
                    <Text style={[styles.accountTriggerBalance, { color: theme.text }]} numberOfLines={1}>
                      {accountMoneyLabel(selectedSource, holdings)}
                    </Text>
                  ) : null}
                  <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                </Pressable>
              )}
              </>
              ) : null}

              {type === 'expense' && accountCards.length > 0 ? (
                <>
                  <Text style={[styles.blockTitle, { color: theme.text }]}>Tarjeta</Text>
                  <Text style={[styles.bannerHint, { color: theme.textMuted, marginBottom: 6 }]}>
                    Tócala si pagaste con esa tarjeta. Si fue transferencia, déjala sin elegir.
                  </Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                    {accountCards.map((card) => (
                      <Pressable
                        key={card.id}
                        style={[
                          styles.chip,
                          { borderColor: theme.border },
                          cardId === card.id && { borderColor: theme.primary, backgroundColor: `${theme.primary}20` },
                        ]}
                        onPress={() => setCardId((current) => (current === card.id ? undefined : card.id))}
                      >
                        <Text style={[styles.chipLabel, { color: theme.text }]}>
                          {card.alias} · {card.last4}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </>
              ) : null}

              {isCreditCardExpense ? (
                <View style={styles.installmentsSection}>
                  <Text style={[styles.blockTitle, { color: theme.text }]}>Cuotas</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={styles.chipsRow}
                  >
                    {INSTALLMENT_PRESETS.map((count) => {
                      const active = !customInstallmentsOpen && installmentCount === count;
                      return (
                        <Pressable
                          key={count}
                          onPress={() => {
                            Keyboard.dismiss();
                            setCustomInstallmentsOpen(false);
                            setInstallmentCount(count);
                          }}
                          style={[
                            styles.chip,
                            {
                              borderColor: active ? theme.text : theme.border,
                              backgroundColor: active ? theme.text : 'transparent',
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.chipLabel,
                              tabularNums,
                              { color: active ? theme.background : theme.textMuted },
                            ]}
                          >
                            {count === 1 ? '1 (Contado)' : `${count} cuotas`}
                          </Text>
                        </Pressable>
                      );
                    })}
                    <Pressable
                      onPress={() => {
                        setCustomInstallmentsOpen(true);
                        if (!customInstallmentsRaw && installmentCount >= 2) {
                          setCustomInstallmentsRaw(String(installmentCount));
                        }
                      }}
                      style={[
                        styles.chip,
                        {
                          borderColor: customInstallmentsOpen ? theme.text : theme.border,
                          backgroundColor: customInstallmentsOpen ? theme.text : 'transparent',
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipLabel,
                          { color: customInstallmentsOpen ? theme.background : theme.textMuted },
                        ]}
                      >
                        Otro
                      </Text>
                    </Pressable>
                  </ScrollView>
                  {customInstallmentsOpen ? (
                    <Field
                      value={customInstallmentsRaw}
                      onChangeText={(value) => {
                        const digits = value.replace(/\D/g, '').slice(0, 2);
                        setCustomInstallmentsRaw(digits);
                        const parsed = Number(digits);
                        if (parsed >= 2) {
                          setInstallmentCount(Math.min(MAX_INSTALLMENTS, parsed));
                        } else {
                          setInstallmentCount(1);
                        }
                      }}
                      placeholder={`Número de cuotas (2 a ${MAX_INSTALLMENTS})`}
                      placeholderTextColor={theme.textMuted}
                      keyboardType="number-pad"
                      maxLength={2}
                      style={[styles.input, tabularNums, { color: theme.text, borderColor: theme.border, marginBottom: 6 }]}
                    />
                  ) : null}
                  {installmentCount >= 2 ? (
                    <Text style={[styles.installmentPreview, tabularNums, { color: theme.textMuted }]}>
                      {(() => {
                        const parsedAmt = Number(parseAmountInput(amountRaw, entryCurrency));
                        const baseAmt =
                          convertedPreview != null
                            ? convertedPreview
                            : entryCurrency === defaultCurrency && parsedAmt > 0
                              ? parsedAmt
                              : 0;
                        if (baseAmt > 0) {
                          const quota = Math.round((baseAmt / installmentCount) * 100) / 100;
                          return `${installmentCount} cuotas de ${formatMoney(quota, defaultCurrency)}/mes · El total se carga al cupo.`;
                        }
                        return `Compra diferida a ${installmentCount} cuotas mensuales.`;
                      })()}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              <View style={styles.dateCompactRow}>
                <Pressable
                  style={[
                    styles.dateChip,
                    { borderColor: occurredAtInput === todayInput ? theme.text : theme.border },
                    occurredAtInput === todayInput && { backgroundColor: theme.text },
                  ]}
                  onPress={() => {
                    Keyboard.dismiss();
                    applyPresetDay(0);
                  }}
                >
                  <Text
                    style={[
                      styles.dateChipText,
                      { color: occurredAtInput === todayInput ? theme.background : theme.textMuted },
                    ]}
                  >
                    Hoy
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.dateChip,
                    { borderColor: occurredAtInput === yesterdayInput ? theme.text : theme.border },
                    occurredAtInput === yesterdayInput && { backgroundColor: theme.text },
                  ]}
                  onPress={() => {
                    Keyboard.dismiss();
                    applyPresetDay(-1);
                  }}
                >
                  <Text
                    style={[
                      styles.dateChipText,
                      { color: occurredAtInput === yesterdayInput ? theme.background : theme.textMuted },
                    ]}
                  >
                    Ayer
                  </Text>
                </Pressable>
                <Pressable
                  style={[styles.datePickerButton, { borderColor: theme.border }]}
                  onPress={() => {
                    Keyboard.dismiss();
                    setCalendarMonth(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1));
                    setShowCalendar(true);
                  }}
                >
                  <Ionicons name="calendar-outline" size={16} color={theme.textMuted} />
                  <Text style={[styles.dateInput, { color: theme.text }]}>{formatDateLabel(selectedDate)}</Text>
                </Pressable>
              </View>
              <Text style={[styles.blockTitle, { color: theme.text, marginTop: 12 }]}>Repetición</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                {(
                  [
                    { id: undefined, label: 'Una vez' },
                    { id: 'daily' as const, label: 'Cada día' },
                    { id: 'weekly' as const, label: 'Cada semana' },
                    { id: 'monthly' as const, label: 'Cada mes' },
                  ] as const
                ).map((option) => {
                  const active = recurringRule === option.id;
                  return (
                    <Pressable
                      key={option.label}
                      style={[
                        styles.chip,
                        { borderColor: active ? theme.text : theme.border },
                        active && { backgroundColor: theme.text },
                      ]}
                      onPress={() => setRecurringRule(option.id)}
                    >
                      <Text style={[styles.chipLabel, { color: active ? theme.background : theme.textMuted }]}>{option.label}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
              {recurringRule ? (
                <Text style={[styles.bannerHint, { color: theme.textMuted }]}>
                  La siguiente copia se crea sola al abrir la app. Si borras una, no vuelve a aparecer.
                </Text>
              ) : null}
            </KeyboardSafeScroll>
          )}

          {step === 'amount' ? (
          <Animated.View
            pointerEvents={keyboardVisible ? 'none' : 'auto'}
            style={[
              styles.keypad,
              { paddingBottom: Math.max(insets.bottom, 8) },
              {
                opacity: keypadAnim,
                height: keypadAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, keypadExpandedHeight],
                }),
                marginTop: keypadAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, 8],
                }),
              },
            ]}
          >
              {keypad.map((item) => (
                <Pressable
                  key={item}
                  style={[styles.key, { backgroundColor: theme.card, borderColor: theme.border }]}
                  onPress={() => appendKey(item)}
                >
                  <Text style={[styles.keyLabel, tabularNums, { color: theme.text }]}>{item}</Text>
                </Pressable>
              ))}
              <Pressable
                style={[styles.key, { backgroundColor: theme.card, borderColor: theme.border }]}
                onPress={clearAmount}
              >
                <Text style={[styles.keyLabel, { color: theme.textMuted }]}>C</Text>
              </Pressable>
              <Pressable
                style={[styles.key, { backgroundColor: theme.card, borderColor: theme.border }]}
                onPress={backspace}
              >
                <Text style={[styles.keyLabel, { color: theme.textMuted }]}>⌫</Text>
              </Pressable>
              <Pressable
                style={[styles.key, { backgroundColor: theme.text, borderColor: theme.text }]}
                onPress={submit}
              >
                <Text style={[styles.keyLabel, { color: theme.background }]}>OK</Text>
              </Pressable>
          </Animated.View>
          ) : null}
        </View>
        <TransactionCurrencyPicker
          open={currencyPickerOpen}
          onClose={() => setCurrencyPickerOpen(false)}
          defaultCurrency={defaultCurrency}
          selectedCurrency={entryCurrency}
          onSelect={(code) => {
            setEntryCurrency(code);
            setAmountRaw((prev) => {
              if (!prev || prev === '.') return '';
              const value = Number(prev);
              if (!Number.isFinite(value)) return '';
              return amountToRaw(value, code);
            });
          }}
        />

        {accountSheetOpen && step === 'amount' ? (
          <View style={[StyleSheet.absoluteFill, styles.accountSheetOverlay]}>
            <Pressable
              style={styles.accountSheetBackdrop}
              onPress={dismissAccountSheet}
              accessibilityRole="button"
              accessibilityLabel="Cerrar"
            />
            <View
              style={[
                styles.accountSheet,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                  paddingBottom: Math.max(insets.bottom, 16),
                },
              ]}
            >
              <View style={styles.accountSheetHeader}>
                <Pressable
                  onPress={dismissAccountSheet}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Cerrar cuentas"
                  style={styles.accountSheetClose}
                >
                  <Ionicons name="close" size={22} color={theme.text} />
                </Pressable>
                <Text
                  style={[styles.accountSheetTitle, { color: theme.text }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                >
                  {sheetTitle}
                </Text>
                <View style={styles.accountSheetClose} />
              </View>
              <AccountPickerList
                accounts={sheetAccounts}
                cards={cards}
                holdings={holdings}
                selectedId={sheetSelectedId}
                allowNone={!isPairedMovement(type)}
                emptyMessage={sheetEmpty}
                onSelect={(selectedId) => selectAccountFromSheet(selectedId)}
              />
            </View>
          </View>
        ) : null}

        <Modal
          visible={showCalendar}
          transparent
          statusBarTranslucent
          animationType="fade"
          onRequestClose={() => setShowCalendar(false)}
        >
          <Pressable style={styles.calendarOverlay} onPress={() => setShowCalendar(false)}>
            <Pressable style={[styles.calendarCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <View style={styles.calendarHeader}>
                <Pressable
                  style={[styles.calendarNavBtn, { borderColor: theme.border }]}
                  onPress={() =>
                    setCalendarMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))
                  }
                >
                  <Ionicons name="chevron-back" size={16} color={theme.text} />
                </Pressable>
                <Text style={[styles.calendarMonth, { color: theme.text }]}>{formatMonthLabel(calendarMonth)}</Text>
                <Pressable
                  style={[styles.calendarNavBtn, { borderColor: theme.border }]}
                  onPress={() =>
                    setCalendarMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))
                  }
                >
                  <Ionicons name="chevron-forward" size={16} color={theme.text} />
                </Pressable>
              </View>

              <View style={styles.weekRow}>
                {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((label, idx) => (
                  <Text key={`${label}-${idx}`} style={[styles.weekLabel, { color: theme.textMuted }]}>
                    {label}
                  </Text>
                ))}
              </View>
              <View style={styles.daysGrid}>
                {calendarWeeks.map((week, weekIndex) => {
                  const hasCurrentMonthDay = week.some(
                    (day) => day.getMonth() === calendarMonth.getMonth(),
                  );
                  if (!hasCurrentMonthDay) return null;

                  return (
                    <View key={`week-${weekIndex}`} style={styles.weekDaysRow}>
                      {week.map((day) => {
                        const isCurrentMonth = day.getMonth() === calendarMonth.getMonth();
                        if (!isCurrentMonth) {
                          return (
                            <View
                              key={`${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`}
                              style={styles.dayCellEmpty}
                            />
                          );
                        }

                        const isSelected = toLocalDateInput(day) === occurredAtInput;
                        return (
                          <Pressable
                            key={`${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`}
                            style={[
                              styles.dayCell,
                              { borderColor: isSelected ? theme.text : theme.border },
                              isSelected && {
                                backgroundColor: theme.text,
                              },
                            ]}
                            onPress={() => {
                              setOccurredAtInput(toLocalDateInput(day));
                              setShowCalendar(false);
                            }}
                          >
                            <Text
                              style={[
                                styles.dayCellText,
                                tabularNums,
                                { color: isSelected ? theme.background : theme.text },
                              ]}
                            >
                              {day.getDate()}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  );
                })}
              </View>
            </Pressable>
          </Pressable>
        </Modal>
        <ConfirmModal
          open={categoryDeleteOpen}
          title="Eliminar categoría"
          message={`¿Eliminar “${category}”? Los movimientos que ya la usan conservan el nombre.`}
          confirmLabel="Eliminar"
          onCancel={() => setCategoryDeleteOpen(false)}
          onConfirm={deleteSelectedCategory}
        />
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
  },
  keyboardWrap: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdropSpacer: {
    flexGrow: 1,
    flexShrink: 0,
    minHeight: 56,
  },
  modalCard: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    padding: 16,
    maxHeight: '92%',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  headerSide: {
    minWidth: 74,
  },
  headerSideRight: {
    alignItems: 'flex-end',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    justifyContent: 'flex-end',
  },
  fxButton: {
    width: 34,
    height: 34,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerAction: {
    fontSize: 15,
    fontWeight: '600',
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
    marginBottom: 10,
  },
  transferPair: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  transferSlot: {
    flex: 1,
    minHeight: 148,
    borderWidth: 1,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 12,
    gap: 6,
  },
  transferIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  transferKind: {
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
  },
  transferName: {
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  transferBalance: {
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  accountTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
  accountTriggerBody: {
    flex: 1,
    minWidth: 0,
  },
  accountTriggerName: {
    fontSize: 16,
    fontWeight: '700',
  },
  accountTriggerBalance: {
    fontSize: 15,
    fontWeight: '700',
    maxWidth: '38%',
  },
  accountGlyph: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountSheetOverlay: {
    justifyContent: 'flex-end',
    zIndex: 20,
  },
  accountSheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.55)',
  },
  accountSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingTop: 8,
    maxHeight: '72%',
  },
  accountSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
    paddingHorizontal: 4,
  },
  accountSheetClose: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountSheetTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '800',
  },
  accountSheetList: {
    flexGrow: 0,
    flexShrink: 1,
  },
  accountSheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  accountSheetName: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
  },
  accountSheetMoney: {
    alignItems: 'flex-end',
    maxWidth: '46%',
  },
  accountSheetMeta: {
    fontSize: 12,
    fontWeight: '600',
  },
  accountSheetBalance: {
    fontSize: 15,
    fontWeight: '700',
  },
  categoryBox: {
    maxWidth: '52%',
    flexShrink: 1,
    borderWidth: 1,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 6,
    overflow: 'hidden',
  },
  categoryBoxIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryBoxLabelWrap: {
    flexShrink: 1,
    minWidth: 0,
  },
  categoryBoxLabel: {
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 15,
  },
  amountCard: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  conversionHint: {
    fontSize: 11,
    marginTop: 2,
    textAlign: 'right',
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  currencyBadge: {
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  currencyBadgeText: {
    fontWeight: '800',
    fontSize: 14,
  },
  modalCardCategory: {
    height: '86%',
    flexShrink: 1,
  },
  modalCardAmount: {
    height: '92%',
    flexShrink: 1,
  },
  stepScroll: {
    flex: 1,
  },
  stepTitle: {
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 4,
  },
  stepHint: {
    fontSize: 13,
    marginBottom: 14,
  },
  bannerHint: {
    fontSize: 12,
    marginTop: 2,
  },
  modalTitle: { fontWeight: '800', fontSize: 22 },
  scrollContent: {
    paddingBottom: 10,
  },
  blockTitle: { fontWeight: '700', marginBottom: 6, marginTop: 2 },
  segmentRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  segment: { flex: 1, borderWidth: 1, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  segmentLabel: { fontWeight: '700', fontSize: 12 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  amountInputHit: {
    flex: 1,
    minHeight: 32,
    justifyContent: 'center',
  },
  amountValue: {
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'right',
  },
  chipsRow: { gap: 8, paddingVertical: 4 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 7 },
  chipLabel: { fontSize: 12 },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -4,
  },
  deleteCategoryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  deleteCategoryLabel: {
    fontWeight: '700',
    fontSize: 14,
  },
  categoryCell: {
    width: '25%',
    paddingHorizontal: 4,
    paddingBottom: 8,
    position: 'relative',
  },
  deleteBadge: {
    position: 'absolute',
    top: 6,
    right: 12,
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryTile: {
    borderWidth: 1,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 4,
    minHeight: 72,
  },
  categoryIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  categoryLabel: {
    fontSize: 11,
    lineHeight: 13,
    textAlign: 'center',
    fontWeight: '600',
  },
  addCategoryRow: { flexDirection: 'row', gap: 8, marginTop: 8, alignItems: 'center' },
  addCategoryInput: { flex: 1, marginBottom: 0 },
  addCategoryButton: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11 },
  dateCompactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  dateChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  dateChipText: {
    fontWeight: '700',
    fontSize: 12,
  },
  datePickerButton: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dateInput: {
    flex: 1,
    fontWeight: '600',
    fontSize: 13,
    paddingVertical: 0,
  },
  calendarOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  calendarCard: {
    borderWidth: 1,
    borderRadius: 20,
    padding: 12,
  },
  calendarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  calendarNavBtn: {
    borderWidth: 1,
    borderRadius: 12,
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calendarMonth: {
    fontWeight: '700',
    textTransform: 'capitalize',
  },
  weekRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
    paddingHorizontal: 2,
  },
  weekLabel: {
    width: '13.5%',
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '600',
  },
  daysGrid: {
    gap: 4,
  },
  weekDaysRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 4,
  },
  dayCell: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  dayCellEmpty: {
    flex: 1,
    paddingVertical: 8,
  },
  dayCellText: {
    fontWeight: '600',
    fontSize: 12,
  },
  keypad: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#94a3b822',
    paddingTop: 10,
    overflow: 'hidden',
  },
  key: {
    width: '31%',
    borderWidth: 1,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  keyLabel: {
    fontSize: 18,
    fontWeight: '700',
  },
  primaryButtonText: {
    color: '#fff',
    fontWeight: '700',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 10,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
  },
  installmentsSection: {
    marginTop: 10,
    marginBottom: 4,
  },
  installmentPreview: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
    marginBottom: 6,
  },
  noteInput: {
    fontSize: 13.5,
    paddingVertical: 9,
  },
});
