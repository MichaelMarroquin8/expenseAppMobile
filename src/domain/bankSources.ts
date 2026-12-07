/**
 * Fuentes bancarias / billetera conocidas (Colombia).
 * Mantener alineado con WalletNotificationListenerService.kt y BankSmsReceiver.kt.
 */

export interface BankSourcePreset {
  id: string;
  label: string;
  packages: string[];
  shortCodes: string[];
}

export const BANK_SOURCE_PRESETS: BankSourcePreset[] = [
  {
    id: 'wallet',
    label: 'Google Wallet / Pay',
    packages: [
      'com.google.android.apps.walletnfcrel',
      'com.google.android.gms',
      'com.google.android.apps.nbu.paisa.user',
    ],
    shortCodes: [],
  },
  {
    id: 'bancolombia',
    label: 'Bancolombia',
    packages: ['com.bancolombia.bancolombia'],
    shortCodes: ['85540', '85784'],
  },
  {
    id: 'nu',
    label: 'Nu',
    packages: ['com.nu.production'],
    shortCodes: ['NU'],
  },
  {
    id: 'nequi',
    label: 'Nequi',
    packages: ['com.nequi.MobileApp'],
    shortCodes: ['NEQUI', '4455637'],
  },
  {
    id: 'bbva',
    label: 'BBVA',
    packages: ['com.bbva.bbvacontigo'],
    shortCodes: ['BBVA'],
  },
  {
    id: 'daviplata',
    label: 'Daviplata',
    packages: ['com.davivienda.daviplata'],
    shortCodes: ['DAVIPLATA'],
  },
];

export const DEFAULT_NOTIFICATION_PACKAGES: string[] = [
  ...new Set(BANK_SOURCE_PRESETS.flatMap((p) => p.packages)),
];

export const DEFAULT_BANK_SMS_SHORT_CODES: string[] = [
  ...new Set(BANK_SOURCE_PRESETS.flatMap((p) => p.shortCodes)),
];

export const DEFAULT_ENABLED_BANK_SOURCE_IDS: string[] = BANK_SOURCE_PRESETS.map((p) => p.id);

export const resolveBankSources = (
  enabledIds?: string[],
): { packages: string[]; shortCodes: string[]; enabledIds: string[] } => {
  const ids =
    Array.isArray(enabledIds) && enabledIds.length > 0
      ? enabledIds
      : DEFAULT_ENABLED_BANK_SOURCE_IDS;
  const idSet = new Set(ids);
  const selected = BANK_SOURCE_PRESETS.filter((p) => idSet.has(p.id));
  return {
    enabledIds: ids,
    packages: [...new Set(selected.flatMap((p) => p.packages))],
    shortCodes: [...new Set(selected.flatMap((p) => p.shortCodes))],
  };
};

export const normalizeShortCode = (raw: string): string =>
  raw.trim().replace(/[^A-Za-z0-9]/g, '').toUpperCase();

/**
 * Códigos cortos SMS a escuchar: los de los bancos activos más los códigos
 * personalizados que el usuario agregó manualmente (no los borra al activar/desactivar otro banco).
 */
const cleanShortCodes = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return [];
  const codes: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const code = normalizeShortCode(item);
    if (code.length < 2 || code.length > 40 || codes.includes(code)) continue;
    codes.push(code);
  }
  return codes;
};

const shortCodeTime = (iso?: string): number => {
  if (!iso) return 0;
  const time = Date.parse(iso);
  return Number.isFinite(time) ? time : 0;
};

/**
 * Fusiona los códigos cortos del teléfono y de la nube.
 * Si alguno tiene fecha de edición, gana la lista más nueva (así un borrado también se respeta).
 * Si ninguno la tiene, se conservan los códigos de ambos lados para no perder uno recién agregado.
 */
export const mergeSyncedShortCodes = (
  localCodes: unknown,
  localUpdatedAt: string | undefined,
  cloudCodes: unknown,
  cloudUpdatedAt: string | undefined,
): { codes: string[]; updatedAt?: string } => {
  const local = cleanShortCodes(localCodes);
  const cloud = cleanShortCodes(cloudCodes);
  const localTime = shortCodeTime(localUpdatedAt);
  const cloudTime = shortCodeTime(cloudUpdatedAt);

  if (localTime !== cloudTime) {
    const useLocal = localTime > cloudTime;
    const chosen = useLocal ? local : cloud;
    const fallback = useLocal ? cloud : local;
    if (chosen.length === 0) {
      return { codes: fallback, updatedAt: useLocal ? cloudUpdatedAt : localUpdatedAt };
    }
    return { codes: chosen, updatedAt: useLocal ? localUpdatedAt : cloudUpdatedAt };
  }

  if (localTime > 0) {
    return { codes: local.length > 0 ? local : cloud, updatedAt: localUpdatedAt };
  }

  const codes = [...new Set([...cloud, ...local])];
  return { codes };
};

/**
 * Códigos cortos SMS a escuchar: los de los bancos activos más los códigos
 * personalizados que el usuario agregó manualmente (no los borra al activar/desactivar otro banco).
 */
export const mergeWatchedShortCodes = (
  enabledIds: string[] | undefined,
  persistedShortCodes: unknown,
): string[] => {
  const resolved = resolveBankSources(enabledIds);
  const knownPresetCodes = new Set(
    BANK_SOURCE_PRESETS.flatMap((preset) => preset.shortCodes).map(normalizeShortCode),
  );
  const extras = Array.isArray(persistedShortCodes)
    ? persistedShortCodes
        .filter((code): code is string => typeof code === 'string')
        .map(normalizeShortCode)
        .filter((code) => code.length >= 2 && !knownPresetCodes.has(code))
    : [];
  return [...new Set([...resolved.shortCodes.map(normalizeShortCode), ...extras])];
};

/**
 * Paquetes a escuchar: los de las fuentes activas, más extras que no sean un banco conocido.
 * Así un ajuste guardado antes de agregar Nu o Nequi no se queda solo con Wallet.
 */
export const mergeWatchedPackages = (
  enabledIds: string[] | undefined,
  persistedPackages: unknown,
): string[] => {
  const resolved = resolveBankSources(enabledIds);
  const known = new Set(BANK_SOURCE_PRESETS.flatMap((preset) => preset.packages));
  const extras = Array.isArray(persistedPackages)
    ? persistedPackages.filter(
        (pkg): pkg is string =>
          typeof pkg === 'string' && pkg.trim().length > 0 && !known.has(pkg.trim()),
      )
    : [];
  const packages = [...new Set([...resolved.packages, ...extras.map((pkg) => pkg.trim())])];
  return packages.length > 0 ? packages : [...DEFAULT_NOTIFICATION_PACKAGES];
};

export const packageDisplayName = (packageName: string): string => {
  const preset = BANK_SOURCE_PRESETS.find((p) => p.packages.includes(packageName));
  if (preset) return preset.label;
  if (packageName.includes('wallet') || packageName.includes('gms')) return 'Google Wallet';
  return packageName;
};
