import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { formatMoney } from '../../core/utils/format';
import { cardDebt } from '../../domain/cardLedger';
import type { FinanceAccount, PaymentCard, SavingsGoal } from '../../domain/models';

const CHANNEL_ID = 'finance-reminders';
const PREFIX = 'fin-';

let handlerConfigured = false;
let scheduleChain: Promise<void> = Promise.resolve();
let lastAppliedFingerprint: string | null = null;

interface ReminderEntry {
  identifier: string;
  day: number;
  title: string;
  body: string;
}

const ensureHandler = (): void => {
  if (handlerConfigured || Platform.OS === 'web') return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
  handlerConfigured = true;
};

const ensureChannel = async (): Promise<void> => {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Recordatorios',
    importance: Notifications.AndroidImportance.HIGH,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    vibrationPattern: [0, 180],
  });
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
      .filter((item) => item.identifier.startsWith(PREFIX))
      .map((item) => Notifications.cancelScheduledNotificationAsync(item.identifier)),
  );
};

const scheduleMonthly = async (entry: ReminderEntry): Promise<void> => {
  if (entry.day < 1 || entry.day > 31) return;
  await Notifications.scheduleNotificationAsync({
    identifier: entry.identifier,
    content: {
      title: entry.title,
      body: entry.body,
      sound: false,
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.MONTHLY,
      channelId: CHANNEL_ID,
      day: entry.day,
      hour: 9,
      minute: 0,
    },
  });
};

export interface ReminderRefreshInput {
  enabled: boolean;
  currency: string;
  cards: PaymentCard[];
  accounts: FinanceAccount[];
  goals: SavingsGoal[];
}

const buildReminderPlan = (input: ReminderRefreshInput): ReminderEntry[] => {
  if (!input.enabled) return [];
  const entries: ReminderEntry[] = [];

  for (const card of input.cards) {
    if (card.cardType !== 'credit') continue;
    if (typeof card.statementDay === 'number') {
      entries.push({
        identifier: `${PREFIX}statement-${card.id}`,
        day: card.statementDay,
        title: `Corte de ${card.alias}`,
        body: 'Hoy corta esta tarjeta. Las compras nuevas entran al siguiente periodo.',
      });
    }
    if (typeof card.dueDay === 'number') {
      const debt = cardDebt(card, input.accounts);
      if (debt > 0) {
        entries.push({
          identifier: `${PREFIX}due-${card.id}`,
          day: card.dueDay,
          title: `Pago de ${card.alias}`,
          body: `Hoy se paga. La deuda es ${formatMoney(debt, input.currency)}.`,
        });
      }
    }
  }

  for (const goal of input.goals) {
    if (goal.currentAmount >= goal.targetAmount) continue;
    const remaining = Math.max(goal.targetAmount - goal.currentAmount, 0);
    const contribution =
      typeof goal.autoContribution === 'number' && goal.autoContribution > 0
        ? ` El aporte del mes es ${formatMoney(goal.autoContribution, input.currency)}.`
        : '';
    entries.push({
      identifier: `${PREFIX}goal-${goal.id}`,
      day: 1,
      title: goal.title,
      body: `Este mes faltan ${formatMoney(remaining, input.currency)}.${contribution}`,
    });
  }

  return entries;
};

/**
 * Serializa cancelación + reprogramación de recordatorios y omite llamadas a AlarmManager
 * cuando el plan efectivo no ha cambiado.
 */
export const refreshFinanceReminders = (input: ReminderRefreshInput): Promise<void> => {
  if (Platform.OS === 'web') return Promise.resolve();
  const plan = buildReminderPlan(input);
  const fingerprint = JSON.stringify({ enabled: input.enabled, plan });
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
      await scheduleMonthly(entry);
    }
    lastAppliedFingerprint = fingerprint;
  });

  scheduleChain = run.catch(() => undefined);
  return run;
};
