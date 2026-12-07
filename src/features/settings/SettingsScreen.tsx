import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useMemo, useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, Share, StyleSheet, Switch, Text, View } from 'react-native';
import { showAppAlert } from '../../core/ui/appAlert';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '../../app/navigation/types';
import { KeyboardSafeScroll } from '../../components/KeyboardSafeScroll';
import { ConfirmModal, Field, PremiumCard, Screen, SectionTitle, SheetHandle } from '../../components/ui';
import { findCurrency, formatCurrencyLabel } from '../../core/constants/currencies';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import {
  BANK_SOURCE_PRESETS,
  normalizeShortCode,
  resolveBankSources,
} from '../../domain/bankSources';
import {
  backupToJson,
  type BackupParseResult,
  parseAndValidateBackup,
  transactionsToCsv,
} from '../../domain/exportFinance';
import { buildScheduledReminderPlan } from '../../domain/reminderSchedule';
import { AuthForm } from '../auth/AuthScreen';
import { useAuth } from '../auth/AuthProvider';
import { type AiConfigState, getAiProviderMeta, loadAiConfig } from '../ai/aiConfigStore';
import {
  getReminderPermissionStatus,
  type ReminderPermissionState,
  requestReminderPermission,
  sendTestReminderNotification,
} from '../reminders/scheduleFinanceReminders';
import { clearNativeRejectionLog } from '../sms/androidNotificationAuto';
import { useCaptureBridge } from '../sms/CaptureBridgeProvider';
import { useFinanceStore } from '../../store/useFinanceStore';
import { AppLockCard } from '../lock/AppLockCard';

const THEME_MODES = [
  { id: 'light', label: 'Claro' },
  { id: 'dark', label: 'Oscuro' },
  { id: 'system', label: 'Sistema' },
] as const;

const MODULES = [
  { label: 'Gráficos y evolución', icon: 'pie-chart-outline' as const, route: 'Insights' as const },
  { label: 'Cuentas', icon: 'wallet-outline' as const, route: 'Accounts' as const },
  { label: 'Tarjetas', icon: 'card-outline' as const, route: 'Cards' as const },
  { label: 'Recurrentes y fijos', icon: 'repeat-outline' as const, route: 'Recurring' as const },
  { label: 'Categorías', icon: 'grid-outline' as const, route: 'Categories' as const },
  { label: 'Comercios', icon: 'storefront-outline' as const, route: 'MerchantRules' as const },
  { label: 'Presupuestos', icon: 'stats-chart-outline' as const, route: 'Budgets' as const },
  { label: 'Metas de ahorro', icon: 'flag-outline' as const, route: 'Goals' as const },
] as const;

const formatTs = (ms: number | null | undefined): string => {
  if (!ms || ms <= 0) return '—';
  return new Date(ms).toLocaleString('es-CO');
};

