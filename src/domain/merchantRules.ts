import { MerchantRule } from './models';

const GENERIC_KEYS = new Set([
  'transferencia',
  'ingreso',
  'gasto',
  'pago de tarjeta',
  'comercio detectado',
  'otros',
  'ajuste',
  'ajustar importe',
  'otros ingresos',
]);

export const merchantKey = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export const sanitizeMerchantRule = (raw: unknown): MerchantRule | null => {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<MerchantRule>;
  if (typeof item.id !== 'string' || typeof item.merchantKey !== 'string' || !item.merchantKey) return null;
  if (typeof item.merchant !== 'string' || typeof item.category !== 'string' || !item.category.trim()) return null;
  if (item.kind !== 'expense' && item.kind !== 'income') return null;
  return {
    id: item.id,
    merchantKey: item.merchantKey,
    merchant: item.merchant.trim(),
    category: item.category.trim(),
    kind: item.kind,
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date(0).toISOString(),
    removed: item.removed === true ? true : undefined,
  };
};

/** Aprende la categoría de un comercio. No guarda nombres genéricos ni categorías vacías. */
export const learnMerchantRule = (
  rules: MerchantRule[],
  merchant: string,
  category: string,
  kind: 'expense' | 'income',
  now = new Date().toISOString(),
): MerchantRule[] => {
  const key = merchantKey(merchant);
  const cleanCategory = category.trim();
  if (key.length < 3 || GENERIC_KEYS.has(key)) return rules;
  if (!cleanCategory || GENERIC_KEYS.has(merchantKey(cleanCategory))) return rules;
  const existing = rules.find((rule) => rule.merchantKey === key);
  if (
    existing &&
    !existing.removed &&
    existing.category === cleanCategory &&
    existing.kind === kind &&
    existing.merchant === merchant.trim()
  ) {
    return rules;
  }
  const next: MerchantRule = {
    id: existing?.id ?? `rule_${key.replace(/\s+/g, '_').slice(0, 80)}`,
    merchantKey: key,
    merchant: merchant.trim(),
    category: cleanCategory,
    kind,
    updatedAt: now,
  };
  return [next, ...rules.filter((rule) => rule.merchantKey !== key)].slice(0, 200);
};

/** La coincidencia exacta gana. Si no hay, usa la regla más larga que cabe dentro del nombre. */
export const matchMerchantRule = (
  rules: MerchantRule[],
  merchant: string | undefined,
  kind?: 'expense' | 'income',
): MerchantRule | undefined => {
  const key = merchantKey(merchant ?? '');
  if (key.length < 3) return undefined;
  const pool = (kind ? rules.filter((rule) => rule.kind === kind) : rules).filter((rule) => !rule.removed);
  const exact = pool.find((rule) => rule.merchantKey === key);
  if (exact) return exact;
  return pool
    .filter(
      (rule) =>
        rule.merchantKey.length >= 4 &&
        (key.includes(rule.merchantKey) || rule.merchantKey.includes(key)),
    )
    .sort((left, right) => right.merchantKey.length - left.merchantKey.length)[0];
};

export const mergeMerchantRules = (local: MerchantRule[], remote: MerchantRule[]): MerchantRule[] => {
  const map = new Map<string, MerchantRule>();
  const consider = (rule: MerchantRule) => {
    const clean = sanitizeMerchantRule(rule);
    if (!clean) return;
    const previous = map.get(clean.merchantKey);
    const previousTime = previous ? Date.parse(previous.updatedAt) : Number.NaN;
    const nextTime = Date.parse(clean.updatedAt);
    if (!previous || (Number.isFinite(nextTime) ? nextTime : 0) >= (Number.isFinite(previousTime) ? previousTime : 0)) {
      map.set(clean.merchantKey, clean);
    }
  };
  remote.forEach(consider);
  local.forEach(consider);
  return [...map.values()]
    .sort((left, right) => left.merchant.localeCompare(right.merchant, 'es'))
    .slice(0, 200);
};
