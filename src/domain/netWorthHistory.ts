import { isLiabilityKind } from './accounts';
import { FinanceAccount, NetWorthSnapshot, Transaction } from './models';
import type { NetWorthSummary } from './netWorth';
import { balanceEffect } from './syncMerge';

export const MAX_NET_WORTH_SNAPSHOTS = 120;

const SHORT_MONTHS_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const FULL_MONTHS_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const pad2 = (value: number): string => String(value).padStart(2, '0');
const round2 = (value: number): number => Math.round(value * 100) / 100;

const toMonthKey = (year: number, monthIndex: number): string => `${year}-${pad2(monthIndex + 1)}`;

const parseMonthKey = (key: string): { year: number; monthIndex: number } | null => {
  const match = key.match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  if (monthIndex < 0 || monthIndex > 11) return null;
  return { year, monthIndex };
};

const monthKeyFromIsoSafe = (iso: string): string | null => {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return toMonthKey(parsed.getFullYear(), parsed.getMonth());
};

const isFiniteNum = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export const sanitizeNetWorthSnapshot = (raw: unknown): NetWorthSnapshot | null => {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<NetWorthSnapshot>;
  if (typeof item.monthKey !== 'string' || !parseMonthKey(item.monthKey)) return null;
  if (!isFiniteNum(item.assets) || !isFiniteNum(item.liabilities) || !isFiniteNum(item.net)) {
    return null;
  }
  const liquid = isFiniteNum(item.liquid) ? item.liquid : Math.max(0, item.assets);
  const currency =
    typeof item.currency === 'string' && item.currency.trim().length >= 3 && item.currency.trim().length <= 4
      ? item.currency.trim().toUpperCase()
      : 'COP';
  const capturedAt =
    typeof item.capturedAt === 'string' && !Number.isNaN(Date.parse(item.capturedAt))
      ? item.capturedAt
      : new Date().toISOString();

  return {
    monthKey: item.monthKey,
    assets: round2(Math.max(0, item.assets)),
    liabilities: round2(Math.max(0, item.liabilities)),
    liquid: round2(Math.max(0, liquid)),
    net: round2(item.net),
    currency,
    capturedAt,
  };
};

export const shouldUpdateNetWorthSnapshot = (
  existing: NetWorthSnapshot[],
  candidate: NetWorthSnapshot,
): boolean => {
  const prev = existing.find((item) => item.monthKey === candidate.monthKey);
  if (!prev) return true;
  if (prev.currency !== candidate.currency) return true;
  if (Math.abs(prev.net - candidate.net) >= 1) return true;
  if (Math.abs(prev.assets - candidate.assets) >= 1) return true;
  if (Math.abs(prev.liabilities - candidate.liabilities) >= 1) return true;
  if (Math.abs(prev.liquid - candidate.liquid) >= 1) return true;
  return false;
};

export const upsertNetWorthSnapshot = (
  existing: NetWorthSnapshot[],
  next: NetWorthSnapshot,
): NetWorthSnapshot[] => {
  const clean = sanitizeNetWorthSnapshot(next);
  if (!clean) return existing;
  const byKey = new Map<string, NetWorthSnapshot>();
  for (const raw of existing) {
    const valid = sanitizeNetWorthSnapshot(raw);
    if (valid) byKey.set(valid.monthKey, valid);
  }
  byKey.set(clean.monthKey, clean);
  return [...byKey.values()]
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .slice(-MAX_NET_WORTH_SNAPSHOTS);
};

export const mergeNetWorthSnapshots = (
  local: NetWorthSnapshot[],
  remote: NetWorthSnapshot[],
): NetWorthSnapshot[] => {
  const byKey = new Map<string, NetWorthSnapshot>();
  for (const raw of [...remote, ...local]) {
    const valid = sanitizeNetWorthSnapshot(raw);
    if (!valid) continue;
    const prev = byKey.get(valid.monthKey);
    if (!prev || Date.parse(valid.capturedAt) >= Date.parse(prev.capturedAt)) {
      byKey.set(valid.monthKey, valid);
    }
  }
  return [...byKey.values()]
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .slice(-MAX_NET_WORTH_SNAPSHOTS);
};

