import { DEFAULT_BANK_SMS_SHORT_CODES } from './bankSources';
import { SmsDetection, Transaction } from './models';

const CATEGORY_RULES: Array<{ category: string; patterns: RegExp[] }> = [
  { category: 'Comida', patterns: [/uber ?eats/i, /rappi/i, /restaurante/i, /caf[eé]/i] },
  { category: 'Transporte', patterns: [/uber/i, /didi/i, /gasolina/i, /peaje/i] },
  { category: 'Supermercado', patterns: [/walmart/i, /costco/i, /super/i, /market/i, /\bd1\b/i, /ol[ií]mpica/i, /[eé]xito/i, /ara\b/i] },
  { category: 'Entretenimiento', patterns: [/netflix/i, /spotify/i, /cine/i, /steam/i] },
];

const BANK_PATTERNS = [/bbva/i, /banamex/i, /banco ?azteca/i, /santander/i, /nu/i, /bancolombia/i, /nequi/i, /daviplata/i];
/** @deprecated Prefer DEFAULT_BANK_SMS_SHORT_CODES from bankSources */
export const BANCOLOMBIA_SHORT_CODES = ['85540', '85784'] as const;
const TRUSTED_SHORT_CODE_SET = new Set(
  DEFAULT_BANK_SMS_SHORT_CODES.map((c) => c.replace(/[^\w]/g, '').toUpperCase()),
);
const BANCOLOMBIA_EMAIL_PATTERN = /@an\.notificacionesbancolombia\.com/i;

/**
 * Mensajes que nunca representan un movimiento real ejecutado (OTP, alertas de seguridad,
 * compras rechazadas, recordatorios de factura, promociones o soporte).
 */
export const HARD_REJECT_PATTERNS: RegExp[] = [
  /\bclave\s+din[aá]mica\b/i,
  /\bc[oó]digo\s+de\s+(?:seguridad|verificaci[oó]n|acceso|autorizaci[oó]n|confirmaci[oó]n)\b/i,
  /\btu\s+c[oó]digo(?:\s+\w+)?\s+es\b/i,
  /\bno\s+compartas\s+(?:este|tu)\s+c[oó]digo\b/i,
  /\botp\b/i,
  /\b(?:rechazad[oa]|se\s+rechaz[oó]|declinad[oa]|denegad[oa]|fallid[oa]|no\s+fue\s+aprobad[oa])\b/i,
  /\b(?:fondos|saldo|cupo)\s+insuficientes?\b/i,
  /\bno\s+pudo\s+ser\s+(?:procesad[oa]|realizad[oa]|aprobad[oa])\b/i,
  /\bintento\s+de\s+(?:compra|pago|retiro|acceso|ingreso)\b/i,
  /\b(?:preaprobad[oa]|cr[eé]dito\s+aprobado|oferta\s+especial|promoci[oó]n|descuento\s+del)\b/i,
  /\b(?:recuerda\s+pagar|pr[oó]ximo\s+pago|fecha\s+l[ií]mite\s+de\s+pago|pago\s+m[ií]nimo|extracto\s+disponible|tu\s+factura\s+(?:ya\s+)?est[aá]\s+disponible)\b/i,
  /\b(?:inici(?:o|aste)\s+de?\s*sesi[oó]n|cambio\s+de\s+clave|recupera\s+tu\s+clave|activa\s+tu\s+tarjeta|tarjeta\s+bloqueada|bloqueo\s+(?:preventivo|temporal|definitivo)|inscripci[oó]n\s+de\s+cuenta|matr[ií]cula\s+de)\b/i,
];

const MOVEMENT_VERB_PATTERN =
  /\b(compra(?:ste)?|pagaste|pago(?:\s+(?:exitoso|aprobado|realizado|de|por|en|a))?|retir(?:o|aste)|transfer(?:encia|iste)|enviaste|env[ií]o(?:\s+de\s+plata)?|recibiste|te\s+enviaron|te\s+lleg[oó]|consignaci[oó]n|consignaron|abono\s+recibido|d[eé]bito\s+autom[aá]tico|carg[oó]|charged|purchase|spent|paid)\b/i;

