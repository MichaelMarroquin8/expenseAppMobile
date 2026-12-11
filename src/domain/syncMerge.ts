import { clampAccountBalance, isInvestmentKind, isReceivableKind, isLiabilityKind } from './accounts';
import {
  Budget,
  FinanceAccount,
  MerchantRule,
  ReceivableDebt,
  SmsDetection,
  Transaction,
  TransactionTombstone,
} from './models';
import { mergeMerchantRules } from './merchantRules';

const TOMBSTONE_LIMIT = 400;
const TOMBSTONE_TTL_MS = 180 * 24 * 60 * 60 * 1000;

const timeOf = (iso?: string): number => {
  if (!iso) return 0;
  const time = Date.parse(iso);
  return Number.isFinite(time) ? time : 0;
};

/**
 * El ojo de ocultar saldos. Gana el lado con `updatedAt` más nuevo.
 * Si ninguno tiene marca, se queda el valor del teléfono: la nube guardaba "oculto"
 * y lo volvía a aplicar encima de un ojo que el usuario había dejado abierto.
 */
export const mergeBalancesHidden = (
  localHidden: boolean,
  localUpdatedAt: string | undefined,
  cloudHidden: boolean | undefined,
  cloudUpdatedAt: string | undefined,
): { hidden: boolean; updatedAt?: string } => {
  const remoteHidden = typeof cloudHidden === 'boolean' ? cloudHidden : localHidden;
  const localTime = timeOf(localUpdatedAt);
  const cloudTime = timeOf(cloudUpdatedAt);
  if (localTime === 0 && cloudTime === 0) return { hidden: localHidden };
  if (localTime >= cloudTime) return { hidden: localHidden, updatedAt: localUpdatedAt };
  return { hidden: remoteHidden, updatedAt: cloudUpdatedAt };
};

export const sanitizeTombstone = (raw: unknown): TransactionTombstone | null => {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<TransactionTombstone>;
  if (typeof item.id !== 'string' || !item.id || item.id.includes('/')) return null;
  if (typeof item.deletedAt !== 'string' || !Number.isFinite(Date.parse(item.deletedAt))) return null;
  return { id: item.id, deletedAt: item.deletedAt };
};

const freshTombstones = (tombstones: TransactionTombstone[], now = Date.now()): TransactionTombstone[] => {
  const byId = new Map<string, TransactionTombstone>();
  for (const raw of tombstones) {
    const tombstone = sanitizeTombstone(raw);
    if (!tombstone) continue;
    if (now - timeOf(tombstone.deletedAt) > TOMBSTONE_TTL_MS) continue;
    const previous = byId.get(tombstone.id);
    if (!previous || timeOf(tombstone.deletedAt) > timeOf(previous.deletedAt)) {
      byId.set(tombstone.id, tombstone);
    }
  }
  return [...byId.values()]
    .sort((left, right) => timeOf(right.deletedAt) - timeOf(left.deletedAt))
    .slice(0, TOMBSTONE_LIMIT);
};

const pickNewer = <T extends { updatedAt?: string }>(local?: T, remote?: T): T | undefined => {
  if (!local) return remote;
  if (!remote) return local;
  const localTime = timeOf(local.updatedAt);
  const remoteTime = timeOf(remote.updatedAt);
  if (localTime === remoteTime) return remoteTime === 0 ? remote : local;
  return localTime > remoteTime ? local : remote;
};

/**
 * Une préstamos del mismo id. Gana la copia con `updatedAt` más nuevo, incluidos sus abonos.
 * Si ninguna tiene marca, se queda la del teléfono: la nube guardaba el monto y los abonos viejos.
 */
