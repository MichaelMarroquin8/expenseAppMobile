import { Platform } from 'react-native';
import { formatMoney, monthKey, monthKeyFromIso } from '../../core/utils/format';
import { isBalanceAdjustment } from '../../domain/accounts';
import type { SmsDetection, Transaction } from '../../domain/models';
import { resolveNativeModule } from '../sms/nativeModule';

export interface WidgetSummaryPayload {
  monthLabel: string;
  monthExpense: string;
  todayExpense: string;
  monthIncome: string;
  monthNet: string;
  netPositive: boolean;
  pendingCount: number;
  hidden?: boolean;
}

interface WidgetBridgeNativeModule {
  updateSummary: (params: WidgetSummaryPayload) => Promise<boolean>;
}

const NATIVE_MODULE = resolveNativeModule<WidgetBridgeNativeModule>('WidgetBridge');

const MONTH_NAME_FORMATTER = new Intl.DateTimeFormat('es-CO', { month: 'long' });

const localDayKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const capitalize = (value: string): string =>
  value.length === 0 ? value : value.charAt(0).toUpperCase() + value.slice(1);

export const isAndroidWidgetAvailable = (): boolean =>
  Platform.OS === 'android' && Boolean(NATIVE_MODULE?.updateSummary);

export const buildWidgetSummary = (input: {
  transactions: Transaction[];
  smsDetections: SmsDetection[];
  currency: string;
  hidden?: boolean;
  now?: Date;
}): WidgetSummaryPayload => {
  const now = input.now ?? new Date();
  const currentMonth = monthKey(now);
  const todayKey = localDayKey(now);

  let monthExpense = 0;
  let todayExpense = 0;
  let monthIncome = 0;

  for (const tx of input.transactions) {
    if (isBalanceAdjustment(tx)) continue;
    if (monthKeyFromIso(tx.occurredAt) !== currentMonth) continue;
    if (tx.type === 'expense') {
      monthExpense += tx.amount;
      const parsed = new Date(tx.occurredAt);
      if (!Number.isNaN(parsed.getTime()) && localDayKey(parsed) === todayKey) {
        todayExpense += tx.amount;
      }
    } else if (tx.type === 'income') {
      monthIncome += tx.amount;
    }
  }

  let pendingCount = 0;
  for (const det of input.smsDetections) {
    if (
      det.status === 'pending' &&
      !det.duplicate &&
      typeof det.amount === 'number' &&
      det.amount > 0
    ) {
      pendingCount += 1;
    }
  }

  const net = monthIncome - monthExpense;
  const payload: WidgetSummaryPayload = {
    monthLabel: capitalize(MONTH_NAME_FORMATTER.format(now)),
    monthExpense: formatMoney(monthExpense, input.currency),
    todayExpense: formatMoney(todayExpense, input.currency),
    monthIncome: formatMoney(monthIncome, input.currency),
    monthNet: formatMoney(net, input.currency),
    netPositive: net >= 0,
    pendingCount,
  };

  if (typeof input.hidden === 'boolean') {
    payload.hidden = input.hidden;
  }

  return payload;
};

let lastFingerprint: string | null = null;

export const syncAndroidWidget = async (payload: WidgetSummaryPayload): Promise<void> => {
  if (!isAndroidWidgetAvailable() || !NATIVE_MODULE) return;
  const fingerprint = JSON.stringify(payload);
  if (fingerprint === lastFingerprint) return;
  await NATIVE_MODULE.updateSummary(payload);
  lastFingerprint = fingerprint;
};