const INCOMING_SMS_PATTERN =
  /\b(recibiste|te\s+lleg[oó]|te\s+enviaron|abono\s+recibido|consignaron|consignaci[oó]n\s+recibida)\b/i;

const OUTGOING_SMS_PATTERN =
  /\b(compra(?:ste)?|pagaste|retir(?:o|aste)|transferiste|enviaste|env[ií]o\s+de\s+plata|d[eé]bito\s+autom[aá]tico)\b/i;

/** Frases de soporte/plantilla bancaria que jamás son el nombre de un comercio real. */
const NON_MERCHANT_PATTERN =
  /\b(sucursal\s+telef[oó]nica|nuestro\s+chat|nuestra\s+(?:app|sucursal|p[aá]gina|web|l[ií]nea)|tu\s+(?:cuenta|tarjeta|correo|celular|app|clave)|banca\s+virtual|canales\s+digitales|l[ií]nea\s+de\s+atenci[oó]n|servicio\s+al\s+cliente|comun[ií]cate|si\s+no\s+reconoces|dudas|inquietudes)\b/i;

const resolveBankLabel = (sender?: string, senderCode?: string, rawMessage?: string): string | undefined => {
  if (BANCOLOMBIA_EMAIL_PATTERN.test(sender ?? '') || ['85540', '85784'].includes(senderCode ?? '')) {
    return 'bancolombia';
  }
  if (senderCode === 'NU' || senderCode === 'NUCO') return 'nu';
  if (senderCode?.includes('NEQUI') || senderCode === '4455637') return 'nequi';
  if (senderCode?.includes('BBVA')) return 'bbva';
  if (senderCode?.includes('DAVIPLATA')) return 'daviplata';
  if (TRUSTED_SHORT_CODE_SET.has(senderCode ?? '')) return 'bank';
  return BANK_PATTERNS.find((pattern) => pattern.test(rawMessage ?? ''))?.source?.replace(/\\\?/g, '');
};

const hashMessage = (value: string): string => {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return `sms_${Math.abs(hash)}`;
};

export const guessCategory = (text: string): string => {
  const match = CATEGORY_RULES.find((rule) => rule.patterns.some((pattern) => pattern.test(text)));
  return match?.category ?? 'Otros';
};

const normalizeSender = (sender?: string): string | undefined => sender?.trim() || undefined;

const getSenderCode = (sender?: string): string | undefined =>
  sender?.replace(/[^\w]/g, '').toUpperCase() || undefined;

const isTrustedSender = (sender?: string, extraTrustedCodes?: string[]): boolean => {
  const normalized = getSenderCode(sender);
  if (!normalized) return false;
  if (TRUSTED_SHORT_CODE_SET.has(normalized)) return true;
  if (extraTrustedCodes && extraTrustedCodes.length > 0) {
    const matchedCustom = extraTrustedCodes.some((code) => {
      const clean = code.replace(/[^\w]/g, '').toUpperCase();
      return clean.length >= 2 && (normalized === clean || normalized.endsWith(clean));
    });
    if (matchedCustom) return true;
  }
  if (BANCOLOMBIA_EMAIL_PATTERN.test(sender ?? '')) return true;
  return false;
};

/**
 * Últimos 4 de la tarjeta: los 4 dígitos pegados a una máscara, sea `*2375`, `**2375`,
 * `•••• 1234` o el símbolo que use el banco. No toma fechas, montos ni teléfonos.
 */
export const extractCardLast4 = (rawMessage: string): string | undefined => {
  if (!rawMessage) return undefined;
  const symbol = '[^\\s\\dA-Za-zÁÉÍÓÚÜáéíóúüÑñ/\\-.,:+()$€£]';
  const masked = rawMessage.match(
    new RegExp(`(?:^|[^A-Za-zÁÉÍÓÚÜáéíóúüÑñ\\d])(?:x{1,8}|${symbol}{1,8})\\s*(\\d{4})(?!\\d)`, 'i'),
  );
  if (masked?.[1]) return masked[1];

  const labeled = rawMessage.match(
    /(?:t\.?\s*cr[eé]d(?:ito)?|t\.?\s*d[eé]b(?:ito)?|tarjeta|terminaci[oó]n|terminada\s+en|visa|mastercard|amex|american\s+express)[^0-9]{0,24}(\d{4})(?!\d)/i,
  );
  return labeled?.[1];
};