export const mergeReceivables = (
  cloudList: ReceivableDebt[] | undefined,
  localList: ReceivableDebt[],
): ReceivableDebt[] => {
  const cloudById = new Map<string, ReceivableDebt>();
  const localById = new Map<string, ReceivableDebt>();
  for (const item of Array.isArray(cloudList) ? cloudList : []) {
    if (item && typeof item.id === 'string') cloudById.set(item.id, item);
  }
  for (const item of localList) {
    if (item && typeof item.id === 'string') localById.set(item.id, item);
  }
  const merged: ReceivableDebt[] = [];
  for (const id of new Set([...localById.keys(), ...cloudById.keys()])) {
    const local = localById.get(id);
    const cloud = cloudById.get(id);
    if (!local || !cloud) {
      const only = local ?? cloud;
      if (only) merged.push(only);
      continue;
    }
    merged.push(timeOf(cloud.updatedAt) > timeOf(local.updatedAt) ? cloud : local);
  }
  return merged;
};

/**
 * Une presupuestos del mismo id entre el teléfono y la nube.
 * El id es estable por mes y categoría, así que una edición local debe ganar si su `updatedAt` es más nuevo.
 * Sin marca de tiempo en ninguno de los dos, se conserva la nube.
 */
export const mergeBudgets = (cloudList: Budget[] | undefined, localList: Budget[]): Budget[] => {
  const cloudById = new Map<string, Budget>();
  const localById = new Map<string, Budget>();
  for (const item of Array.isArray(cloudList) ? cloudList : []) {
    if (item && typeof item.id === 'string') cloudById.set(item.id, item);
  }
  for (const item of localList) {
    if (item && typeof item.id === 'string') localById.set(item.id, item);
  }
  const merged: Budget[] = [];
  for (const id of new Set([...cloudById.keys(), ...localById.keys()])) {
    const chosen = pickNewer(localById.get(id), cloudById.get(id));
    if (chosen) merged.push(chosen);
  }
  return merged;
};

/**
 * Une los movimientos de los dos teléfonos.
 * Un id que solo existe en uno se conserva. Si los dos editaron el mismo, gana el `updatedAt` más nuevo.
 * Un borrado con fecha posterior a esa edición sí lo elimina, y queda anotado para que el otro no lo suba de nuevo.
 */
export const mergeTransactionSets = (
  local: Transaction[],
  remote: Transaction[],
  tombstones: TransactionTombstone[],
): { transactions: Transaction[]; tombstones: TransactionTombstone[] } => {
  const tombstoneById = new Map(freshTombstones(tombstones).map((item) => [item.id, item]));
  const localById = new Map(local.filter((item) => item && typeof item.id === 'string').map((item) => [item.id, item]));
  const remoteById = new Map(
    remote.filter((item) => item && typeof item.id === 'string').map((item) => [item.id, item]),
  );
  const ids = new Set([...localById.keys(), ...remoteById.keys()]);
  const transactions: Transaction[] = [];

  for (const id of ids) {
    const chosen = pickNewer(localById.get(id), remoteById.get(id));
    const tombstone = tombstoneById.get(id);
    if (!chosen) continue;
    if (tombstone && timeOf(tombstone.deletedAt) >= timeOf(chosen.updatedAt)) continue;
    if (tombstone) tombstoneById.delete(id);
    transactions.push(chosen);
  }

  transactions.sort((left, right) => timeOf(right.occurredAt) - timeOf(left.occurredAt));
  return {
    transactions,
    tombstones: [...tombstoneById.values()]
      .sort((left, right) => timeOf(right.deletedAt) - timeOf(left.deletedAt))
      .slice(0, TOMBSTONE_LIMIT),
  };
};

/** Efecto de un movimiento sobre el saldo de una cuenta. El pasivo sube con el gasto y baja con el pago. */
export const balanceEffect = (account: FinanceAccount, transaction: Transaction): number => {
  const amount = transaction.amount;
  if (!Number.isFinite(amount)) return 0;
  const paired = transaction.type === 'transfer' || transaction.type === 'card_payment';
  if (paired) {
    if (transaction.accountId === account.id) return isLiabilityKind(account.kind) ? amount : -amount;
    if (transaction.destinationAccountId === account.id) return isLiabilityKind(account.kind) ? -amount : amount;
    return 0;
  }
  if (transaction.accountId !== account.id) return 0;
  if (isLiabilityKind(account.kind)) return transaction.type === 'expense' ? amount : -amount;
  return transaction.type === 'expense' ? -amount : amount;
};

