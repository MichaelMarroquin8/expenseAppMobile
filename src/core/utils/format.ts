export const monthKey = (date = new Date()): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

export const monthKeyFromIso = (isoDate: string): string => {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate.slice(0, 7);
  return monthKey(parsed);
};

const ZERO_DECIMAL_CURRENCIES = new Set([
  'COP',
  'CLP',
  'JPY',
  'KRW',
  'VND',
  'IDR',
  'PYG',
  'UGX',
  'RWF',
  'GNF',
  'XOF',
  'XAF',
  'XPF',
  'DJF',
  'KMF',
  'ISK',
]);

const CURRENCY_FORMAT_CONFIG: Record<string, { locale: string; maximumFractionDigits: number }> = {
  COP: { locale: 'es-CO', maximumFractionDigits: 0 },
  USD: { locale: 'en-US', maximumFractionDigits: 2 },
  MXN: { locale: 'es-MX', maximumFractionDigits: 2 },
  EUR: { locale: 'es-ES', maximumFractionDigits: 2 },
  PEN: { locale: 'es-PE', maximumFractionDigits: 2 },
  CLP: { locale: 'es-CL', maximumFractionDigits: 0 },
  ARS: { locale: 'es-AR', maximumFractionDigits: 2 },
  GBP: { locale: 'en-GB', maximumFractionDigits: 2 },
  BRL: { locale: 'pt-BR', maximumFractionDigits: 2 },
  JPY: { locale: 'ja-JP', maximumFractionDigits: 0 },
  CNY: { locale: 'zh-CN', maximumFractionDigits: 2 },
  CAD: { locale: 'en-CA', maximumFractionDigits: 2 },
  AUD: { locale: 'en-AU', maximumFractionDigits: 2 },
  CHF: { locale: 'de-CH', maximumFractionDigits: 2 },
  INR: { locale: 'en-IN', maximumFractionDigits: 2 },
  KRW: { locale: 'ko-KR', maximumFractionDigits: 0 },
};

const getCurrencyConfig = (currency: string) =>
  CURRENCY_FORMAT_CONFIG[currency] ?? {
    locale: 'es-CO',
    maximumFractionDigits: ZERO_DECIMAL_CURRENCIES.has(currency) ? 0 : 2,
  };

export const getCurrencyFractionDigits = (currency = 'COP'): number =>
  getCurrencyConfig(currency).maximumFractionDigits;

const FALLBACK_SEPARATORS: Record<string, { group: string; decimal: string }> = {
  'es-CO': { group: '.', decimal: ',' },
  'es-MX': { group: ',', decimal: '.' },
  'es-ES': { group: '.', decimal: ',' },
  'es-PE': { group: ',', decimal: '.' },
  'es-CL': { group: '.', decimal: ',' },
  'es-AR': { group: '.', decimal: ',' },
  'en-US': { group: ',', decimal: '.' },
};

const getSeparators = (locale: string) => {
  const fallback = FALLBACK_SEPARATORS[locale] ?? { group: '.', decimal: ',' };
  const formatter = new Intl.NumberFormat(locale);
  const hasFormatToParts = typeof formatter.formatToParts === 'function';

  if (!hasFormatToParts) return fallback;

  const parts = formatter.formatToParts(12345.6);
  const group = parts.find((part) => part.type === 'group')?.value ?? fallback.group;
  const decimal = parts.find((part) => part.type === 'decimal')?.value ?? fallback.decimal;
  return { group, decimal };
};

