import { getAccountDisplayCurrency, getAccountDisplayValue, isInvestmentKind } from './accounts';
import type { FinanceAccount, InvestmentHolding } from './models';

export type PositionSummary = {
  amount: number;
  currency: string;
  /** Hay acciones en más de una moneda y el total ya está en la moneda base, si se pudo convertir. */
  mixed: boolean;
  positionCount: number;
};

export const holdingsForAccount = (
  holdings: InvestmentHolding[],
  accountId: string,
): InvestmentHolding[] => holdings.filter((holding) => holding.accountId === accountId);

export const holdingMarketValue = (holding: InvestmentHolding): number | null => {
  const quantity = holding.quantity;
  const price = holding.lastPrice;
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0) return null;
  if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) return null;
  return quantity * price;
};

/** Ganancia frente a lo invertido. Negativa si la posición vale menos de lo pagado. */
export const holdingGain = (
  holding: InvestmentHolding,
): { amount: number; percent: number } | null => {
  const value = holdingMarketValue(holding);
  const cost = holding.costBasis;
  if (value == null || typeof cost !== 'number' || !Number.isFinite(cost) || cost <= 0) return null;
  const amount = value - cost;
  return { amount, percent: (amount / cost) * 100 };
};

export type PositionEntry = {
  quantity: number;
  /** Valor de hoy de toda la posición, como el monto de la derecha en Hapi. */
  marketValue?: number;
  /** Precio de una sola acción. */
  unitPrice?: number;
  /** Total invertido, como la columna de Trii. */
  costBasis?: number;
  /** Ganancia en porcentaje. Negativa si bajó, por ejemplo -5.48. */
  gainPercent?: number;
};

export type ResolvedPosition = {
  lastPrice: number;
  marketValue: number;
  costBasis?: number;
};

const positiveOrUndefined = (value: number | undefined): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;

/**
 * Arma el precio de una acción con los números que muestra el bróker.
 * El valor de hoy manda. Si no está, usa el precio unitario.
 * Si solo hay total invertido y %, el valor de hoy es invertido × (1 + %/100).
 */
export const resolvePositionEntry = (entry: PositionEntry): ResolvedPosition | null => {
  const quantity = entry.quantity;
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) return null;

  const market = positiveOrUndefined(entry.marketValue);
  const unit = positiveOrUndefined(entry.unitPrice);
  const cost = positiveOrUndefined(entry.costBasis);
  const gain =
    typeof entry.gainPercent === 'number' && Number.isFinite(entry.gainPercent)
      ? entry.gainPercent
      : undefined;

  let marketValue: number | undefined;
  let lastPrice: number | undefined;

  if (market != null) {
    marketValue = market;
    lastPrice = market / quantity;
  } else if (unit != null) {
    lastPrice = unit;
    marketValue = unit * quantity;
  } else if (cost != null && gain != null) {
    const next = cost * (1 + gain / 100);
    if (!(next > 0)) return null;
    marketValue = next;
    lastPrice = next / quantity;
  } else {
    return null;
  }

  let costBasis = cost;
  if (costBasis == null && gain != null) {
    const factor = 1 + gain / 100;
    if (factor > 0) {
      const derived = marketValue / factor;
      if (derived > 0 && Number.isFinite(derived)) costBasis = derived;
    }
  }

  return {
    lastPrice,
    marketValue,
    ...(costBasis != null ? { costBasis } : {}),
  };
};

const holdingCurrency = (holding: InvestmentHolding, fallback: string): string =>
  (holding.priceCurrency || fallback).toUpperCase();

const stripLegacyPosition = (account: FinanceAccount): FinanceAccount => {
  const next: FinanceAccount = { ...account };
  delete next.symbol;
  delete next.quantity;
  delete next.lastPrice;
  delete next.priceUpdatedAt;
  return next;
};

export type TrackedHoldingsSummary = {
  /** Suma de las acciones con valor conocido, en `currency`. */
  trackedAmount: number;
  currency: string;
  /** True si hay acciones en otra moneda distinta a la cuenta o mezcladas. */
  mixed: boolean;
  /** True si todas las acciones con valor pudieron expresarse en `account.currency`. */
  comparableToAccount: boolean;
  positionCount: number;
  valuedCount: number;
  totalCostBasis: number | null;
  totalGain: { amount: number; percent: number } | null;
};