const effectSum = (account: FinanceAccount, transactions: Transaction[]): number =>
  transactions.reduce((sum, transaction) => sum + balanceEffect(account, transaction), 0);

const withMovementDelta = (
  account: FinanceAccount,
  baseBalance: number,
  baseTransactions: Transaction[],
  mergedTransactions: Transaction[],
): FinanceAccount => {
  if (isInvestmentKind(account.kind) || isReceivableKind(account.kind)) return account;
  const delta = effectSum(account, mergedTransactions) - effectSum(account, baseTransactions);
  if (delta === 0) return account;
  return {
    ...account,
    balance: clampAccountBalance(account, baseBalance + delta),
  };
};

export type EntityTombstoneKind = 'acc' | 'card' | 'budget' | 'goal' | 'debt' | 'holding' | 'sms';

export const entityTombstoneId = (kind: EntityTombstoneKind, id: string): string => `${kind}:${id}`;

export const isDeletedByTombstone = (
  tombstones: TransactionTombstone[],
  kind: EntityTombstoneKind,
  id: string,
  updatedAt?: string,
): boolean => {
  const key = entityTombstoneId(kind, id);
  const match = tombstones.find((item) => item.id === key);
  if (!match) return false;
  return timeOf(match.deletedAt) >= timeOf(updatedAt);
};

export const filterOutDeletedEntities = <T extends { id: string; updatedAt?: string }>(
  items: T[],
  kind: EntityTombstoneKind,
  tombstones: TransactionTombstone[],
): T[] => {
  if (tombstones.length === 0) return items;
  const byId = new Map<string, TransactionTombstone>();
  const prefix = `${kind}:`;
  for (const item of tombstones) {
    if (item.id.startsWith(prefix)) byId.set(item.id, item);
  }
  if (byId.size === 0) return items;
  return items.filter((entity) => {
    const tomb = byId.get(`${prefix}${entity.id}`);
    if (!tomb) return true;
    return timeOf(tomb.deletedAt) < timeOf(entity.updatedAt);
  });
};

/**
 * Fusiona detecciones SMS/Wallet entre la nube y el teléfono sin resucitar descartados ni aceptados:
 * - Un tombstone `sms:<id>` fuerza `discarded`.
 * - `accepted` y `discarded` siempre ganan sobre `pending`.
 * - Si ambos están resueltos con distinto estado, gana el `resolvedAt` más reciente (empate: local).
 * - Si ambos siguen `pending`, gana local para preservar ediciones de categoría/cuenta/cuotas.
 */
export const mergeSmsDetections = (
  cloudList: SmsDetection[] | undefined,
  localList: SmsDetection[],
  tombstones: TransactionTombstone[] = [],
): SmsDetection[] => {
  const safeCloud = Array.isArray(cloudList) ? cloudList : [];
  const cloudById = new Map<string, SmsDetection>();
  const localById = new Map<string, SmsDetection>();
  for (const item of safeCloud) {
    if (item && typeof item.id === 'string') cloudById.set(item.id, item);
  }
  for (const item of localList) {
    if (item && typeof item.id === 'string') localById.set(item.id, item);
  }
  const tombById = new Map<string, TransactionTombstone>();
  for (const tomb of tombstones) {
    if (tomb.id.startsWith('sms:')) {
      tombById.set(tomb.id.slice(4), tomb);
    }
  }

  const ids = new Set([...cloudById.keys(), ...localById.keys()]);
  const merged: SmsDetection[] = [];

  for (const id of ids) {
    const cloud = cloudById.get(id);
    const local = localById.get(id);
    const tomb = tombById.get(id);

    let chosen: SmsDetection;
    if (cloud && local) {
      const cloudResolved = cloud.status !== 'pending';
      const localResolved = local.status !== 'pending';
      if (localResolved && !cloudResolved) {
        chosen = local;
      } else if (cloudResolved && !localResolved) {
        chosen = cloud;
      } else if (localResolved && cloudResolved) {
        if (local.status === cloud.status) {
          chosen = timeOf(cloud.resolvedAt) > timeOf(local.resolvedAt) ? cloud : local;
        } else {
          chosen = timeOf(cloud.resolvedAt) > timeOf(local.resolvedAt) ? cloud : local;
        }
      } else {
        chosen = local;
      }
    } else {
      chosen = (local ?? cloud)!;
    }

    if (tomb && chosen.status !== 'accepted') {
      chosen = {
        ...chosen,
        status: 'discarded',
        duplicate: false,
        resolvedAt: chosen.resolvedAt ?? tomb.deletedAt,
      };
    }

    merged.push(chosen);
  }

  return merged;
};

