import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { Budget, FinanceAccount, PaymentCard, SavingsGoal, Transaction } from '../../domain/models';
import {
  buildScheduledReminderPlan,
  detectBudgetThresholdAlerts,
  REMINDER_PREFIX,
  type ScheduledReminderItem,
} from '../../domain/reminderSchedule';

const CHANNEL_ID = 'finance-reminders';
const BUDGET_ALERTS_STORAGE_KEY = 'expenseapp.budgetAlertsSent.v1';

let handlerConfigured = false;
let scheduleChain: Promise<void> = Promise.resolve();
let lastAppliedFingerprint: string | null = null;
let budgetCheckInFlight = false;

export type ReminderPermissionState = 'granted' | 'denied' | 'undetermined' | 'unavailable';

const ensureHandler = (): void => {
  if (handlerConfigured || Platform.OS === 'web') return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
  handlerConfigured = true;
};

const ensureChannel = async (): Promise<void> => {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Recordatorios financieros',
    description: 'Pagos de tarjetas, gastos fijos, presupuestos y metas',
    importance: Notifications.AndroidImportance.HIGH,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    vibrationPattern: [0, 200, 100, 200],
  });
};

export const getReminderPermissionStatus = async (): Promise<ReminderPermissionState> => {
  if (Platform.OS === 'web') return 'unavailable';
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return 'granted';
    if (current.canAskAgain === false || current.status === 'denied') return 'denied';
    return 'undetermined';
  } catch {
    return 'unavailable';
  }
};

export const requestReminderPermission = async (): Promise<boolean> => {
  if (Platform.OS === 'web') return false;
  ensureHandler();
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const next = await Notifications.requestPermissionsAsync();
  return next.granted;
};

const cancelOurs = async (): Promise<void> => {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((item) => item.identifier.startsWith(REMINDER_PREFIX))
      .map((item) => Notifications.cancelScheduledNotificationAsync(item.identifier)),
  );
};

const scheduleExactDate = async (entry: ScheduledReminderItem): Promise<void> => {
  if (entry.fireAt.getTime() <= Date.now()) return;
  await Notifications.scheduleNotificationAsync({
    identifier: entry.identifier,
    content: {
      title: entry.title,
      body: entry.body,
      sound: 'default',
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: entry.fireAt,
      channelId: CHANNEL_ID,
    },
  });
};

export interface ReminderRefreshInput {
  enabled: boolean;
  currency: string;
  cards: PaymentCard[];
  accounts: FinanceAccount[];
  goals: SavingsGoal[];
  transactions: Transaction[];
  budgets?: Budget[];
}

/**
 * Serializa cancelación + reprogramación de recordatorios con fechas exactas y
 * omite llamadas a AlarmManager cuando el plan efectivo no ha cambiado.
 */
export const refreshFinanceReminders = (input: ReminderRefreshInput): Promise<void> => {
  if (Platform.OS === 'web') return Promise.resolve();
  const plan = buildScheduledReminderPlan(input);
  const fingerprint = JSON.stringify({
    enabled: input.enabled,
    plan: plan.map((item) => ({
      id: item.identifier,
      at: item.fireAt.getTime(),
      title: item.title,
      body: item.body,
    })),
  });
  if (fingerprint === lastAppliedFingerprint) return Promise.resolve();

  const run = scheduleChain.then(async () => {
    if (fingerprint === lastAppliedFingerprint) return;
    ensureHandler();
    await cancelOurs();
    if (!input.enabled || plan.length === 0) {
      lastAppliedFingerprint = fingerprint;
      return;
    }
    const allowed = await requestReminderPermission();
    if (!allowed) return;
    await ensureChannel();
    for (const entry of plan) {
      await scheduleExactDate(entry);
    }
    lastAppliedFingerprint = fingerprint;
  });

  scheduleChain = run.catch(() => undefined);
  return run;
};

/**
 * Dispara una notificación local (máximo 1 vez al mes por categoría/umbral)
 * cuando un presupuesto cruza el 80 % o el 100 %.
 */
export const checkAndNotifyBudgetAlerts = async (input: {
  enabled: boolean;
  budgets: Budget[];
  transactions: Transaction[];
  currency: string;
}): Promise<void> => {
  if (Platform.OS === 'web' || !input.enabled || input.budgets.length === 0 || budgetCheckInFlight) {
    return;
  }
  budgetCheckInFlight = true;
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return;

    const now = new Date();
    const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}:`;
    const raw = await AsyncStorage.getItem(BUDGET_ALERTS_STORAGE_KEY).catch(() => null);
    let storedKeys: string[] = [];
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          storedKeys = parsed.filter(
            (key): key is string => typeof key === 'string' && key.startsWith(currentMonthPrefix),
          );
        }
      } catch {
        storedKeys = [];
      }
    }

    const notifiedSet = new Set(storedKeys);
    const alerts = detectBudgetThresholdAlerts(
      input.budgets,
      input.transactions,
      input.currency,
      notifiedSet,
      now,
    );
    if (alerts.length === 0) return;

    ensureHandler();
    await ensureChannel();
    for (const alert of alerts) {
      await Notifications.scheduleNotificationAsync({
        identifier: `${REMINDER_PREFIX}budget-${alert.dedupKey}`,
        content: {
          title: alert.title,
          body: alert.body,
          sound: 'default',
        },
        trigger:
          Platform.OS === 'android'
            ? {
                type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
                seconds: 1,
                channelId: CHANNEL_ID,
              }
            : null,
      });
      notifiedSet.add(alert.dedupKey);
    }

    await AsyncStorage.setItem(BUDGET_ALERTS_STORAGE_KEY, JSON.stringify([...notifiedSet])).catch(
      () => undefined,
    );
  } finally {
    budgetCheckInFlight = false;
  }
};

/** Envía una notificación local de prueba para verificar permisos y canal Android al instante. */
export const sendTestReminderNotification = async (): Promise<boolean> => {
  if (Platform.OS === 'web') return false;
  const allowed = await requestReminderPermission();
  if (!allowed) return false;
  ensureHandler();
  await ensureChannel();
  await Notifications.scheduleNotificationAsync({
    identifier: `${REMINDER_PREFIX}test-${Date.now()}`,
    content: {
      title: 'Recordatorios activos',
      body: 'Te avisaremos 2 días antes del pago de tarjetas, 1 día antes de gastos fijos y al cruzar tus presupuestos.',
      sound: 'default',
    },
    trigger:
      Platform.OS === 'android'
        ? {
            type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
            seconds: 1,
            channelId: CHANNEL_ID,
          }
        : null,
  });
  return true;
};