const parseAmountValue = (rawValue?: string): number | undefined => {
  if (!rawValue) return undefined;
  const cleaned = rawValue.replace(/[^\d.,]/g, '');
  if (!cleaned) return undefined;

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  const decimalIndex = Math.max(lastComma, lastDot);

  let normalized = cleaned;
  if (decimalIndex >= 0) {
    const integerPart = cleaned.slice(0, decimalIndex).replace(/[.,]/g, '');
    const decimalPart = cleaned.slice(decimalIndex + 1).replace(/[.,]/g, '');
    // COP suele usar . como miles: 321.900 -> sin decimales si la parte final tiene 3 dígitos y no coexisten ',' y '.'
    if (decimalPart.length === 3 && (lastComma === -1 || lastDot === -1)) {
      normalized = `${integerPart}${decimalPart}`;
    } else {
      normalized = `${integerPart}.${decimalPart}`;
    }
  } else {
    normalized = cleaned.replace(/[.,]/g, '');
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

/**
 * Extrae el monto únicamente si está anclado a un símbolo/código de moneda o a un verbo
 * de movimiento financiero. Evita capturar fechas (12/01), horas (15:22), códigos OTP o teléfonos.
 */
const extractStrictSmsAmount = (rawMessage: string): number | undefined => {
  const scrubbed = rawMessage
    // Elimina fechas y horas antes de buscar montos para que 12/01 o 15:22 jamás cuenten.
    .replace(/\b\d{4}[-/]\d{2}[-/]\d{2}\b/g, ' ')
    .replace(/\b\d{2}[-/]\d{2}[-/]\d{2,4}\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(/(?:\*{1,4}|x{2,4}|•{2,4})\s*\d{4}\b/gi, ' ');

  // 1. Símbolo o código de moneda explícito antes del número ($45.000, COP 45.000, USD 12.50)
  const currencyPrefix = scrubbed.match(
    /(?:\$|cop|usd|mxn|eur|€|£)\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?![\d/:])/i,
  );
  if (currencyPrefix?.[1]) return parseAmountValue(currencyPrefix[1]);

  // 2. Número seguido explícitamente de código de moneda (45.000 COP, 12.50 USD)
  const currencySuffix = scrubbed.match(
    /(?<![\d/:])(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:cop|usd|mxn|eur|pesos)\b/i,
  );
  if (currencySuffix?.[1]) return parseAmountValue(currencySuffix[1]);

  // 3. Verbo de movimiento seguido de monto formateado (miles o centavos) sin símbolo
  const verbAmount = scrubbed.match(
    /(?:pagaste|compraste|retiraste|transferiste|enviaste|recibiste|(?:compra|pago|retiro|transferencia|abono)\s+por|(?:valor|monto)(?:\s+de)?)\s+(?:de\s+)?(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+[.,]\d{2})(?![\d/:])/i,
  );
  if (verbAmount?.[1]) return parseAmountValue(verbAmount[1]);

  return undefined;
};

const parseDateTime = (raw?: string): string | undefined => {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/\s+a\s+las\s+/i, ' ');

  const yyyyFirst = trimmed.match(/^(\d{4})[-/](\d{2})[-/](\d{2})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (yyyyFirst) {
    const [, y, m, d, hh = '00', mm = '00', ss = '00'] = yyyyFirst;
    return new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss)).toISOString();
  }

  const ddFirst = trimmed.match(/^(\d{2})[-/](\d{2})[-/](\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (ddFirst) {
    const [, d, m, y, hh = '00', mm = '00', ss = '00'] = ddFirst;
    return new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss)).toISOString();
  }

  return undefined;
};

export interface SmsRawInput {
  id?: string;
  sender?: string;
  message: string;
  channel?: 'sms' | 'email';
  /** Epoch ms del SMS nativo (inbox o receiver). */
  receivedAt?: number;
}

