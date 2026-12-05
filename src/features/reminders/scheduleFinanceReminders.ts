import { Platform } from 'react-native';
import { formatMoney } from '../../core/utils/format';
import { cardDebt } from '../../domain/cardLedger';
import { FinanceAccount, PaymentCard, SavingsGoal } from '../../domain/models';

const CHANNEL_ID = 'finance-reminders';
const PREFIX = 'fin-';

type NotificationsModule = typeof import('expo-notifications');

let notifications: NotificationsModule | null | undefined;
let handlerReady = false;

const getNotifications = (): NotificationsModule | null => {
  if (notifications !== undefined) return notifications;
  try {
    const loaded = require('expo-notifications') as NotificationsModule;
    if (!handlerReady) {
      loaded.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: false,
          shouldSetBadge: false,
        }),
      });
      handlerReady = true;
    }
    notifications = loaded;
    return loaded;
  } catch {
    notifications = null;
    return null;
  }
};

const ensureChannel = async (api: NotificationsModule) => {
  if (Platform.OS !== 'android') return;
  await api.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Recordatorios',
    importance: api.AndroidImportance.HIGH,
    lockscreenVisibility: api.AndroidNotificationVisibility.PUBLIC,
    vibrationPattern: [0, 180],
  });
};

export const requestReminderPermission = async (): Promise<boolean> => {
  if (Platform.OS === 'web') return false;
  const api = getNotifications();
  if (!api) return false;
  const current = await api.getPermissionsAsync();
  if (current.granted) return true;
  const next = await api.requestPermissionsAsync();
  return next.granted;
};

const cancelOurs = async (api: NotificationsModule) => {
  const scheduled = await api.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((item) => item.identifier.startsWith(PREFIX))
      .map((item) => api.cancelScheduledNotificationAsync(item.identifier)),
  );
};

const scheduleMonthly = async (
  api: NotificationsModule,
  identifier: string,
  day: number,
  title: string,
  body: string,
) => {
  if (day < 1 || day > 31) return;
  await api.scheduleNotificationAsync({
    identifier,
    content: {
      title,
      body,
      sound: false,
    },
    trigger: {
      type: api.SchedulableTriggerInputTypes.MONTHLY,
      channelId: CHANNEL_ID,
      day,
      hour: 9,
      minute: 0,
    },
  });
};

/**
 * Programa avisos del sistema para corte, pago y meta.
 * Se reescriben al abrir la app para que el texto lleve la deuda o el faltante de ese momento.
 */
export const refreshFinanceReminders = async (input: {
  enabled: boolean;
  currency: string;
  cards: PaymentCard[];
  accounts: FinanceAccount[];
  goals: SavingsGoal[];
}): Promise<void> => {
  if (Platform.OS === 'web') return;
  const api = getNotifications();
  if (!api) return;
  await cancelOurs(api);
  if (!input.enabled) return;
  const allowed = await requestReminderPermission();
  if (!allowed) return;
  await ensureChannel(api);

  for (const card of input.cards) {
    if (card.cardType !== 'credit') continue;
    if (typeof card.statementDay === 'number') {
      await scheduleMonthly(
        api,
        `${PREFIX}statement-${card.id}`,
        card.statementDay,
        `Corte de ${card.alias}`,
        'Hoy corta esta tarjeta. Las compras nuevas entran al siguiente periodo.',
      );
    }
    if (typeof card.dueDay === 'number') {
      const debt = cardDebt(card, input.accounts);
      if (debt > 0) {
        await scheduleMonthly(
          api,
          `${PREFIX}due-${card.id}`,
          card.dueDay,
          `Pago de ${card.alias}`,
          `Hoy se paga. La deuda es ${formatMoney(debt, input.currency)}.`,
        );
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
    await scheduleMonthly(
      api,
      `${PREFIX}goal-${goal.id}`,
      1,
      goal.title,
      `Este mes faltan ${formatMoney(remaining, input.currency)}.${contribution}`,
    );
  }
};