export const formatMoney = (value: number, currency = 'COP'): string => {
  const config = getCurrencyConfig(currency);
  try {
    return new Intl.NumberFormat(config.locale, {
      style: 'currency',
      currency,
      maximumFractionDigits: config.maximumFractionDigits,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(config.maximumFractionDigits)}`;
  }
};

const stripLeadingZeros = (digits: string): string => digits.replace(/^0+(?=\d)/, '');

const groupDigits = (digits: string, separator: string): string => {
  const body = stripLeadingZeros(digits) || '0';
  return body.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
};

/**
 * COP y el resto de monedas sin decimales.
 * El punto agrupa miles aunque el grupo aún no tenga 3 dígitos: al pasar de
 * "2.000" a "2.0000" el número es 20000, no 2. Solo la coma decimal con
 * 1 o 2 centavos se descarta ("300,00" sigue siendo 300).
 */
const parseZeroDecimalAmount = (input: string, decimal: string): string => {
  const cleaned = input.replace(/[^\d.,]/g, '');
  if (!cleaned) return '';

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  const lastSep = Math.max(lastComma, lastDot);
  if (lastSep >= 0 && cleaned[lastSep] === decimal) {
    const fracDigits = cleaned.slice(lastSep + 1).replace(/\D/g, '');
    if (fracDigits.length > 0 && fracDigits.length <= 2) {
      return stripLeadingZeros(cleaned.slice(0, lastSep).replace(/\D/g, ''));
    }
  }

  return stripLeadingZeros(cleaned.replace(/\D/g, ''));
};

export const parseAmountInput = (input: string, currency = 'COP'): string => {
  const { locale, maximumFractionDigits } = getCurrencyConfig(currency);
  const { decimal } = getSeparators(locale);

  if (maximumFractionDigits === 0) {
    return parseZeroDecimalAmount(input, decimal);
  }

  const allowed = new RegExp(`[0-9${decimal}.,]`, 'g');
  const normalized = (input.match(allowed) ?? []).join('');

  let raw = '';
  let hasDecimal = false;
  for (const char of normalized) {
    const isDecimal = char === decimal || char === '.' || char === ',';
    if (isDecimal) {
      if (!hasDecimal) {
        raw += '.';
        hasDecimal = true;
      }
      continue;
    }
    raw += char;
  }

  if (!hasDecimal) return raw;
  const [intPart, decimalPart = ''] = raw.split('.');
  return `${intPart}.${decimalPart.slice(0, maximumFractionDigits)}`;
};

export const formatAmountInput = (rawValue: string, currency = 'COP'): string => {
  if (!rawValue) return '';
  const { locale, maximumFractionDigits } = getCurrencyConfig(currency);
  const { decimal, group } = getSeparators(locale);

  if (maximumFractionDigits === 0) {
    return groupDigits(parseZeroDecimalAmount(rawValue, decimal), group);
  }

  const [intPart, decimalPart = ''] = rawValue.split('.');
  const formattedInt = groupDigits((intPart || '').replace(/\D/g, ''), group);
  return decimalPart.length > 0 ? `${formattedInt}${decimal}${decimalPart}` : formattedInt;
};

/** Acciones fraccionadas y cripto (ej. 0,2531 de SPY). */
export const QUANTITY_MAX_DECIMALS = 8;

/**
 * Normaliza la cantidad tecleada. Acepta coma o punto y, si vienen los dos,
 * el último es el decimal (así “1.250,5” y “1,250.5” valen 1250.5).
 * Conserva la coma final mientras se escribe.
 */
export const parseQuantityInput = (input: string, maxDecimals = QUANTITY_MAX_DECIMALS): string => {
  const cleaned = input.replace(/[^\d.,]/g, '');
  if (!cleaned) return '';

  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  const decimalIndex = Math.max(lastDot, lastComma);
  const endsWithSeparator = /[.,]$/.test(cleaned);

  const intDigits =
    decimalIndex === -1 ? cleaned : cleaned.slice(0, decimalIndex).replace(/\D/g, '');
  const decDigits =
    decimalIndex === -1
      ? ''
      : cleaned
          .slice(decimalIndex + 1)
          .replace(/\D/g, '')
          .slice(0, maxDecimals);

  const hasFraction = endsWithSeparator || decDigits.length > 0;
  const normalizedInt = intDigits.replace(/^0+(?=\d)/, '');
  const intPart = normalizedInt || (hasFraction || intDigits.length > 0 ? '0' : '');
  if (!intPart) return '';
  if (endsWithSeparator && decDigits.length === 0) return `${intPart}.`;
  if (decDigits.length > 0) return `${intPart}.${decDigits}`;
  return intPart;
};

/** Muestra la cantidad en edición con coma decimal, sin agrupar miles (el cursor no se rompe). */
export const formatQuantityInput = (rawValue: string): string => {
  if (!rawValue) return '';
  return rawValue.replace('.', ',');
};

export const quantityToRaw = (value: number, maxDecimals = QUANTITY_MAX_DECIMALS): string => {
  if (!Number.isFinite(value) || value < 0) return '';
  return value.toFixed(maxDecimals).replace(/\.?0+$/, '');
};

export const quantityFromRaw = (raw: string): number => {
  if (!raw || raw === '.') return 0;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return 0;
  return value;
};

export const formatQuantity = (value: number, maxDecimals = QUANTITY_MAX_DECIMALS): string => {
  if (!Number.isFinite(value)) return '0';
  return new Intl.NumberFormat('es-CO', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(value);
};

export const formatShares = (quantity: number): string =>
  `${formatQuantity(quantity)} ${quantity === 1 ? 'acción' : 'acciones'}`;

/** Porcentaje con signo, por ejemplo +2,93% o −5,48%. */
export const formatSignedPercent = (percent: number): string => {
  if (!Number.isFinite(percent)) return '0%';
  const abs = new Intl.NumberFormat('es-CO', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(percent));
  if (percent > 0) return `+${abs}%`;
  if (percent < 0) return `−${abs}%`;
  return `${abs}%`;
};

export const amountToRaw = (amount: number, currency = 'COP'): string => {
  if (!Number.isFinite(amount)) return '';
  const digits = getCurrencyFractionDigits(currency);
  if (digits === 0) return String(Math.round(amount));
  return amount.toFixed(digits);
};

export const sameMoney = (left: number, right: number, currency = 'COP'): boolean => {
  const factor = 10 ** getCurrencyFractionDigits(currency);
  return Math.round(left * factor) === Math.round(right * factor);
};

export const formatShortDate = (isoDate: string): string =>
  new Intl.DateTimeFormat('es-MX', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(isoDate));

/** Fecha de calendario, sin hora: “15 de junio de 2026”. */
export const formatCalendarDate = (isoDate: string): string => {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
};

export const todayDateInput = (): string => {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
};

export const isoToDateInput = (isoDate: string): string => {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
};

/** Mediodía local para que el día elegido no se corra por la zona horaria. */
export const dateInputToIso = (input: string): string | null => {
  const match = input.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date.toISOString();
};