const extractRelevantText = (input: SmsRawInput): string => {
  if (input.channel !== 'email') return input.message;
  const flattened = input.message.replace(/\s+/g, ' ').trim();
  const movementSentence = flattened.match(
    /(Bancolombia:\s*(?:Pagaste|Retiraste|Compraste|Transferiste|Recibiste)[^.?!]*[.?!])/i,
  );
  return movementSentence?.[1] ?? flattened;
};

/**
 * Determina si un SMS o correo corresponde realmente a un movimiento financiero ejecutado
 * (verbo de movimiento + monto monetario estricto + sin señales de OTP/rechazo/promo/soporte).
 */
export const isTransactionalSms = (rawMessage: string): boolean => {
  const text = rawMessage.trim();
  if (!text) return false;
  if (HARD_REJECT_PATTERNS.some((pattern) => pattern.test(text))) return false;
  if (!MOVEMENT_VERB_PATTERN.test(text)) return false;
  const amount = extractStrictSmsAmount(text);
  return typeof amount === 'number' && Number.isFinite(amount) && amount > 0;
};

const sanitizeMerchantCandidate = (candidate?: string): string | undefined => {
  if (!candidate) return undefined;
  const cleaned = candidate.replace(/\s+/g, ' ').replace(/[.,:;\s]+$/g, '').trim();
  if (cleaned.length < 2) return undefined;
  if (NON_MERCHANT_PATTERN.test(cleaned)) return undefined;
  if (/^\d+$/.test(cleaned)) return undefined;
  return cleaned.slice(0, 50);
};