/**
 * El saldo parte del teléfono que editó la cuenta más tarde y luego suma los movimientos que el otro tenía y este no.
 * Inversiones y cuentas por cobrar no se recalculan aquí: su saldo sale de acciones o de deudas.
 * Respeta tombstones `acc:<id>` para que una cuenta borrada no resucite desde la nube.
 */
export const mergeAccountBalances = (
  localAccounts: FinanceAccount[],
  remoteAccounts: FinanceAccount[],
  localTransactions: Transaction[],
  remoteTransactions: Transaction[],
  mergedTransactions: Transaction[],
  tombstones: TransactionTombstone[] = [],
): FinanceAccount[] => {
  const localById = new Map(localAccounts.map((account) => [account.id, account]));
  const remoteById = new Map(remoteAccounts.map((account) => [account.id, account]));
  const ids = [
    ...localAccounts.map((account) => account.id),
    ...remoteAccounts.map((account) => account.id).filter((id) => !localById.has(id)),
  ];
  const merged: FinanceAccount[] = [];
  for (const id of ids) {
    const local = localById.get(id);
    const remote = remoteById.get(id);
    const latestUpdatedAt =
      timeOf(remote?.updatedAt) > timeOf(local?.updatedAt) ? remote?.updatedAt : local?.updatedAt;
    if (isDeletedByTombstone(tombstones, 'acc', id, latestUpdatedAt)) {
      continue;
    }
    if (local && !remote) {
      merged.push(withMovementDelta(local, local.balance, localTransactions, mergedTransactions));
      continue;
    }
    if (remote && !local) {
      merged.push(withMovementDelta(remote, remote.balance, remoteTransactions, mergedTransactions));
      continue;
    }
    if (!local || !remote) continue;
    const useRemote = timeOf(remote.updatedAt) > timeOf(local.updatedAt);
    const chosen = useRemote ? remote : local;
    const baseTransactions = useRemote ? remoteTransactions : localTransactions;
    merged.push(withMovementDelta(chosen, chosen.balance, baseTransactions, mergedTransactions));
  }
  return merged;
};

export const reconcileSharedLedger = (input: {
  localTransactions: Transaction[];
  remoteTransactions: Transaction[];
  localTombstones: TransactionTombstone[];
  remoteTombstones: TransactionTombstone[];
  localAccounts: FinanceAccount[];
  remoteAccounts: FinanceAccount[] | null;
  localRules: MerchantRule[];
  remoteRules: MerchantRule[];
}): {
  transactions: Transaction[];
  transactionTombstones: TransactionTombstone[];
  accounts: FinanceAccount[];
  merchantRules: MerchantRule[];
} => {
  const merged = mergeTransactionSets(input.localTransactions, input.remoteTransactions, [
    ...input.localTombstones,
    ...input.remoteTombstones,
  ]);
  return {
    transactions: merged.transactions,
    transactionTombstones: merged.tombstones,
    accounts: input.remoteAccounts
      ? mergeAccountBalances(
          input.localAccounts,
          input.remoteAccounts,
          input.localTransactions,
          input.remoteTransactions,
          merged.transactions,
          merged.tombstones,
        )
      : filterOutDeletedEntities(input.localAccounts, 'acc', merged.tombstones),
    merchantRules: mergeMerchantRules(input.localRules, input.remoteRules),
  };
};
