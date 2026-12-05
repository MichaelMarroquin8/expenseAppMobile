type RatesCache = {
  base: string;
  rates: Record<string, number>;
  fetchedAt: number;
};

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const cache = new Map<string, RatesCache>();
const inflight = new Map<string, Promise<RatesCache>>();

const RATE_NUMBER_FORMATTER = new Intl.NumberFormat('es-CO', {
  maximumFractionDigits: 4,
  minimumFractionDigits: 0,
});

const fetchRatesFromApi = async (base: string): Promise<RatesCache> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`, {
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`No se pudieron cargar las tasas (${response.status})`);
    }
    const data = (await response.json()) as {
      result?: string;
      base_code?: string;
      rates?: Record<string, unknown>;
    };
    if (data.result !== 'success' || !data.rates || typeof data.rates !== 'object') {
      throw new Error('Respuesta inválida de tasas de cambio');
    }
    const sanitized: Record<string, number> = { [base]: 1 };
    for (const [code, value] of Object.entries(data.rates)) {
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        sanitized[code.toUpperCase()] = value;
      }
    }
    return {
      base: (data.base_code ?? base).toUpperCase(),
      rates: sanitized,
      fetchedAt: Date.now(),
    };
  } finally {
    clearTimeout(timer);
  }
};

export const getExchangeRates = async (base: string): Promise<Record<string, number>> => {
  const normalizedBase = base.trim().toUpperCase();
  const cached = cache.get(normalizedBase);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.rates;
  }

  let pending = inflight.get(normalizedBase);
  if (!pending) {
    pending = fetchRatesFromApi(normalizedBase)
      .then((result) => {
        cache.set(normalizedBase, result);
        return result;
      })
      .finally(() => {
        inflight.delete(normalizedBase);
      });
    inflight.set(normalizedBase, pending);
  }

  const result = await pending;
  return result.rates;
};

/**
 * Cuántas unidades de `base` equivalen a 1 unidad de `fromCurrency`.
 * Ej.: base=COP, from=USD → ~3185
 */
export const getUnitsOfBasePerOne = (
  rates: Record<string, number>,
  base: string,
  fromCurrency: string,
): number | null => {
  const from = fromCurrency.toUpperCase();
  const to = base.toUpperCase();
  if (from === to) return 1;
  const quote = rates[from];
  if (!quote || !Number.isFinite(quote) || quote <= 0) return null;
  // API con base=`to`: rates[from] = unidades de `from` por 1 `to`
  return 1 / quote;
};

export const convertToBase = (
  amount: number,
  fromCurrency: string,
  base: string,
  rates: Record<string, number>,
): number | null => {
  const rate = getUnitsOfBasePerOne(rates, base, fromCurrency);
  if (rate == null) return null;
  return amount * rate;
};

export const formatExchangeRateLabel = (
  fromCurrency: string,
  base: string,
  unitsOfBasePerOne: number,
): string => `${fromCurrency} 1 = ${base} ${RATE_NUMBER_FORMATTER.format(unitsOfBasePerOne)}`;