export interface NetWorthHistoryPoint {
  monthKey: string;
  shortLabel: string;
  fullLabel: string;
  assets: number;
  liabilities: number;
  net: number;
  /** True si el punto se reconstruyó a partir de movimientos porque aún no había snapshot guardado. */
  estimated: boolean;
  /** Variación en monto frente al punto inmediatamente anterior (null en el primer mes de la serie). */
  deltaFromPrev: number | null;
  /** Variación porcentual frente al mes anterior (null si no hay anterior o base 0). */
  deltaFromPrevPct: number | null;
}

export interface NetWorthHistorySeries {
  points: NetWorthHistoryPoint[];
  periodChange: number;
  periodChangePct: number | null;
  minNet: number;
  maxNet: number;
  hasEstimatedPoints: boolean;
  realSnapshotCount: number;
}

export interface BuildNetWorthSeriesInput {
  current: NetWorthSummary;
  currency: string;
  accounts: FinanceAccount[];
  transactions: Transaction[];
  snapshots: NetWorthSnapshot[];
  months?: 6 | 12;
  now?: Date;
}

const buildMonthWindow = (now: Date, count: number): Array<{ year: number; monthIndex: number; key: string }> => {
  const baseYear = now.getFullYear();
  const baseMonth = now.getMonth();
  const out: Array<{ year: number; monthIndex: number; key: string }> = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const total = baseYear * 12 + baseMonth - offset;
    const year = Math.floor(total / 12);
    const monthIndex = ((total % 12) + 12) % 12;
    out.push({ year, monthIndex, key: toMonthKey(year, monthIndex) });
  }
  return out;
};

/**
 * Construye la curva mensual de patrimonio neto (6 o 12 meses).
 * - El mes actual siempre refleja el patrimonio en vivo (`current`).
 * - Los meses con snapshot real guardado en la misma moneda usan ese dato exacto y re-anclan el cálculo.
 * - Los meses previos sin snapshot se reconstruyen hacia atrás revirtiendo el efecto de los movimientos.
 */
