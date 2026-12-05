import { clampAccountBalance, isInvestmentKind, isReceivableKind, isLiabilityKind } from './accounts';
import { FinanceAccount, MerchantRule, Transaction, TransactionTombstone } from './models';
import { mergeMerchantRules } from './merchantRules';

const TOMBSTONE_LIMIT = 400;
const TOMBSTONE_TTL_MS = 180 * 24 * 60 * 60 * 1000;

const timeOf = (iso?: string): number => {
  if (!iso) return 0;
  const time = Date.parse(iso);
  return Number.isFinite(time) ? time : 0;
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

const pickNewer = (local?: Transaction, remote?: Transaction): Transaction | undefined => {
  if (!local) return remote;
  if (!remote) return local;
  const localTime = timeOf(local.updatedAt);
  const remoteTime = timeOf(remote.updatedAt);
  if (localTime === remoteTime) return remoteTime === 0 ? remote : localTime >= remoteTime ? local : remote;
  return localTime > remoteTime ? local : remote;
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

/**
 * El saldo parte del teléfono que editó la cuenta más tarde y luego suma los movimientos que el otro tenía y este no.
 * Inversiones y cuentas por cobrar no se recalculan aquí: su saldo sale de acciones o de deudas.
 */
export const mergeAccountBalances = (
  localAccounts: FinanceAccount[],
  remoteAccounts: FinanceAccount[],
  localTransactions: Transaction[],
  remoteTransactions: Transaction[],
  mergedTransactions: Transaction[],
): FinanceAccount[] => {
  const localById = new Map(localAccounts.map((account) => [account.id, account]));
  const remoteById = new Map(remoteAccounts.map((account) => [account.id, account]));
  const ids = [
    ...localAccounts.map((account) => account.id),
    ...remoteAccounts.map((account) => account.id).filter((id) => !localById.has(id)),
  ];
  return ids.map((id) => {
    const local = localById.get(id);
    const remote = remoteById.get(id);
    if (local && !remote) return withMovementDelta(local, local.balance, localTransactions, mergedTransactions);
    if (remote && !local) return withMovementDelta(remote, remote.balance, remoteTransactions, mergedTransactions);
    if (!local || !remote) return local ?? remote!;
    const useRemote = timeOf(remote.updatedAt) > timeOf(local.updatedAt);
    const chosen = useRemote ? remote : local;
    const baseTransactions = useRemote ? remoteTransactions : localTransactions;
    return withMovementDelta(chosen, chosen.balance, baseTransactions, mergedTransactions);
  });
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
        )
      : input.localAccounts,
    merchantRules: mergeMerchantRules(input.localRules, input.remoteRules),
  };
};
