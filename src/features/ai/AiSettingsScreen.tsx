import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { showAppAlert } from '../../core/ui/appAlert';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppNavigation } from '../../app/navigation/types';
import { fetchAvailableModels, testAiConnection } from '../../backend/aiClient';
import { KeyboardSafeScroll } from '../../components/KeyboardSafeScroll';
import { ConfirmModal, Field, PremiumCard, Screen } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import {
  AI_PROVIDERS,
  type AiConfigState,
  type AiProviderId,
  deleteAiProviderKey,
  getAiProviderMeta,
  getProviderApiKey,
  loadAiConfig,
  maskApiKey,
  saveAiProviderConfig,
} from './aiConfigStore';

export function AiSettingsScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const navigation = useAppNavigation();

  const [config, setConfig] = useState<AiConfigState | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<AiProviderId>('gemini');
  const [storedKeyPreview, setStoredKeyPreview] = useState<string | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [modelInput, setModelInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [liveModels, setLiveModels] = useState<Array<{ id: string; label: string }> | null>(null);
  const [testStatus, setTestStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [deleteKeyOpen, setDeleteKeyOpen] = useState(false);

  const syncProviderFields = useCallback(async (provider: AiProviderId, nextConfig: AiConfigState) => {
    const meta = getAiProviderMeta(provider);
    setModelInput(nextConfig.models[provider] ?? meta.defaultModel);
    const key = await getProviderApiKey(provider);
    setStoredKeyPreview(key ? maskApiKey(key) : null);
    setApiKeyInput('');
    setShowKey(false);
    setLiveModels(null);
    setTestStatus(null);
  }, []);

  useEffect(() => {
    let active = true;
    void loadAiConfig().then(async (loaded) => {
      if (!active) return;
      setConfig(loaded);
      setSelectedProvider(loaded.provider);
      await syncProviderFields(loaded.provider, loaded);
    });
    return () => {
      active = false;
    };
  }, [syncProviderFields]);

  const handleSelectProvider = async (provider: AiProviderId) => {
    setSelectedProvider(provider);
    if (config) {
      await syncProviderFields(provider, config);
    }
  };

  const providerMeta = getAiProviderMeta(selectedProvider);
  const hasSavedKeyForCurrent = Boolean(config?.hasKey[selectedProvider]);

  const handleSave = async () => {
    setSaving(true);
    setTestStatus(null);
    try {
      const next = await saveAiProviderConfig({
        provider: selectedProvider,
        model: modelInput.trim() || providerMeta.defaultModel,
        ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
      });
      setConfig(next);
      await syncProviderFields(selectedProvider, next);
      showAppAlert(
        'Configuración guardada',
        `Proveedor activo: ${providerMeta.label} (${modelInput.trim() || providerMeta.defaultModel}).`,
      );
    } catch {
      showAppAlert('Error', 'No se pudo guardar la configuración en el almacén seguro.');
    } finally {
      setSaving(false);
    }
  };

  const handleLoadModels = async () => {
    setLoadingModels(true);
    setTestStatus(null);
    try {
      const candidateKey = apiKeyInput.trim() || (await getProviderApiKey(selectedProvider));
      if (!candidateKey) {
        setTestStatus({ ok: false, message: 'Primero ingresa una API key para consultar modelos.' });
        return;
      }
      const models = await fetchAvailableModels(selectedProvider, candidateKey);
      if (models.length === 0) {
        setTestStatus({ ok: false, message: `No encontramos modelos de texto disponibles en ${providerMeta.label}.` });
        return;
      }
      setLiveModels(models);
      if (!models.some((m) => m.id === modelInput.trim())) {
        setModelInput(models[0].id);
      }
      setTestStatus({
        ok: true,
        message: `Cargados ${models.length} modelos disponibles para tu clave. Elige uno y prueba la conexión.`,
      });
    } catch (error) {
      setTestStatus({
        ok: false,
        message: error instanceof Error ? error.message : 'No se pudieron consultar los modelos.',
      });
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestStatus(null);
    try {
      const candidateKey = apiKeyInput.trim() || (await getProviderApiKey(selectedProvider));
      if (!candidateKey) {
        setTestStatus({ ok: false, message: 'Primero ingresa una API key para probar.' });
        return;
      }
      let model = modelInput.trim() || providerMeta.defaultModel;
      try {
        await testAiConnection({
          provider: selectedProvider,
          apiKey: candidateKey,
          model,
        });
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message : '';
        if (msg.includes('no está disponible') || msg.includes('Modelo no disponible')) {
          const available = await fetchAvailableModels(selectedProvider, candidateKey);
          if (available.length > 0) {
            setLiveModels(available);
            model = available[0].id;
            setModelInput(model);
            await testAiConnection({
              provider: selectedProvider,
              apiKey: candidateKey,
              model,
            });
          } else {
            throw firstErr;
          }
        } else {
          throw firstErr;
        }
      }
      // Si la conexión funcionó, guardamos clave y modelo automáticamente
      const next = await saveAiProviderConfig({
        provider: selectedProvider,
        model,
        ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
      });
      setConfig(next);
      setModelInput(model);
      setStoredKeyPreview(maskApiKey(candidateKey));
      setApiKeyInput('');
      setShowKey(false);
      setTestStatus({
        ok: true,
        message: `Conexión exitosa con ${providerMeta.label} (${model}).`,
      });
    } catch (error) {
      setTestStatus({
        ok: false,
        message: error instanceof Error ? error.message : 'No se pudo conectar con el proveedor.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleDeleteKey = async () => {
    setDeleteKeyOpen(false);
    try {
      const next = await deleteAiProviderKey(selectedProvider);
      setConfig(next);
      await syncProviderFields(selectedProvider, next);
    } catch {
      showAppAlert('Error', 'No se pudo eliminar la clave.');
    }
  };

  return (
    <Screen>
      <KeyboardSafeScroll
        contentContainerStyle={[
          styles.container,
          { paddingBottom: Math.max(insets.bottom + 36, 48) },
        ]}
      >
        <Text style={[styles.kicker, { color: theme.textMuted }]}>PROVEEDOR DE IA</Text>
        <PremiumCard style={styles.flushCard}>
          {AI_PROVIDERS.map((item, idx) => {
            const active = selectedProvider === item.id;
            const configured = Boolean(config?.hasKey[item.id]);
            return (
              <Pressable
                key={item.id}
                onPress={() => void handleSelectProvider(item.id)}
                style={({ pressed }) => [
                  styles.providerRow,
                  idx > 0 && {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: theme.border,
                  },
                  active && { backgroundColor: `${theme.primary}0D` },
                  pressed && styles.pressedSoft,
                ]}
              >
                <View
                  style={[
                    styles.radioDot,
                    {
                      borderColor: active ? theme.text : theme.border,
                      backgroundColor: active ? theme.text : 'transparent',
                    },
                  ]}
                >
                  {active ? (
                    <View style={[styles.radioInner, { backgroundColor: theme.background }]} />
                  ) : null}
                </View>

                <View style={styles.providerBody}>
                  <View style={styles.providerTitleRow}>
                    <Text style={[styles.providerTitle, { color: theme.text }]}>{item.label}</Text>
                    {configured ? (
                      <View style={[styles.configuredBadge, { backgroundColor: `${theme.success}1C` }]}>
                        <Text style={[styles.configuredBadgeText, { color: theme.success }]}>
                          Clave guardada
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={[styles.providerSub, { color: theme.textMuted }]}>{item.tagline}</Text>
                </View>
              </Pressable>
            );
          })}
        </PremiumCard>

        <Text style={[styles.kicker, { color: theme.textMuted }]}>
          CREDENCIAL Y MODELO · {providerMeta.label.toUpperCase()}
        </Text>
        <PremiumCard>
          <View style={styles.labelRow}>
            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>API Key</Text>
            {storedKeyPreview ? (
              <View style={styles.savedInline}>
                <Ionicons name="lock-closed" size={11} color={theme.success} />
                <Text style={[styles.savedInlineText, { color: theme.success }]}>
                  {storedKeyPreview}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.keyWrap}>
            <Field
              value={apiKeyInput}
              onChangeText={setApiKeyInput}
              placeholder={
                storedKeyPreview
                  ? 'Pega una nueva clave para reemplazarla…'
                  : `Pega tu API key (${providerMeta.keyPlaceholder})`
              }
              secureTextEntry={!showKey}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.input,
                styles.keyInput,
                { color: theme.text, borderColor: theme.border, backgroundColor: theme.background },
              ]}
            />
            <Pressable
              hitSlop={10}
              onPress={() => setShowKey((prev) => !prev)}
              style={styles.eyeBtn}
            >
              <Ionicons
                name={showKey ? 'eye-off-outline' : 'eye-outline'}
                size={18}
                color={theme.textMuted}
              />
            </Pressable>
          </View>

          <View style={[styles.labelRow, { marginTop: 12 }]}>
            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Modelo</Text>
            <Pressable
              hitSlop={8}
              disabled={loadingModels || testing}
              onPress={() => void handleLoadModels()}
            >
              <Text style={[styles.loadModelsLink, { color: theme.primary }]}>
                {loadingModels ? 'Consultando…' : 'Detectar modelos de mi clave'}
              </Text>
            </Pressable>
          </View>
          <View style={styles.chipsRow}>
            {(liveModels ?? providerMeta.suggestedModels).map((preset) => {
              const active = modelInput.trim() === preset.id;
              return (
                <Pressable
                  key={preset.id}
                  onPress={() => setModelInput(preset.id)}
                  style={[
                    styles.modelChip,
                    { borderColor: active ? theme.text : theme.border },
                    active && { backgroundColor: theme.text },
                  ]}
                >
                  <Text
                    style={[
                      styles.modelChipText,
                      { color: active ? theme.background : theme.textMuted },
                    ]}
                  >
                    {preset.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Field
            value={modelInput}
            onChangeText={setModelInput}
            placeholder={providerMeta.defaultModel}
            autoCapitalize="none"
            autoCorrect={false}
            style={[
              styles.input,
              {
                color: theme.text,
                borderColor: theme.border,
                backgroundColor: theme.background,
                marginTop: 8,
              },
            ]}
          />

          {testStatus ? (
            <View
              style={[
                styles.statusBox,
                {
                  borderColor: testStatus.ok ? theme.success : theme.danger,
                  backgroundColor: testStatus.ok ? `${theme.success}14` : `${theme.danger}14`,
                },
              ]}
            >
              <Ionicons
                name={testStatus.ok ? 'checkmark-circle' : 'alert-circle'}
                size={16}
                color={testStatus.ok ? theme.success : theme.danger}
              />
              <Text
                style={[
                  styles.statusText,
                  { color: testStatus.ok ? theme.success : theme.danger },
                ]}
              >
                {testStatus.message}
              </Text>
            </View>
          ) : null}

          <View style={styles.actionsRow}>
            <Pressable
              disabled={saving || testing}
              onPress={() => void handleSave()}
              style={({ pressed }) => [
                styles.primaryBtn,
                { backgroundColor: theme.text },
                (saving || testing) && styles.busy,
                pressed && styles.pressed,
              ]}
            >
              {saving ? (
                <ActivityIndicator size="small" color={theme.background} />
              ) : (
                <Text style={[styles.primaryBtnText, { color: theme.background }]}>Guardar</Text>
              )}
            </Pressable>

            <Pressable
              disabled={saving || testing}
              onPress={() => void handleTest()}
              style={({ pressed }) => [
                styles.outlineBtn,
                { borderColor: theme.border },
                (saving || testing) && styles.busy,
                pressed && styles.pressed,
              ]}
            >
              {testing ? (
                <ActivityIndicator size="small" color={theme.text} />
              ) : (
                <Text style={[styles.outlineBtnText, { color: theme.text }]}>Probar conexión</Text>
              )}
            </Pressable>
          </View>

          {hasSavedKeyForCurrent ? (
            <Pressable
              onPress={() => setDeleteKeyOpen(true)}
              style={({ pressed }) => [styles.deleteKeyBtn, pressed && styles.pressedSoft]}
            >
              <Text style={[styles.deleteKeyText, { color: theme.danger }]}>
                Eliminar API key de {providerMeta.label}
              </Text>
            </Pressable>
          ) : null}
        </PremiumCard>

        {hasSavedKeyForCurrent ? (
          <Pressable
            onPress={() => navigation.navigate('AiAnalyst')}
            style={({ pressed }) => [
              styles.openAnalystRow,
              { backgroundColor: theme.card, borderColor: theme.border },
              pressed && styles.pressed,
            ]}
          >
            <View style={[styles.sparkBadge, { backgroundColor: `${theme.primary}1C` }]}>
              <Ionicons name="sparkles" size={18} color={theme.primary} />
            </View>
            <View style={styles.providerBody}>
              <Text style={[styles.providerTitle, { color: theme.text }]}>Abrir Analista IA</Text>
              <Text style={[styles.providerSub, { color: theme.textMuted }]}>
                Analizar el mes, detectar gastos hormiga o hacer preguntas
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
          </Pressable>
        ) : null}

        <Text style={[styles.kicker, { color: theme.textMuted }]}>PRIVACIDAD Y SEGURIDAD</Text>
        <PremiumCard>
          <View style={styles.privacyRow}>
            <Ionicons name="shield-checkmark-outline" size={18} color={theme.textMuted} />
            <Text style={[styles.privacyText, { color: theme.textMuted }]}>
              Tu API key se guarda cifrada exclusivamente en este teléfono (SecureStore) y nunca se
              sube a Firebase ni se incluye en respaldos JSON. Al solicitar un análisis, solo se
              envían resúmenes agregados del mes (sin números de cuenta, tarjetas ni SMS crudos) al
              proveedor que elegiste.
            </Text>
          </View>
        </PremiumCard>
      </KeyboardSafeScroll>

      <ConfirmModal
        open={deleteKeyOpen}
        title="Eliminar API key"
        message={`¿Eliminar la API key guardada de ${providerMeta.label} de este dispositivo?`}
        confirmLabel="Eliminar"
        onCancel={() => setDeleteKeyOpen(false)}
        onConfirm={() => void handleDeleteKey()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 18,
    paddingTop: 12,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginTop: 6,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  flushCard: {
    padding: 0,
    overflow: 'hidden',
  },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  radioDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  providerBody: {
    flex: 1,
  },
  providerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  providerTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  configuredBadge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  configuredBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  providerSub: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 17,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  savedInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  savedInlineText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  loadModelsLink: {
    fontSize: 12,
    fontWeight: '600',
  },
  keyWrap: {
    position: 'relative',
    justifyContent: 'center',
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
  },
  keyInput: {
    paddingRight: 40,
  },
  eyeBtn: {
    position: 'absolute',
    right: 12,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  modelChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  modelChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  statusBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginTop: 12,
  },
  statusText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 18,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
  },
  primaryBtn: {
    flex: 1,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  primaryBtnText: {
    fontWeight: '700',
    fontSize: 14,
  },
  outlineBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  outlineBtnText: {
    fontWeight: '600',
    fontSize: 14,
  },
  deleteKeyBtn: {
    alignItems: 'center',
    marginTop: 12,
    paddingVertical: 6,
  },
  deleteKeyText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  openAnalystRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
  },
  sparkBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  privacyText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
  },
  busy: {
    opacity: 0.6,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.99 }],
  },
  pressedSoft: {
    opacity: 0.74,
  },
});