/** Limpia campos legados de acción única sin sobrescribir el saldo manual de la cuenta. */
export const syncInvestmentAccount = (
  account: FinanceAccount,
  holdings: InvestmentHolding[],
): FinanceAccount => {
  if (!isInvestmentKind(account.kind)) return account;
  const positions = holdingsForAccount(holdings, account.id);
  if (positions.length === 0) return account;
  return stripLegacyPosition(account);
};

/**
 * Calcula el desglose acumulado de las acciones registradas en una cuenta de inversión,
 * independiente del saldo total manual de la cuenta (igual que Préstamos / Desglose).
 */
export const summarizeTrackedHoldings = (
  account: FinanceAccount,
  holdings: InvestmentHolding[],
  toAccountCurrency?: (amount: number, fromCurrency: string) => number | null,
): TrackedHoldingsSummary => {
  const accountCurrency = account.currency.toUpperCase();
  const positions = holdingsForAccount(holdings, account.id);
  const parts = positions.flatMap((holding) => {
    const amount = holdingMarketValue(holding);
    if (amount == null) return [];
    const cur = holdingCurrency(holding, accountCurrency);
    const cost =
      typeof holding.costBasis === 'number' && Number.isFinite(holding.costBasis) && holding.costBasis > 0
        ? holding.costBasis
        : null;
    return [{ amount, currency: cur, cost }];
  });

  if (parts.length === 0) {
    return {
      trackedAmount: 0,
      currency: accountCurrency,
      mixed: false,
      comparableToAccount: true,
      positionCount: positions.length,
      valuedCount: 0,
      totalCostBasis: null,
      totalGain: null,
    };
  }

  const currencies = new Set(parts.map((part) => part.currency));
  const allSameAsAccount = currencies.size === 1 && parts[0].currency === accountCurrency;

  let trackedAmount = 0;
  let totalCost = 0;
  let hasCost = false;
  let comparableToAccount = allSameAsAccount;
  let outputCurrency = accountCurrency;

  if (allSameAsAccount) {
    for (const part of parts) {
      trackedAmount += part.amount;
      if (part.cost != null) {
        totalCost += part.cost;
        hasCost = true;
      }
    }
  } else if (toAccountCurrency) {
    let allConverted = true;
    for (const part of parts) {
      const converted = part.currency === accountCurrency ? part.amount : toAccountCurrency(part.amount, part.currency);
      if (converted == null) {
        allConverted = false;
        break;
      }
      trackedAmount += converted;
      if (part.cost != null) {
        const convertedCost =
          part.currency === accountCurrency ? part.cost : toAccountCurrency(part.cost, part.currency);
        if (convertedCost != null) {
          totalCost += convertedCost;
          hasCost = true;
        }
      }
    }
    comparableToAccount = allConverted;
    if (!allConverted) {
      trackedAmount = 0;
      totalCost = 0;
      hasCost = false;
      if (currencies.size === 1) {
        outputCurrency = parts[0].currency;
        for (const part of parts) {
          trackedAmount += part.amount;
          if (part.cost != null) {
            totalCost += part.cost;
            hasCost = true;
          }
        }
      } else {
        for (const part of parts) {
          if (part.currency === accountCurrency) {
            trackedAmount += part.amount;
            if (part.cost != null) {
              totalCost += part.cost;
              hasCost = true;
            }
          }
        }
      }
    }
  } else if (currencies.size === 1) {
    outputCurrency = parts[0].currency;
    comparableToAccount = outputCurrency === accountCurrency;
    for (const part of parts) {
      trackedAmount += part.amount;
      if (part.cost != null) {
        totalCost += part.cost;
        hasCost = true;
      }
    }
  } else {
    comparableToAccount = false;
    for (const part of parts) {
      if (part.currency === accountCurrency) {
        trackedAmount += part.amount;
        if (part.cost != null) {
          totalCost += part.cost;
          hasCost = true;
        }
      }
    }
  }

  const totalGain =
    hasCost && totalCost > 0
      ? {
          amount: trackedAmount - totalCost,
          percent: ((trackedAmount - totalCost) / totalCost) * 100,
        }
      : null;

  return {
    trackedAmount: Math.round(trackedAmount * 100) / 100,
    currency: outputCurrency,
    mixed: currencies.size > 1,
    comparableToAccount,
    positionCount: positions.length,
    valuedCount: parts.length,
    totalCostBasis: hasCost ? Math.round(totalCost * 100) / 100 : null,
    totalGain,
  };
};

/**
 * Total visible de una cuenta de inversión: respeta el saldo manual de la cuenta (`account.balance`).
 */