export function SettingsScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const navigation = useAppNavigation();
  const { user, isConfigured, signOutCurrent, syncStatus, syncError, lastSyncedAt, checkAndSync } = useAuth();
  const { settings, cards, accounts, goals, transactions, budgets, updateSettings, restoreFromBackup } = useFinanceStore(
    useShallow((state) => ({
      settings: state.settings,
      cards: state.cards,
      accounts: state.accounts,
      goals: state.goals,
      transactions: state.transactions,
      budgets: state.budgets,
      updateSettings: state.updateSettings,
      restoreFromBackup: state.restoreFromBackup,
    })),
  );
  const bridge = useCaptureBridge();
  const [accountOpen, setAccountOpen] = useState(false);
  const [detectionOpen, setDetectionOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importRaw, setImportRaw] = useState('');
  const [importResult, setImportResult] = useState<BackupParseResult | null>(null);
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [aiConfig, setAiConfig] = useState<AiConfigState | null>(null);
  const [reminderPerm, setReminderPerm] = useState<ReminderPermissionState>('undetermined');
  const [testingReminder, setTestingReminder] = useState(false);
  const [newShortCode, setNewShortCode] = useState('');
  const [shortCodeError, setShortCodeError] = useState<string | null>(null);

  const handleAddShortCode = () => {
    const clean = normalizeShortCode(newShortCode);
    if (clean.length < 2) {
      setShortCodeError('Escribe al menos 2 letras o números (ej. 85540 o 89123).');
      return;
    }
    if (settings.bankSmsShortCodes.some((code) => normalizeShortCode(code) === clean)) {
      setShortCodeError(`El código ${clean} ya está en la lista.`);
      return;
    }
    setShortCodeError(null);
    updateSettings({ bankSmsShortCodes: [...settings.bankSmsShortCodes, clean] });
    setNewShortCode('');
    if (bridge.smsEnabled) {
      setTimeout(() => {
        void bridge.runSmsSync();
      }, 250);
    }
  };

  const handleRemoveShortCode = (target: string) => {
    const next = settings.bankSmsShortCodes.filter((code) => code !== target);
    if (next.length === 0) {
      showAppAlert(
        'Mínimo un código',
        'Mantén al menos un remitente SMS activo o usa "Restaurar predeterminados".',
      );
      return;
    }
    setShortCodeError(null);
    updateSettings({ bankSmsShortCodes: next });
  };

  const handleResetShortCodes = () => {
    const resolved = resolveBankSources(settings.enabledBankSourceIds);
    setShortCodeError(null);
    updateSettings({ bankSmsShortCodes: resolved.shortCodes });
  };

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void loadAiConfig().then((loaded) => {
        if (active) setAiConfig(loaded);
      });
      void getReminderPermissionStatus().then((status) => {
        if (active) setReminderPerm(status);
      });
      return () => {
        active = false;
      };
    }, []),
  );

  const scheduledReminders = useMemo(
    () =>
      buildScheduledReminderPlan({
        enabled: settings.remindersEnabled,
        currency: settings.currency,
        cards,
        accounts,
        goals,
        transactions,
        budgets,
      }),
    [accounts, budgets, cards, goals, settings.currency, settings.remindersEnabled, transactions],
  );

  const handleEnableReminderPermission = async () => {
    if (reminderPerm === 'denied') {
      await Linking.openSettings().catch(() => undefined);
      return;
    }
    const granted = await requestReminderPermission();
    setReminderPerm(granted ? 'granted' : 'denied');
  };

  const handleTestReminder = async () => {
    setTestingReminder(true);
    try {
      const ok = await sendTestReminderNotification();
      setReminderPerm(ok ? 'granted' : await getReminderPermissionStatus());
      if (!ok) {
        showAppAlert(
          'Permiso requerido',
          'Activa las notificaciones de ExpenseApp en los ajustes de Android para recibir recordatorios.',
          [
            { text: 'Cancelar', style: 'cancel' },
            { text: 'Abrir ajustes', onPress: () => void Linking.openSettings() },
          ],
        );
      }
    } finally {
      setTestingReminder(false);
    }
  };

  const aiStatusLabel = aiConfig
    ? aiConfig.hasKey[aiConfig.provider]
      ? `${getAiProviderMeta(aiConfig.provider).label} · activa`
      : `${getAiProviderMeta(aiConfig.provider).label} · sin API key`
    : 'Configurar Gemini, OpenAI o Claude';

  const resetImportModal = () => {
    setImportOpen(false);
    setImportRaw('');
    setImportResult(null);
    setConfirmReplaceOpen(false);
  };

  const handleAnalyzeBackup = () => {
    setImportResult(parseAndValidateBackup(importRaw));
  };

  const applyBackup = (mode: 'merge' | 'replace') => {
    if (!importResult || !importResult.ok) return;
    const { backup } = importResult;
    restoreFromBackup(backup, mode);
    resetImportModal();
    showAppAlert(
      mode === 'merge' ? 'Respaldo combinado' : 'Respaldo restaurado',
      `Se ${mode === 'merge' ? 'combinaron' : 'restauraron'} ${backup.accounts.length} cuentas y ${backup.transactions.length} movimientos.`,
    );
  };

  const toggleBankSource = (sourceId: string) => {
    const enabled = new Set(settings.enabledBankSourceIds);
    if (enabled.has(sourceId)) {
      if (enabled.size <= 1) return;
      enabled.delete(sourceId);
    } else {
      enabled.add(sourceId);
    }
    updateSettings({ enabledBankSourceIds: [...enabled] });
  };

  const selectedCurrency = findCurrency(settings.currency);
  const currencySubtitle = selectedCurrency
    ? formatCurrencyLabel(selectedCurrency)
    : settings.currency;

  const walletLabel = !bridge.notifAvailable
    ? 'No disponible'
    : bridge.walletListening
      ? 'Activo'
      : bridge.walletAccess
        ? 'Activar'
        : 'Dar acceso';

  const smsLabel = !bridge.smsAvailable
    ? 'No disponible'
    : bridge.smsEnabled
      ? 'Activo'
      : 'Activar';

  const syncVisual = !user
    ? {
        icon: 'cloud-outline' as const,
        color: theme.textMuted,
        label: 'Inicia sesión para sincronizar en la nube.',
      }
    : syncStatus === 'checking'
      ? { icon: 'sync-outline' as const, color: theme.primary, label: 'Sincronizando…' }
      : syncStatus === 'synced'
        ? {
            icon: 'cloud-done-outline' as const,
            color: theme.success,
            label: lastSyncedAt ? `Al día · ${formatTs(lastSyncedAt)}` : 'Al día',
          }
        : syncStatus === 'out-of-sync'
          ? {
              icon: 'cloud-upload-outline' as const,
              color: theme.warning,
              label: 'Cambios locales pendientes.',
            }
          : syncStatus === 'error'
            ? {
                icon: 'cloud-offline-outline' as const,
                color: theme.danger,
                label: syncError ?? 'No se pudo sincronizar.',
              }
            : {
                icon: 'cloud-outline' as const,
                color: theme.textMuted,
                label: 'Sin comprobar.',
              };

  const syncButtonLabel = !user
    ? 'Iniciar sesión'
    : syncStatus === 'checking'
      ? 'Comprobando…'
      : syncStatus === 'synced'
        ? 'Comprobar de nuevo'
        : 'Sincronizar ahora';

  return (
    <Screen>
      <KeyboardSafeScroll
        contentContainerStyle={[
          styles.container,
          { paddingBottom: Math.max(insets.bottom + 88, 100) },
        ]}
      >
        <SectionTitle title="Más" subtitle="Módulos, nube y preferencias" />

        {/* Módulos primero: acceso frecuente */}
        <Text style={[styles.groupLabel, { color: theme.textMuted }]}>MÓDULOS</Text>
        <PremiumCard style={styles.flushCard}>
          {MODULES.map((item, index) => (
            <Pressable
              key={item.route}
              android_ripple={null}
              style={({ pressed }) => [
                styles.navRow,
                index > 0 && { borderTopWidth: 1, borderTopColor: theme.border },
                pressed && styles.pressedSoft,
              ]}
              onPress={() => navigation.navigate(item.route)}
            >
              <View style={styles.navLeft}>
                <Ionicons name={item.icon} size={18} color={theme.textMuted} />
                <Text style={[styles.rowTitle, { color: theme.text }]}>{item.label}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
            </Pressable>
          ))}
        </PremiumCard>

        <Text style={[styles.groupLabel, { color: theme.textMuted }]}>INTELIGENCIA ARTIFICIAL</Text>
        <PremiumCard style={styles.flushCard}>
          <Pressable
            android_ripple={null}
            style={({ pressed }) => [styles.navRow, pressed && styles.pressedSoft]}
            onPress={() => navigation.navigate('AiAnalyst')}
          >
            <View style={styles.navLeft}>
              <Ionicons name="sparkles-outline" size={18} color={theme.primary} />
              <View style={styles.navText}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>Analista financiero IA</Text>
                <Text style={[styles.note, { color: theme.textMuted }]}>
                  Diagnóstico del mes, gastos hormiga y preguntas
                </Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
          </Pressable>
          <View style={[styles.divider, { backgroundColor: theme.border }]} />
          <Pressable
            android_ripple={null}
            style={({ pressed }) => [styles.navRow, pressed && styles.pressedSoft]}
            onPress={() => navigation.navigate('AiSettings')}
          >
            <View style={styles.navLeft}>
              <Ionicons name="key-outline" size={18} color={theme.textMuted} />
              <View style={styles.navText}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>Proveedor y API Key</Text>
                <Text
                  style={[
                    styles.note,
                    {
                      color:
                        aiConfig && aiConfig.hasKey[aiConfig.provider]
                          ? theme.success
                          : theme.textMuted,
                    },
                  ]}
                >
                  {aiStatusLabel}
                </Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
          </Pressable>
        </PremiumCard>

        <Text style={[styles.groupLabel, { color: theme.textMuted }]}>CUENTA Y NUBE</Text>
        <PremiumCard style={styles.flushCard}>
          {user ? (
            <View style={styles.cardPad}>
              <View style={styles.syncHeader}>
                <View style={styles.navText}>
                  <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                    {user.email ?? 'Sesión iniciada'}
                  </Text>
                  <Text style={[styles.note, { color: syncVisual.color }]}>{syncVisual.label}</Text>
                </View>
                <Ionicons name={syncVisual.icon} size={20} color={syncVisual.color} />
              </View>
              <View style={styles.cloudActions}>
                <Pressable
                  android_ripple={null}
                  disabled={syncStatus === 'checking'}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    { backgroundColor: theme.text },
                    syncStatus === 'checking' && styles.busy,
                    pressed && styles.pressed,
                  ]}
                  onPress={() => void checkAndSync()}
                >
                  <Text style={[styles.primaryBtnText, { color: theme.background }]}>
                    {syncButtonLabel}
                  </Text>
                </Pressable>
                <Pressable
                  android_ripple={null}
                  style={({ pressed }) => [
                    styles.outlineBtn,
                    { borderColor: theme.border },
                    pressed && styles.pressed,
                  ]}
                  onPress={() => void signOutCurrent()}
                >
                  <Text style={[styles.outlineBtnText, { color: theme.textMuted }]}>Salir</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.cardPad}>
              <Pressable
                android_ripple={null}
                style={({ pressed }) => [styles.disclosureHeader, pressed && styles.pressedSoft]}
                onPress={() => setAccountOpen((open) => !open)}
              >
                <View style={styles.navText}>
                  <Text style={[styles.rowTitle, { color: theme.text }]}>Iniciar sesión</Text>
                  {accountOpen ? null : (
                    <Text style={[styles.note, { color: theme.textMuted }]}>
                      Sincroniza cuentas y movimientos entre dispositivos.
                    </Text>
                  )}
                </View>
                <Ionicons
                  name={accountOpen ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={theme.textMuted}
                />
              </Pressable>
              {accountOpen ? (
                isConfigured ? (
                  <AuthForm />
                ) : (
                  <Text style={[styles.note, { color: theme.textMuted, marginTop: 8 }]}>
                    El inicio de sesión no está disponible en esta compilación.
                  </Text>
                )
              ) : null}
            </View>
          )}
        </PremiumCard>

        <Text style={[styles.groupLabel, { color: theme.textMuted }]}>PREFERENCIAS</Text>
        <PremiumCard style={styles.flushCard}>
          <View style={styles.cardPad}>
            <Text style={[styles.rowTitle, { color: theme.text }]}>Tema</Text>
            <View style={styles.themeRow}>
              {THEME_MODES.map((mode) => {
                const active = settings.colorScheme === mode.id;
                return (
                  <Pressable
                    key={mode.id}
                    android_ripple={null}
                    onPress={() => updateSettings({ colorScheme: mode.id })}
                    style={[
                      styles.segmentBtn,
                      { borderColor: active ? theme.text : theme.border },
                      active && { backgroundColor: theme.text },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        { color: active ? theme.background : theme.textMuted },
                      ]}
                    >
                      {mode.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={[styles.divider, { backgroundColor: theme.border }]} />

          <Pressable
            android_ripple={null}
            style={({ pressed }) => [styles.navRow, pressed && styles.pressedSoft]}
            onPress={() => navigation.navigate('CurrencySelect')}
          >
            <View style={styles.navText}>
              <Text style={[styles.rowTitle, { color: theme.text }]}>Moneda</Text>
              <Text style={[styles.note, { color: theme.textMuted }]} numberOfLines={1}>
                {currencySubtitle}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
          </Pressable>

          <View style={[styles.divider, { backgroundColor: theme.border }]} />

          <View style={styles.navRow}>
            <View style={styles.navText}>
              <Text style={[styles.rowTitle, { color: theme.text }]}>Recordatorios</Text>
              <Text style={[styles.note, { color: theme.textMuted }]}>
                Tarjetas (2d antes), gastos fijos, presupuestos y metas · 9:00 a. m.
              </Text>
            </View>
            <Switch
              value={settings.remindersEnabled}
              onValueChange={(value) => {
                updateSettings({ remindersEnabled: value });
                if (value) {
                  void requestReminderPermission().then((granted) =>
                    setReminderPerm(granted ? 'granted' : 'denied'),
                  );
                }
              }}
            />
          </View>

          {settings.remindersEnabled ? (
            <View style={[styles.reminderMetaBox, { borderTopColor: theme.border }]}>
              <View style={styles.reminderStatusRow}>
                <Text
                  style={[
                    styles.note,
                    tabularNums,
                    {
                      color:
                        reminderPerm === 'denied'
                          ? theme.warning
                          : theme.textMuted,
                      flex: 1,
                    },
                  ]}
                >
                  {reminderPerm === 'denied'
                    ? 'Notificaciones bloqueadas en Android'
                    : reminderPerm === 'unavailable'
                      ? `${scheduledReminders.length} avisos calculados`
                      : `${scheduledReminders.length} avisos programados`}
                </Text>

                {reminderPerm === 'denied' || reminderPerm === 'undetermined' ? (
                  <Pressable
                    onPress={() => void handleEnableReminderPermission()}
                    hitSlop={8}
                    style={[styles.reminderSmallBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
                  >
                    <Text style={[styles.reminderSmallBtnText, { color: theme.text }]}>
                      {reminderPerm === 'denied' ? 'Ajustes' : 'Permitir'}
                    </Text>
                  </Pressable>
                ) : null}

                {reminderPerm !== 'unavailable' ? (
                  <Pressable
                    disabled={testingReminder}
                    onPress={() => void handleTestReminder()}
                    hitSlop={8}
                    style={[styles.reminderSmallBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
                  >
                    <Text style={[styles.reminderSmallBtnText, { color: theme.text }]}>
                      {testingReminder ? 'Enviando…' : 'Probar aviso'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              {scheduledReminders.length > 0 ? (
                <View style={styles.reminderPreviewList}>
                  {scheduledReminders.slice(0, 3).map((item) => {
                    const dayStr = item.fireAt.toLocaleDateString('es-CO', {
                      day: 'numeric',
                      month: 'short',
                    });
                    return (
                      <View key={item.identifier} style={styles.reminderPreviewRow}>
                        <Text style={[styles.reminderPreviewTitle, { color: theme.text }]} numberOfLines={1}>
                          {item.title}
                        </Text>
                        <Text style={[styles.reminderPreviewDate, tabularNums, { color: theme.textMuted }]}>
                          {dayStr} · 9:00 a. m.
                        </Text>
                      </View>
                    );
                  })}
                </View>
              ) : null}
            </View>
          ) : null}
        </PremiumCard>

        <Text style={[styles.groupLabel, { color: theme.textMuted }]}>SEGURIDAD</Text>
        <AppLockCard />

        <Text style={[styles.groupLabel, { color: theme.textMuted }]}>CAPTURA AUTOMÁTICA</Text>
        <PremiumCard>
          <Pressable
            android_ripple={null}
            style={({ pressed }) => [styles.disclosureHeader, pressed && styles.pressedSoft]}
            onPress={() => setDetectionOpen((open) => !open)}
          >
            <View style={styles.navText}>
              <Text style={[styles.rowTitle, { color: theme.text }]}>Bancos y lectura nativa</Text>
              {detectionOpen ? null : (
                <Text style={[styles.note, { color: theme.textMuted }]}>
                  Notificaciones: {walletLabel} · SMS: {smsLabel}
                </Text>
              )}
            </View>
            <Ionicons
              name={detectionOpen ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={theme.textMuted}
            />
          </Pressable>

          {detectionOpen ? (
            <View style={{ marginTop: 12 }}>
              <Text style={[styles.note, { color: theme.textMuted, marginBottom: 10 }]}>
                Cada pago detectado aparece en Pendientes y en el aviso del sistema.
              </Text>
              <View style={styles.row}>
                {BANK_SOURCE_PRESETS.map((preset) => {
                  const active = settings.enabledBankSourceIds.includes(preset.id);
                  return (
                    <Pressable
                      key={preset.id}
                      android_ripple={null}
                      onPress={() => toggleBankSource(preset.id)}
                      style={[
                        styles.chip,
                        { borderColor: active ? theme.text : theme.border },
                        active && { backgroundColor: theme.text },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          { color: active ? theme.background : theme.textMuted },
                        ]}
                      >
                        {preset.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={[styles.cardDivider, { backgroundColor: theme.border }]} />

              <View style={styles.captureRow}>
                <View style={styles.navText}>
                  <Text style={[styles.rowTitle, { color: theme.text }]}>Notificaciones</Text>
                  <Text style={[styles.note, { color: theme.textMuted }]}>
                    Wallet, Nu, Nequi y bancos activos.
                  </Text>
                  {bridge.walletLastSync ? (
                    <Text style={[styles.note, { color: theme.textMuted }]}>
                      Última lectura {bridge.walletLastSync}
                    </Text>
                  ) : null}
                </View>
                <Pressable
                  android_ripple={null}
                  disabled={!bridge.notifAvailable || bridge.walletListening}
                  onPress={() => void bridge.enableWalletAuto()}
                  style={[
                    styles.pill,
                    {
                      backgroundColor: bridge.walletListening ? `${theme.success}20` : theme.text,
                    },
                    !bridge.notifAvailable && { backgroundColor: theme.border },
                  ]}
                >
                  <Text
                    style={[
                      styles.pillText,
                      { color: bridge.walletListening ? theme.success : theme.background },
                      !bridge.notifAvailable && { color: theme.textMuted },
                    ]}
                  >
                    {walletLabel}
                  </Text>
                </Pressable>
              </View>
              {bridge.notifAvailable ? (
                <Pressable
                  android_ripple={null}
                  disabled={bridge.walletSyncing}
                  onPress={() => void bridge.runWalletSync()}
                  style={styles.textAction}
                >
                  <Text style={[styles.textActionLabel, { color: theme.primary }]}>
                    {bridge.walletSyncing ? 'Sincronizando…' : 'Sincronizar notificaciones'}
                  </Text>
                </Pressable>
              ) : null}
              {bridge.walletError ? (
                <Text style={[styles.note, { color: theme.warning }]}>{bridge.walletError}</Text>
              ) : null}

              <View style={[styles.cardDivider, { backgroundColor: theme.border, marginTop: 12 }]} />

              <View style={styles.captureRow}>
                <View style={styles.navText}>
                  <Text style={[styles.rowTitle, { color: theme.text }]}>SMS bancario</Text>
                  <Text style={[styles.note, { color: theme.textMuted }]}>
                    Respaldo cuando el pago no pasa por Wallet.
                  </Text>
                  {bridge.smsLastSync ? (
                    <Text style={[styles.note, { color: theme.textMuted }]}>
                      Última lectura {bridge.smsLastSync}
                    </Text>
                  ) : null}
                </View>
                <Pressable
                  android_ripple={null}
                  disabled={!bridge.smsAvailable || bridge.smsEnabled}
                  onPress={() => void bridge.enableSmsAuto()}
                  style={[
                    styles.pill,
                    { backgroundColor: bridge.smsEnabled ? `${theme.success}20` : theme.text },
                    !bridge.smsAvailable && { backgroundColor: theme.border },
                  ]}
                >
                  <Text
                    style={[
                      styles.pillText,
                      { color: bridge.smsEnabled ? theme.success : theme.background },
                      !bridge.smsAvailable && { color: theme.textMuted },
                    ]}
                  >
                    {smsLabel}
                  </Text>
                </Pressable>
              </View>
              {bridge.smsAvailable ? (
                <Pressable
                  android_ripple={null}
                  disabled={bridge.smsSyncing}
                  onPress={() => void bridge.runSmsSync()}
                  style={styles.textAction}
                >
                  <Text style={[styles.textActionLabel, { color: theme.primary }]}>
                    {bridge.smsSyncing ? 'Sincronizando…' : 'Sincronizar SMS'}
                  </Text>
                </Pressable>
              ) : null}
              {bridge.smsError ? (
                <Text style={[styles.note, { color: theme.warning }]}>{bridge.smsError}</Text>
              ) : null}

              <View style={[styles.cardDivider, { backgroundColor: theme.border, marginTop: 12 }]} />

              <View style={styles.shortCodesHeader}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>Códigos cortos SMS</Text>
                <Pressable hitSlop={8} onPress={handleResetShortCodes}>
                  <Text style={[styles.resetCodesLink, { color: theme.primary }]}>
                    Restaurar
                  </Text>
                </Pressable>
              </View>
              <Text style={[styles.note, { color: theme.textMuted, marginBottom: 10 }]}>
                Agrega o quita remitentes cuando tu banco rote de número (ej. 85540, 89123 o BANCOLOMBIA).
              </Text>

              <View style={styles.row}>
                {settings.bankSmsShortCodes.map((code) => (
                  <Pressable
                    key={code}
                    accessibilityRole="button"
                    accessibilityLabel={`Eliminar código ${code}`}
                    onPress={() => handleRemoveShortCode(code)}
                    style={({ pressed }) => [
                      styles.codeChip,
                      { borderColor: theme.border, backgroundColor: theme.background },
                      pressed && styles.pressedSoft,
                    ]}
                  >
                    <Text style={[styles.codeChipText, tabularNums, { color: theme.text }]}>
                      {code}
                    </Text>
                    <Ionicons name="close" size={13} color={theme.textMuted} />
                  </Pressable>
                ))}
              </View>

              <View style={styles.addCodeRow}>
                <Field
                  value={newShortCode}
                  onChangeText={(value) => {
                    setNewShortCode(value);
                    if (shortCodeError) setShortCodeError(null);
                  }}
                  onSubmitEditing={handleAddShortCode}
                  returnKeyType="done"
                  autoCapitalize="characters"
                  autoCorrect={false}
                  placeholder="Ej. 89123 o BANCOLOMBIA"
                  style={[
                    styles.addCodeInput,
                    { color: theme.text, borderColor: theme.border, backgroundColor: theme.background },
                  ]}
                />
                <Pressable
                  onPress={handleAddShortCode}
                  style={({ pressed }) => [
                    styles.addCodeBtn,
                    { backgroundColor: theme.text },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.addCodeBtnText, { color: theme.background }]}>Agregar</Text>
                </Pressable>
              </View>
              {shortCodeError ? (
                <Text style={[styles.note, { color: theme.danger, marginTop: 6 }]}>
                  {shortCodeError}
                </Text>
              ) : null}

              {!bridge.notifAvailable && !bridge.smsAvailable ? (
                <Text style={[styles.note, { color: theme.textMuted, marginTop: 8 }]}>
                  En este dispositivo no hay módulo nativo. Puedes pegar un mensaje en Pendientes.
                </Text>
              ) : null}

              <Pressable
                android_ripple={null}
                style={styles.disclosure}
                onPress={() => setDiagnosticsOpen((open) => !open)}
              >
                <Text style={[styles.rowTitle, { color: theme.text }]}>Diagnóstico</Text>
                <Ionicons
                  name={diagnosticsOpen ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={theme.textMuted}
                />
              </Pressable>

              {diagnosticsOpen ? (
                <View>
                  <View style={styles.toggleRow}>
                    <View style={styles.navText}>
                      <Text style={[styles.rowTitle, { color: theme.text }]}>Guardar rechazos</Text>
                      <Text style={[styles.note, { color: theme.textMuted }]}>
                        Conserva lo que el filtro descarta.
                      </Text>
                    </View>
                    <Switch
                      value={settings.bridgeDebugEnabled}
                      onValueChange={(value) => updateSettings({ bridgeDebugEnabled: value })}
                    />
                  </View>
                  <View style={[styles.toggleRow, { marginTop: 12 }]}>
                    <View style={styles.navText}>
                      <Text style={[styles.rowTitle, { color: theme.text }]}>Segundo plano</Text>
                      <Text style={[styles.note, { color: theme.textMuted }]}>
                        Revisa SMS cada 15 min con la app cerrada.
                      </Text>
                    </View>
                    <Switch
                      value={settings.backgroundSyncEnabled}
                      onValueChange={(value) => updateSettings({ backgroundSyncEnabled: value })}
                    />
                  </View>
                  <Pressable
                    android_ripple={null}
                    style={styles.textAction}
                    onPress={() => void bridge.refreshStatus()}
                  >
                    <Text style={[styles.textActionLabel, { color: theme.primary }]}>Actualizar estado</Text>
                  </Pressable>
                  <Text style={[styles.note, { color: theme.textMuted }]}>
                    {bridge.notifStatus || bridge.smsStatus
                      ? `Notificaciones: acceso ${bridge.notifStatus?.accessEnabled ? 'sí' : 'no'} · última ${formatTs(bridge.notifStatus?.lastCapturedAt)}\nSMS: lectura ${bridge.smsStatus?.readPermission ? 'sí' : 'no'} · última ${formatTs(bridge.smsStatus?.lastCapturedAt)}`
                      : 'Estado nativo no disponible en este dispositivo.'}
                  </Text>
                  <Text style={[styles.note, { color: theme.textMuted }]}>
                    SMS: {settings.bankSmsShortCodes.join(', ') || 'ninguno'} · Apps:{' '}
                    {settings.notificationPackages.length}
                  </Text>
                  {settings.bridgeDebugEnabled && (bridge.notifStatus?.rejections.length ?? 0) > 0 ? (
                    <View style={{ marginTop: 10, gap: 6 }}>
                      <Text style={[styles.rowTitle, { color: theme.text }]}>
                        Rechazos recientes ({bridge.notifStatus!.rejections.length})
                      </Text>
                      {bridge.notifStatus!.rejections.slice(0, 5).map((rej, index) => (
                        <Text key={`${rej.at}-${index}`} style={[styles.note, { color: theme.textMuted }]}>
                          score {rej.score ?? 0} · {rej.packageName ?? '?'} ·{' '}
                          {(rej.reasons ?? []).join(', ') || 'sin señales'}
                        </Text>
                      ))}
                      <Pressable
                        android_ripple={null}
                        onPress={() => {
                          void clearNativeRejectionLog().then(() => bridge.refreshStatus());
                        }}
                      >
                        <Text style={[styles.textActionLabel, { color: theme.warning }]}>Limpiar rechazos</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}
        </PremiumCard>

        <Text style={[styles.groupLabel, { color: theme.textMuted }]}>RESPALDO</Text>
        <PremiumCard style={styles.flushCard}>
          <Pressable
            android_ripple={null}
            style={({ pressed }) => [styles.navRow, pressed && styles.pressedSoft]}
            onPress={() => {
              const state = useFinanceStore.getState();
              const csv = transactionsToCsv(state.transactions, state.accounts);
              void Share.share({ title: 'Movimientos', message: csv }).catch(() => {
                showAppAlert('Exportar', 'No se pudieron compartir los movimientos.');
              });
            }}
          >
            <View style={styles.navLeft}>
              <Ionicons name="document-text-outline" size={18} color={theme.textMuted} />
              <Text style={[styles.rowTitle, { color: theme.text }]}>Exportar movimientos (CSV)</Text>
            </View>
            <Ionicons name="share-outline" size={16} color={theme.textMuted} />
          </Pressable>
          <View style={[styles.divider, { backgroundColor: theme.border }]} />
          <Pressable
            android_ripple={null}
            style={({ pressed }) => [styles.navRow, pressed && styles.pressedSoft]}
            onPress={() => {
              const state = useFinanceStore.getState();
              const json = backupToJson({
                exportedAt: new Date().toISOString(),
                onboardingDone: state.onboardingDone,
                transactionCategories: state.transactionCategories,
                incomeCategories: state.incomeCategories,
                categoryIcons: state.categoryIcons,
                accounts: state.accounts,
                receivables: state.receivables,
                holdings: state.holdings,
                budgets: state.budgets,
                goals: state.goals,
                cards: state.cards,
                merchantRules: state.merchantRules,
                netWorthSnapshots: state.netWorthSnapshots,
                transactions: state.transactions,
                settings: state.settings,
              });
              void Share.share({ title: 'Respaldo ExpenseApp', message: json }).catch(() => {
                showAppAlert('Exportar', 'No se pudo compartir el respaldo.');
              });
            }}
          >
            <View style={styles.navLeft}>
              <Ionicons name="code-download-outline" size={18} color={theme.textMuted} />
              <Text style={[styles.rowTitle, { color: theme.text }]}>Exportar respaldo (JSON)</Text>
            </View>
            <Ionicons name="share-outline" size={16} color={theme.textMuted} />
          </Pressable>
          <View style={[styles.divider, { backgroundColor: theme.border }]} />
          <Pressable
            android_ripple={null}
            style={({ pressed }) => [styles.navRow, pressed && styles.pressedSoft]}
            onPress={() => {
              setImportRaw('');
              setImportResult(null);
              setImportOpen(true);
            }}
          >
            <View style={styles.navLeft}>
              <Ionicons name="cloud-upload-outline" size={18} color={theme.textMuted} />
              <Text style={[styles.rowTitle, { color: theme.text }]}>Importar respaldo (JSON)</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
          </Pressable>
        </PremiumCard>
      </KeyboardSafeScroll>

      <Modal
        visible={importOpen}
        transparent
        statusBarTranslucent
        animationType="slide"
        onRequestClose={resetImportModal}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable style={styles.sheetDismiss} onPress={resetImportModal} />
          <View
            style={[
              styles.sheetCard,
              {
                backgroundColor: theme.card,
                borderColor: theme.border,
                paddingBottom: Math.max(insets.bottom + 16, 22),
              },
            ]}
          >
            <SheetHandle />
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: theme.text }]}>Importar respaldo JSON</Text>
              <Pressable hitSlop={10} onPress={resetImportModal}>
                <Ionicons name="close" size={20} color={theme.textMuted} />
              </Pressable>
            </View>

            <ScrollView
              style={styles.sheetScroll}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <Text style={[styles.note, { color: theme.textMuted, marginTop: 0, marginBottom: 10 }]}>
                Pega el JSON exportado desde ExpenseApp. Primero validaremos su contenido antes de
                tocar tus datos actuales.
              </Text>

              <Field
                value={importRaw}
                onChangeText={(text) => {
                  setImportRaw(text);
                  if (importResult) setImportResult(null);
                }}
                placeholder='{"exportedAt": "...", "accounts": [...], "transactions": [...]}'
                multiline
                style={[
                  styles.importArea,
                  { color: theme.text, borderColor: theme.border, backgroundColor: theme.background },
                ]}
              />

              {!importResult || !importResult.ok ? (
                <>
                  {importResult && !importResult.ok ? (
                    <Text style={[styles.importError, { color: theme.danger }]}>
                      {importResult.error}
                    </Text>
                  ) : null}
                  <Pressable
                    style={({ pressed }) => [
                      styles.primaryBtn,
                      { backgroundColor: theme.text, marginTop: 12 },
                      !importRaw.trim() && styles.busy,
                      pressed && styles.pressed,
                    ]}
                    disabled={!importRaw.trim()}
                    onPress={handleAnalyzeBackup}
                  >
                    <Text style={[styles.primaryBtnText, { color: theme.background }]}>
                      Analizar respaldo
                    </Text>
                  </Pressable>
                </>
              ) : (
                <View
                  style={[
                    styles.previewBox,
                    { backgroundColor: theme.background, borderColor: theme.border },
                  ]}
                >
                  <View style={styles.previewHeader}>
                    <Ionicons name="checkmark-circle" size={16} color={theme.success} />
                    <Text style={[styles.previewTitle, { color: theme.text }]}>
                      Respaldo válido
                    </Text>
                  </View>
                  {importResult.backup.exportedAt ? (
                    <Text style={[styles.note, { color: theme.textMuted }]}>
                      Exportado: {new Date(importResult.backup.exportedAt).toLocaleString('es-CO')}
                    </Text>
                  ) : null}

                  <View style={styles.previewGrid}>
                    <Text style={[styles.previewStat, tabularNums, { color: theme.text }]}>
                      {importResult.backup.accounts.length} cuentas
                    </Text>
                    <Text style={[styles.previewStat, tabularNums, { color: theme.text }]}>
                      {importResult.backup.transactions.length} movimientos
                    </Text>
                    <Text style={[styles.previewStat, tabularNums, { color: theme.text }]}>
                      {importResult.backup.budgets.length} presupuestos
                    </Text>
                    <Text style={[styles.previewStat, tabularNums, { color: theme.text }]}>
                      {importResult.backup.goals.length} metas
                    </Text>
                    <Text style={[styles.previewStat, tabularNums, { color: theme.text }]}>
                      {importResult.backup.cards.length} tarjetas
                    </Text>
                    <Text style={[styles.previewStat, tabularNums, { color: theme.text }]}>
                      {importResult.backup.holdings.length} acciones
                    </Text>
                  </View>

                  {importResult.skippedCount > 0 ? (
                    <Text style={[styles.note, { color: theme.warning, marginTop: 8 }]}>
                      Se omitieron {importResult.skippedCount} registros incompletos para proteger la app.
                    </Text>
                  ) : null}

                  <View style={styles.importActions}>
                    <Pressable
                      style={({ pressed }) => [
                        styles.primaryBtn,
                        { backgroundColor: theme.text },
                        pressed && styles.pressed,
                      ]}
                      onPress={() => applyBackup('merge')}
                    >
                      <Text style={[styles.primaryBtnText, { color: theme.background }]}>
                        Combinar (recomendado)
                      </Text>
                    </Pressable>
                    <Pressable
                      style={({ pressed }) => [
                        styles.replaceBtn,
                        { borderColor: theme.danger },
                        pressed && styles.pressed,
                      ]}
                      onPress={() => setConfirmReplaceOpen(true)}
                    >
                      <Text style={[styles.replaceBtnText, { color: theme.danger }]}>
                        Reemplazar todo
                      </Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <ConfirmModal
        open={confirmReplaceOpen}
        title="¿Reemplazar tus datos locales?"
        message="Tus cuentas, movimientos, presupuestos y metas actuales serán sustituidos por este respaldo. Tu PIN y biometría local no cambiarán."
        confirmLabel="Sí, reemplazar"
        onCancel={() => setConfirmReplaceOpen(false)}
        onConfirm={() => applyBackup('replace')}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 18,
    paddingTop: 12,
  },
  groupLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginTop: 10,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  flushCard: {
    padding: 0,
    overflow: 'hidden',
  },
  cardPad: {
    padding: 16,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  navLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  navText: {
    flex: 1,
  },
  rowTitle: {
    fontWeight: '600',
    fontSize: 15,
  },
  note: {
    marginTop: 3,
    fontSize: 12,
    lineHeight: 17,
  },
  divider: {
    height: 1,
    marginHorizontal: 16,
  },
  cardDivider: {
    height: 1,
    marginVertical: 12,
  },
  syncHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cloudActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
  },
  primaryBtn: {
    flex: 1,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
  },
  primaryBtnText: {
    fontWeight: '700',
    fontSize: 13,
  },
  outlineBtn: {
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
  },
  outlineBtnText: {
    fontWeight: '600',
    fontSize: 13,
  },
  busy: {
    opacity: 0.65,
  },
  themeRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  segmentBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '600',
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipText: {
    fontWeight: '600',
    fontSize: 12,
  },
  disclosureHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  disclosure: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(142, 142, 152, 0.16)',
  },
  captureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 10,
  },
  pill: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  textAction: {
    marginTop: 10,
    alignSelf: 'flex-start',
  },
  textActionLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  shortCodesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  resetCodesLink: {
    fontSize: 12,
    fontWeight: '600',
  },
  codeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  codeChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  addCodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  addCodeInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  addCodeBtn: {
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addCodeBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.76,
    transform: [{ scale: 0.98 }],
  },
  pressedSoft: {
    opacity: 0.7,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(9, 9, 11, 0.65)',
    justifyContent: 'flex-end',
  },
  sheetDismiss: {
    flex: 1,
  },
  sheetCard: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 16,
    maxHeight: '82%',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  sheetScroll: {
    flexGrow: 0,
  },
  importArea: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 120,
    maxHeight: 180,
    textAlignVertical: 'top',
    fontSize: 12.5,
  },
  importError: {
    fontSize: 12.5,
    fontWeight: '600',
    marginTop: 8,
  },
  previewBox: {
    marginTop: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  previewTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  previewGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 10,
  },
  previewStat: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  importActions: {
    marginTop: 14,
    gap: 8,
  },
  replaceBtn: {
    borderWidth: 1,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
  },
  replaceBtnText: {
    fontWeight: '700',
    fontSize: 13,
  },
  reminderMetaBox: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 8,
  },
  reminderStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  reminderSmallBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  reminderSmallBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  reminderPreviewList: {
    gap: 5,
  },
  reminderPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  reminderPreviewTitle: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
  },
  reminderPreviewDate: {
    fontSize: 11.5,
    fontWeight: '600',
  },
});
