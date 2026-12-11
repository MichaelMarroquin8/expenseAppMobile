export type EntryType = 'income' | 'expense' | 'transfer' | 'card_payment';

export type CardType = 'credit' | 'debit';

/** Tipos de cuenta (Money Tracker–style). Incluye kinds legacy para datos antiguos. */
export type AccountKind =
  | 'default'
  | 'cash'
  | 'debit_card'
  | 'credit_card'
  | 'virtual'
  | 'investment'
  | 'receivable'
  | 'payable'
  | 'bank'
  | 'wallet'
  | 'broker';

export type BudgetStatus = 'safe' | 'warning' | 'over';

export interface PaymentCard {
  id: string;
  alias: string;
  bank: string;
  cardType: CardType;
  last4: string;
  color: string;
  icon: string;
  accountId?: string;
  limit?: number;
  statementDay?: number;
  dueDay?: number;
}

export interface Transaction {
  id: string;
  type: EntryType;
  /** Monto en la moneda predeterminada de la app (balances y reportes). */
  amount: number;
  /** Moneda predeterminada al momento del registro. */
  currency: string;
  /** Monto original digitado si la moneda de entrada fue distinta. */
  originalAmount?: number;
  /** Moneda en la que el usuario digitó el monto. */
  originalCurrency?: string;
  /** Unidades de `currency` por 1 de `originalCurrency`. */
  exchangeRate?: number;
  category: string;
  subcategory?: string;
  note?: string;
  tags: string[];
  paymentMethod: 'cash' | 'transfer' | 'card' | 'wallet';
  cardId?: string;
  accountId?: string;
  destinationAccountId?: string;
  merchant: string;
  occurredAt: string;
  recurring: boolean;
  recurringRule?: 'daily' | 'weekly' | 'monthly';
  /** True cuando el usuario pausó temporalmente este movimiento recurrente sin borrarlo. */
  recurringPaused?: boolean;
  /** Copia generada a partir de un movimiento recurrente. */
  recurringSourceId?: string;
  /** Periodos YYYY-MM-DD que este movimiento ya generó. Evita recrearlos si se borra la copia. */
  generatedPeriods?: string[];
  /** Número de cuotas en compra con tarjeta de crédito (2..60). Omitido o 1 = contado. */
  installmentCount?: number;
  source: 'manual' | 'sms' | 'notification';
  detectionId?: string;
  /** Última edición. Si falta, el movimiento es anterior a la fusión entre dispositivos. */
  updatedAt?: string;
}

/** Borrado que debe propagarse: el otro teléfono no vuelve a subir el movimiento. */
export interface TransactionTombstone {
  id: string;
  deletedAt: string;
}

/** El comercio se repite y la categoría queda propuesta. */
export interface MerchantRule {
  id: string;
  merchantKey: string;
  merchant: string;
  category: string;
  kind: 'expense' | 'income';
  updatedAt: string;
  /** La regla se ocultó. Se conserva para que el otro teléfono no la vuelva a crear. */
  removed?: boolean;
}

export interface FinanceAccount {
  id: string;
  name: string;
  provider: string;
  kind: AccountKind;
  /** Saldo (activo) o deuda (pasivo). En inversión es el valor de mercado de las acciones. */
  balance: number;
  currency: string;
  color: string;
  icon?: string;
  note?: string;
  /** Últimos 4 de la cuenta, para emparejar SMS como “cuenta *1750”. */
  last4?: string;
  excludeFromTotal?: boolean;
  /** Ticker legado, cuando la cuenta era una sola acción. Se migra a `InvestmentHolding`. */
  symbol?: string;
  /** Cantidad legada de acciones o fracciones. Se migra a `InvestmentHolding`. */
  quantity?: number;
  lastPrice?: number;
  priceCurrency?: string;
  priceUpdatedAt?: string;
  /** Última edición de la ficha. Sirve para mezclar dos teléfonos. */
  updatedAt?: string;
}

/** Una acción o fracción comprada dentro de una cuenta de inversión (Hapi, XTB, Trii). */
export interface InvestmentHolding {
  id: string;
  accountId: string;
  /** Nombre visible, por ejemplo Apple. Si falta, se muestra el ticker. */
  name: string;
  /** Ticker de mercado (Yahoo), por ejemplo AAPL, SPY o BTC-USD. En Trii puede ser CSPXCO o NUCO. */
  symbol: string;
  /** Acciones enteras (2 en Trii) o fracción (0.51179 en Hapi). */
  quantity: number;
  /** Precio de una acción. Si anotaste el valor de la posición, es valor / cantidad. */
  lastPrice?: number;
  /** Dinero pagado por toda la posición, en `priceCurrency`. Sirve para la ganancia. */
  costBasis?: number;
  priceCurrency?: string;
  priceUpdatedAt?: string;
  note?: string;
}