export const buildNetWorthSeries = ({
  current,
  currency,
  accounts,
  transactions,
  snapshots,
  months = 6,
  now = new Date(),
}: BuildNetWorthSeriesInput): NetWorthHistorySeries => {
  const window = buildMonthWindow(now, months);
  const windowKeySet = new Set(window.map((item) => item.key));

  const snapshotByMonth = new Map<string, NetWorthSnapshot>();
  for (const raw of snapshots) {
    const valid = sanitizeNetWorthSnapshot(raw);
    if (valid && valid.currency === currency) {
      snapshotByMonth.set(valid.monthKey, valid);
    }
  }

  const includedAccountById = new Map<string, FinanceAccount>();
  const excludedAccountIds = new Set<string>();
  for (const account of accounts) {
    if (account.excludeFromTotal) {
      excludedAccountIds.add(account.id);
    } else {
      includedAccountById.set(account.id, account);
    }
  }

  const monthDeltas = new Map<string, { assets: number; liabilities: number }>();
  for (const item of window) {
    monthDeltas.set(item.key, { assets: 0, liabilities: 0 });
  }

  for (const tx of transactions) {
    if (!Number.isFinite(tx.amount) || tx.amount === 0) continue;
    const mk = monthKeyFromIsoSafe(tx.occurredAt);
    if (!mk || !windowKeySet.has(mk)) continue;
    const bucket = monthDeltas.get(mk);
    if (!bucket) continue;

    const paired = tx.type === 'transfer' || tx.type === 'card_payment';
    if (paired) {
      const sourceAcc = tx.accountId ? includedAccountById.get(tx.accountId) : undefined;
      if (sourceAcc) {
        const eff = balanceEffect(sourceAcc, tx);
        if (isLiabilityKind(sourceAcc.kind)) bucket.liabilities += eff;
        else bucket.assets += eff;
      }
      const destAcc = tx.destinationAccountId ? includedAccountById.get(tx.destinationAccountId) : undefined;
      if (destAcc) {
        const eff = balanceEffect(destAcc, tx);
        if (isLiabilityKind(destAcc.kind)) bucket.liabilities += eff;
        else bucket.assets += eff;
      }
      continue;
    }

    if (tx.accountId) {
      if (excludedAccountIds.has(tx.accountId)) continue;
      const acc = includedAccountById.get(tx.accountId);
      if (acc) {
        const eff = balanceEffect(acc, tx);
        if (isLiabilityKind(acc.kind)) bucket.liabilities += eff;
        else bucket.assets += eff;
      } else {
        bucket.assets += tx.type === 'income' ? tx.amount : -tx.amount;
      }
    } else {
      bucket.assets += tx.type === 'income' ? tx.amount : -tx.amount;
    }
  }

  const rawPoints: Array<{
    monthKey: string;
    shortLabel: string;
    fullLabel: string;
    assets: number;
    liabilities: number;
    net: number;
    estimated: boolean;
  }> = new Array(window.length);

  let runAssets = round2(Math.max(0, current.assets));
  let runLiabilities = round2(Math.max(0, current.liabilities));
  let runNet = round2(current.net);

  for (let i = window.length - 1; i >= 0; i -= 1) {
    const slot = window[i];
    const shortLabel = SHORT_MONTHS_ES[slot.monthIndex];
    const fullLabel = `${FULL_MONTHS_ES[slot.monthIndex]} ${slot.year}`;

    if (i === window.length - 1) {
      rawPoints[i] = {
        monthKey: slot.key,
        shortLabel,
        fullLabel,
        assets: runAssets,
        liabilities: runLiabilities,
        net: runNet,
        estimated: false,
      };
      continue;
    }

    const saved = snapshotByMonth.get(slot.key);
    if (saved) {
      runAssets = saved.assets;
      runLiabilities = saved.liabilities;
      runNet = saved.net;
      rawPoints[i] = {
        monthKey: slot.key,
        shortLabel,
        fullLabel,
        assets: saved.assets,
        liabilities: saved.liabilities,
        net: saved.net,
        estimated: false,
      };
      continue;
    }

    // Reconstruimos el cierre de slot[i] revirtiendo los movimientos ocurridos en slot[i + 1].
    const nextSlotKey = window[i + 1].key;
    const nextDelta = monthDeltas.get(nextSlotKey) ?? { assets: 0, liabilities: 0 };
    const nextNetDelta = nextDelta.assets - nextDelta.liabilities;

    const prevAssets = round2(Math.max(0, runAssets - nextDelta.assets));
    const prevLiabilities = round2(Math.max(0, runLiabilities - nextDelta.liabilities));
    const prevNet = round2(runNet - nextNetDelta);

    runAssets = prevAssets;
    runLiabilities = prevLiabilities;
    runNet = prevNet;

    rawPoints[i] = {
      monthKey: slot.key,
      shortLabel,
      fullLabel,
      assets: prevAssets,
      liabilities: prevLiabilities,
      net: prevNet,
      estimated: true,
    };
  }

  const points: NetWorthHistoryPoint[] = rawPoints.map((point, index) => {
    if (index === 0) {
      return {
        ...point,
        deltaFromPrev: null,
        deltaFromPrevPct: null,
      };
    }
    const prev = rawPoints[index - 1];
    const deltaFromPrev = round2(point.net - prev.net);
    const deltaFromPrevPct =
      Math.abs(prev.net) >= 1 ? round2((deltaFromPrev / Math.abs(prev.net)) * 100) : null;
    return {
      ...point,
      deltaFromPrev,
      deltaFromPrevPct,
    };
  });

  const first = points[0];
  const last = points[points.length - 1];
  const periodChange = round2(last.net - first.net);
  const periodChangePct =
    Math.abs(first.net) >= 1 ? round2((periodChange / Math.abs(first.net)) * 100) : null;

  const nets = points.map((p) => p.net);
  const minNet = Math.min(...nets);
  const maxNet = Math.max(...nets);
  const hasEstimatedPoints = points.some((p) => p.estimated);
  const realSnapshotCount = points.filter((p) => !p.estimated).length;

  return {
    points,
    periodChange,
    periodChangePct,
    minNet,
    maxNet,
    hasEstimatedPoints,
    realSnapshotCount,
  };
};