export const summarizePositions = (
  account: FinanceAccount,
  holdings: InvestmentHolding[],
  _toBase?: (amount: number, currency: string) => number,
  _baseCurrency?: string,
): PositionSummary => {
  const positions = holdingsForAccount(holdings, account.id);
  return {
    amount: getAccountDisplayValue(account),
    currency: getAccountDisplayCurrency(account),
    mixed: false,
    positionCount: positions.length,
  };
};

/**
 * Pasa a una acción el ticker que antes vivía en la cuenta.
 * Así Hapi, XTB o Trii siguen existiendo y la acción queda dentro.
 */
export const absorbLegacyPositions = (
  accounts: FinanceAccount[],
  holdings: InvestmentHolding[],
): { accounts: FinanceAccount[]; holdings: InvestmentHolding[] } => {
  const nextHoldings = [...holdings];
  const nextAccounts = accounts.map((account) => {
    if (!isInvestmentKind(account.kind)) return account;
    const symbol = account.symbol?.trim().toUpperCase();
    const quantity = account.quantity;
    if (symbol && typeof quantity === 'number' && quantity > 0) {
      const exists = nextHoldings.some(
        (holding) => holding.accountId === account.id && holding.symbol.toUpperCase() === symbol,
      );
      if (!exists) {
        const holding: InvestmentHolding = {
          id: `hold_legacy_${account.id}`,
          accountId: account.id,
          name: symbol,
          symbol,
          quantity,
          priceCurrency: (account.priceCurrency || account.currency).toUpperCase(),
        };
        if (typeof account.lastPrice === 'number' && Number.isFinite(account.lastPrice)) {
          holding.lastPrice = account.lastPrice;
        }
        if (account.priceUpdatedAt) holding.priceUpdatedAt = account.priceUpdatedAt;
        nextHoldings.push(holding);
        if (account.balance === 0 && typeof account.lastPrice === 'number' && account.lastPrice > 0) {
          return syncInvestmentAccount({ ...account, balance: quantity * account.lastPrice }, nextHoldings);
        }
      }
    }
    return syncInvestmentAccount(account, nextHoldings);
  });
  return { accounts: nextAccounts, holdings: nextHoldings };
};

export const normalizeInvestmentHolding = (holding: InvestmentHolding): InvestmentHolding | null => {
  const symbol = holding.symbol?.trim?.().toUpperCase() ?? '';
  const name = holding.name?.trim?.() || symbol;
  if (!holding.id || !holding.accountId || !symbol || !name) return null;
  if (typeof holding.quantity !== 'number' || !Number.isFinite(holding.quantity) || holding.quantity <= 0) {
    return null;
  }
  const normalized: InvestmentHolding = {
    id: holding.id,
    accountId: holding.accountId,
    name,
    symbol,
    quantity: holding.quantity,
  };
  if (typeof holding.lastPrice === 'number' && Number.isFinite(holding.lastPrice) && holding.lastPrice >= 0) {
    normalized.lastPrice = holding.lastPrice;
  }
  if (typeof holding.costBasis === 'number' && Number.isFinite(holding.costBasis) && holding.costBasis > 0) {
    normalized.costBasis = holding.costBasis;
  }
  if (typeof holding.priceCurrency === 'string' && holding.priceCurrency.trim()) {
    normalized.priceCurrency = holding.priceCurrency.trim().toUpperCase();
  }
  if (typeof holding.priceUpdatedAt === 'string' && holding.priceUpdatedAt) {
    normalized.priceUpdatedAt = holding.priceUpdatedAt;
  }
  if (typeof holding.note === 'string' && holding.note.trim()) normalized.note = holding.note.trim();
  return normalized;
};

export const sanitizeInvestmentHolding = (raw: unknown): InvestmentHolding | null => {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<InvestmentHolding>;
  if (typeof item.id !== 'string' || typeof item.accountId !== 'string') return null;
  if (typeof item.symbol !== 'string' || typeof item.quantity !== 'number') return null;
  return normalizeInvestmentHolding({
    id: item.id,
    accountId: item.accountId,
    name: typeof item.name === 'string' ? item.name : item.symbol,
    symbol: item.symbol,
    quantity: item.quantity,
    lastPrice: typeof item.lastPrice === 'number' ? item.lastPrice : undefined,
    costBasis: typeof item.costBasis === 'number' ? item.costBasis : undefined,
    priceCurrency: typeof item.priceCurrency === 'string' ? item.priceCurrency : undefined,
    priceUpdatedAt: typeof item.priceUpdatedAt === 'string' ? item.priceUpdatedAt : undefined,
    note: typeof item.note === 'string' ? item.note : undefined,
  });
};