/** Abono sobre un préstamo de una cuenta por cobrar. */
export interface ReceivablePayment {
  id: string;
  amount: number;
  occurredAt: string;
  note?: string;
}

/**
 * Una parte de una cuenta por cobrar: a quién se le prestó, cuánto y cuándo,
 * más los abonos que ya recibió esa deuda.
 */
export interface ReceivableDebt {
  id: string;
  accountId: string;
  personName: string;
  /** Monto original prestado. */
  principal: number;
  /** Fecha del préstamo (ISO). */
  lentAt: string;
  note?: string;
  /** ID del gasto compartido que originó esta deuda (cuando se dividió desde un movimiento). */
  sourceTransactionId?: string;
  payments: ReceivablePayment[];
  /** Última edición del monto o de los abonos. Si falta, la deuda es anterior a la fusión entre dispositivos. */
  updatedAt?: string;
}

export interface Budget {
  id: string;
  category: string;
  limit: number;
  monthKey: string;
  /** Última edición. Si falta, el presupuesto es anterior a la fusión entre dispositivos. */
  updatedAt?: string;
}

export interface SavingsGoal {
  id: string;
  title: string;
  targetAmount: number;
  currentAmount: number;
  targetDate?: string;
  autoContribution?: number;
  /** Mes YYYY-MM en el que ya se aplicó el aporte automático. */
  lastAutoAppliedMonth?: string;
}

export interface SmsDetection {
  id: string;
  sender?: string;
  trustedSource: boolean;
  channel: 'sms' | 'email' | 'notification';
  /** `in` cuando el aviso es plata recibida. Si falta, se registra como gasto. */
  direction?: 'in' | 'out';
  rawMessage: string;
  bank?: string;
  amount?: number;
  merchant?: string;
  occurredAt?: string;
  /** Últimos 4 de una tarjeta. */
  last4?: string;
  /** Últimos 4 de la cuenta de origen, cuando el SMS es una transferencia o un QR. */
  accountLast4?: string;
  /** Cuenta elegida manualmente desde el Inbox antes de confirmar. */
  accountId?: string;
  /** True si el usuario eligió explícitamente confirmar sin cuenta desde el Inbox. */
  accountCleared?: boolean;
  categoryGuess?: string;
  /** True si el usuario editó la categoría manualmente en el Inbox. */
  categoryEdited?: boolean;
  /** Comercio original detectado por el banco antes de renombrarlo manualmente. */
  originalMerchant?: string;
  /** Número de cuotas elegido desde el Inbox para compras con tarjeta de crédito. */
  installmentCount?: number;
  cardId?: string;
  status: 'pending' | 'accepted' | 'discarded';
  /** Fecha ISO en la que se confirmó o descartó, usada para fusión nube y orden del historial. */
  resolvedAt?: string;
  duplicate: boolean;
}

/** Foto mensual del patrimonio neto para graficar la evolución a 6 y 12 meses. */
export interface NetWorthSnapshot {
  /** Clave YYYY-MM (ej. "2026-12"). */
  monthKey: string;
  assets: number;
  liabilities: number;
  liquid: number;
  net: number;
  currency: string;
  capturedAt: string;
}

export interface AppSettings {
  currency: string;
  colorScheme: 'light' | 'dark' | 'system';
  remindersEnabled: boolean;
  /** Oculta el patrimonio del inicio. El ojo de esa tarjeta lo alterna. */
  balancesHidden: boolean;
  /** Última vez que se tocó el ojo. Evita que una nube vieja vuelva a ocultar los saldos. */
  balancesHiddenUpdatedAt?: string;
  /** IDs de presets en bankSources (wallet, bancolombia, nu, …). */
  enabledBankSourceIds: string[];
  /** Short codes / remitentes SMS activos (derivados + editables). */
  bankSmsShortCodes: string[];
  /** Última edición de la lista de códigos cortos. Sirve para no perder altas al sincronizar. */
  bankSmsShortCodesUpdatedAt?: string;
  /** Paquetes Android de notificaciones a escuchar. */
  notificationPackages: string[];
  /** Guarda rechazos del filtro de pagos (solo Android nativo). */
  bridgeDebugEnabled: boolean;
  /** Poll SMS en background vía WorkManager (~15 min). */
  backgroundSyncEnabled: boolean;
  /** Pide PIN o biometría al abrir y al volver del fondo. El PIN no sale del teléfono. */
  appLockEnabled: boolean;
  /** Si el teléfono tiene biometría, la ofrece antes del PIN. */
  appLockBiometric: boolean;
}