const extractSmsMerchant = (rawMessage: string): string => {
  const candidates = [
    rawMessage.match(/pagaste\s+(?:\$|cop|usd|mxn|eur)?\s*[\d.,]+\s+a\s+(.+?)\s+desde/i)?.[1],
    rawMessage.match(
      /(?:compra(?:ste)?|pagaste|pago|retir(?:o|aste))(?:(?!\.\s)[^?!]){0,70}?\s+(?:en|a)\s+([a-z0-9áéíóúüñ .&*'-]{2,45}?)(?=\s+(?:desde|con|el|de\s+tu|por|tarjeta|t\.?\s*cr|t\.?\s*d|dudas|si\s+no)\b|[.,;]|$)/i,
    )?.[1],
    rawMessage.match(
      /(?:recibiste|te\s+enviaron|consignaron)(?:(?!\.\s)[^?!]){0,70}?\s+de\s+([a-z0-9áéíóúüñ .&*'-]{2,45}?)(?=\s+(?:en\s+tu|a\s+tu|el|el\s+d[ií]a|dudas)\b|[.,;]|$)/i,
    )?.[1],
    rawMessage.match(
      /(?:comercio|establecimiento)\s*:?\s*([a-z0-9áéíóúüñ .&*'-]{2,45}?)(?=\s+(?:desde|con|el|por|tarjeta)\b|[.,;]|$)/i,
    )?.[1],
  ];

  for (const candidate of candidates) {
    const valid = sanitizeMerchantCandidate(candidate);
    if (valid) return valid;
  }

  if (/\bretir(?:o|aste)\b/i.test(rawMessage)) return 'Retiro';
  if (/\btransfer(?:encia|iste)|enviaste\b/i.test(rawMessage)) return 'Transferencia';
  if (INCOMING_SMS_PATTERN.test(rawMessage)) return 'Ingreso recibido';
  return 'Comercio detectado';
};

const parseAccountOutgoing = (
  rawMessage: string,
): { amount?: number; accountLast4: string; merchant: string; occurredAt?: string } | null => {
  const match = rawMessage.match(
    /(?:pagaste|transferiste|enviaste)\s+\$?\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?)[\s\S]{0,140}?desde\s+tu\s+cuenta\s+\*?(\d{4})/i,
  );
  if (!match) return null;
  const isTransfer = /c[oó]digo\s+qr|a\s+la\s+llave|transferiste|enviaste|transferencia/i.test(rawMessage);
  if (!isTransfer) return null;

  const llave = rawMessage.match(/a\s+la\s+llave\s+(\d{5,})/i)?.[1];
  const isQr = /c[oó]digo\s+qr/i.test(rawMessage);
  const merchant = (
    isQr
      ? `Código QR${llave ? ` · llave ${llave}` : ''}`
      : llave
        ? `Transferencia · llave ${llave}`
        : 'Transferencia'
  ).slice(0, 60);
  const dateMatch = rawMessage.match(/(\d{2}[-/]\d{2}[-/]\d{4}(?:\s+a\s+las\s+\d{2}:\d{2}(?::\d{2})?)?)/i);

  return {
    amount: parseAmountValue(match[1]),
    accountLast4: match[2],
    merchant,
    occurredAt: parseDateTime(dateMatch?.[1]),
  };
};

export const parseSms = (
  input: SmsRawInput,
  trustedShortCodes?: string[],
): Omit<SmsDetection, 'status' | 'duplicate' | 'cardId'> => {
  const sender = normalizeSender(input.sender);
  const channel = input.channel ?? 'sms';
  const rawMessage = extractRelevantText({ ...input, sender, channel });
  const senderCode = getSenderCode(sender);
  const last4 = extractCardLast4(rawMessage);
  const dateMatch = rawMessage.match(
    /(\d{4}[-/]\d{2}[-/]\d{2}(?:\s(?:a\s+las\s+)?\d{2}:\d{2}(?::\d{2})?)?|\d{2}[-/]\d{2}[-/]\d{4}(?:\s(?:a\s+las\s+)?\d{2}:\d{2}(?::\d{2})?)?)/i,
  );
  const bankMatch = resolveBankLabel(sender, senderCode, rawMessage);
  const outgoing = parseAccountOutgoing(rawMessage);

  if (outgoing) {
    const occurredAt =
      outgoing.occurredAt ??
      (typeof input.receivedAt === 'number' && input.receivedAt > 0
        ? new Date(input.receivedAt).toISOString()
        : undefined);
    return {
      id: input.id?.trim() || hashMessage(`${channel}::${sender ?? 'unknown'}::${rawMessage}`),
      sender,
      channel,
      direction: 'out',
      trustedSource: isTrustedSender(sender, trustedShortCodes),
      rawMessage,
      bank: bankMatch,
      amount: outgoing.amount,
      merchant: outgoing.merchant,
      occurredAt,
      accountLast4: outgoing.accountLast4,
      categoryGuess: 'Otros',
    };
  }

  const normalizedAmount = extractStrictSmsAmount(rawMessage);
  const merchant = extractSmsMerchant(rawMessage);
  const direction: 'in' | 'out' =
    INCOMING_SMS_PATTERN.test(rawMessage) && !OUTGOING_SMS_PATTERN.test(rawMessage) ? 'in' : 'out';
  const occurredAt =
    parseDateTime(dateMatch?.[1]) ??
    (typeof input.receivedAt === 'number' && input.receivedAt > 0
      ? new Date(input.receivedAt).toISOString()
      : undefined);

  return {
    id: input.id?.trim() || hashMessage(`${channel}::${sender ?? 'unknown'}::${rawMessage}`),
    sender,
    channel,
    direction,
    trustedSource: isTrustedSender(sender, trustedShortCodes),
    rawMessage,
    bank: bankMatch,
    amount: normalizedAmount,
    merchant,
    occurredAt,
    last4,
    categoryGuess: guessCategory(`${merchant} ${rawMessage}`),
  };
};

const minuteKey = (iso?: string): string | undefined => {
  if (!iso) return undefined;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return undefined;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** Mismo monto y mismo minuto. El nombre del comercio no participa. */
export const isSameAmountAndInstant = (
  left: { amount?: number; occurredAt?: string },
  right: { amount?: number; occurredAt?: string },
): boolean => {
  if (left.amount == null || right.amount == null || !left.occurredAt || !right.occurredAt) return false;
  if (!Number.isFinite(left.amount) || !Number.isFinite(right.amount)) return false;
  if (Math.abs(left.amount - right.amount) >= 0.01) return false;
  const leftMinute = minuteKey(left.occurredAt);
  const rightMinute = minuteKey(right.occurredAt);
  return Boolean(leftMinute && leftMinute === rightMinute);
};

const instantKey = (amount?: number, occurredAt?: string): string | undefined => {
  if (amount == null || !Number.isFinite(amount)) return undefined;
  const minute = minuteKey(occurredAt);
  if (!minute) return undefined;
  return `${Math.round(amount * 100)}@${minute}`;
};

/** El gasto ya está en el registro: mismo aviso, o mismo monto y misma hora, sin mirar el comercio. */
export const matchesSavedMovement = (
  candidate: Pick<SmsDetection, 'id' | 'amount' | 'occurredAt'>,
  transactions: Transaction[],
): boolean =>
  transactions.some((tx) => {
    if (!tx || typeof tx.amount !== 'number' || typeof tx.occurredAt !== 'string') {
      return Boolean(tx && tx.detectionId && tx.detectionId === candidate.id);
    }
    if (tx.detectionId && tx.detectionId === candidate.id) return true;
    if (tx.type === 'income') return false;
    return isSameAmountAndInstant(tx, candidate);
  });

export const isLikelyDuplicate = (
  candidate: SmsDetection,
  existingTransactions: Transaction[],
  existingDetections: SmsDetection[],
): boolean => {
  const alreadyOpen = existingDetections.some(
    (item) => item.id === candidate.id && item.status !== 'discarded',
  );
  if (alreadyOpen) return true;
  if (matchesSavedMovement(candidate, existingTransactions)) return true;

  return existingDetections.some(
    (item) => item.id !== candidate.id && isSameAmountAndInstant(item, candidate),
  );
};

const MAX_STORED_DETECTIONS = 80;

const detectionTime = (item: SmsDetection): number => {
  const occurred = item.occurredAt ? new Date(item.occurredAt).getTime() : Number.NaN;
  const resolved = item.resolvedAt ? new Date(item.resolvedAt).getTime() : Number.NaN;
  const safeOccurred = Number.isFinite(occurred) ? occurred : 0;
  const safeResolved = Number.isFinite(resolved) ? resolved : 0;
  return Math.max(safeOccurred, safeResolved);
};

/**
 * Ordena de más reciente a más antiguo y recorta el historial.
 * Los pendientes visibles nunca se recortan; el tope solo aplica a lo ya resuelto o duplicado.
 */
export const capDetections = (
  detections: SmsDetection[],
  max = MAX_STORED_DETECTIONS,
): SmsDetection[] => {
  const sorted = [...detections].sort((a, b) => detectionTime(b) - detectionTime(a));
  const isOpen = (item: SmsDetection) => item.status === 'pending' && !item.duplicate;
  let room = Math.max(0, max - sorted.filter(isOpen).length);
  return sorted.filter((item) => {
    if (isOpen(item)) return true;
    if (room <= 0) return false;
    room -= 1;
    return true;
  });
};

/**
 * Deja visible un solo pendiente por monto+minuto y descarta automáticamente
 * falsos positivos no transaccionales que hubieran quedado pendientes en versiones previas.
 */
export const reconcileDetections = (
  detections: SmsDetection[],
  transactions: Transaction[],
): SmsDetection[] => {
  const blocked = new Set<string>();
  for (const item of detections) {
    if (item.status !== 'discarded') continue;
    const key = instantKey(item.amount, item.occurredAt);
    if (key) blocked.add(key);
  }

  const seenPending = new Set<string>();
  return detections
    .filter((item) => {
      if (item.status !== 'pending') return true;
      if (item.channel === 'sms' && !isTransactionalSms(item.rawMessage)) return false;
      if (
        item.channel === 'notification' &&
        HARD_REJECT_PATTERNS.some((pattern) => pattern.test(item.rawMessage))
      ) {
        return false;
      }
      return true;
    })
    .map((item) => {
      if (item.status !== 'pending') return { ...item, duplicate: false };

      const key = instantKey(item.amount, item.occurredAt);
      const saved = matchesSavedMovement(item, transactions);
      const repeated = Boolean(key && (blocked.has(key) || seenPending.has(key)));
      if (key) seenPending.add(key);
      return { ...item, duplicate: saved || repeated };
    });
};
