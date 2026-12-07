import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { showAppAlert } from '../../core/ui/appAlert';
import { PremiumCard } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { useFinanceStore } from '../../store/useFinanceStore';
import { LockScreen } from './LockScreen';
import {
  biometricAvailability,
  clearPin,
  hasStoredPin,
  savePin,
  setLockConfig,
  verifyPin,
} from './pinStore';

type SetupStep = 'verify-disable' | 'verify-change' | 'create' | 'confirm' | null;

export function AppLockCard() {
  const { theme } = useAppTheme();
  const enabled = useFinanceStore((state) => state.settings.appLockEnabled);
  const biometric = useFinanceStore((state) => state.settings.appLockBiometric);
  const updateSettings = useFinanceStore((state) => state.updateSettings);

  const [canUseBiometric, setCanUseBiometric] = useState(false);
  const [step, setStep] = useState<SetupStep>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void biometricAvailability().then((available) => {
      if (active) setCanUseBiometric(available);
    });
    return () => {
      active = false;
    };
  }, []);

  const resetModal = () => {
    setStep(null);
    setDraft('');
    setError(null);
  };

  const handleSaveNewPin = async (pin: string) => {
    try {
      const nextBiometric = enabled ? biometric && canUseBiometric : canUseBiometric;
      await savePin(pin);
      await setLockConfig({ enabled: true, biometric: nextBiometric });
      updateSettings({ appLockEnabled: true, appLockBiometric: nextBiometric });
      resetModal();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo guardar el PIN en el almacén seguro.';
      showAppAlert('Error de seguridad', message);
    }
  };

  const handleComplete = async (pin: string) => {
    if (step === 'verify-disable' || step === 'verify-change') {
      const result = await verifyPin(pin);
      if (result.status !== 'ok') {
        setError(
          result.status === 'locked_out'
            ? `Espera ${result.retryAfterSeconds}s para intentar de nuevo.`
            : result.status === 'error'
              ? result.message
              : 'PIN actual incorrecto.',
        );
        return;
      }
      if (step === 'verify-disable') {
        try {
          await clearPin();
          updateSettings({ appLockEnabled: false, appLockBiometric: false });
          resetModal();
        } catch {
          showAppAlert('Error', 'No se pudo desactivar el bloqueo.');
        }
        return;
      }
      setDraft('');
      setError(null);
      setStep('create');
      return;
    }

    if (step === 'create') {
      setDraft(pin);
      setError(null);
      setStep('confirm');
      return;
    }

    if (pin !== draft) {
      setDraft('');
      setError('No coincide. Elige el PIN de nuevo.');
      setStep('create');
      return;
    }

    await handleSaveNewPin(pin);
  };

  const handleToggleLock = async (value: boolean) => {
    if (!value) {
      setError(null);
      setStep('verify-disable');
      return;
    }
    try {
      const stored = await hasStoredPin();
      if (stored) {
        await setLockConfig({ enabled: true, biometric: canUseBiometric });
        updateSettings({ appLockEnabled: true, appLockBiometric: canUseBiometric });
      } else {
        setDraft('');
        setError(null);
        setStep('create');
      }
    } catch {
      showAppAlert('Error de seguridad', 'No fue posible activar el bloqueo seguro.');
    }
  };

  const handleToggleBiometric = async (value: boolean) => {
    try {
      await setLockConfig({ enabled, biometric: value });
      updateSettings({ appLockBiometric: value });
    } catch {
      showAppAlert('Error de seguridad', 'No se pudo actualizar la preferencia biométrica.');
    }
  };

  const modalCopy = (() => {
    switch (step) {
      case 'verify-disable':
        return {
          title: 'Confirma tu PIN',
          subtitle: 'Introduce tu PIN actual para desactivar el bloqueo.',
        };
      case 'verify-change':
        return {
          title: 'PIN actual',
          subtitle: 'Verifica tu PIN actual antes de definir uno nuevo.',
        };
      case 'confirm':
        return {
          title: 'Confirma el PIN',
          subtitle: 'Vuelve a escribir los mismos cuatro dígitos.',
        };
      default:
        return {
          title: 'Elige un PIN',
          subtitle: 'Cuatro dígitos que se guardan cifrados en este dispositivo.',
        };
    }
  })();

  return (
    <>
      <PremiumCard style={styles.card}>
        <View style={styles.row}>
          <View style={styles.text}>
            <Text style={[styles.title, { color: theme.text }]}>Bloqueo al abrir</Text>
            <Text style={[styles.note, { color: theme.textMuted }]}>
              PIN de 4 dígitos al volver del fondo. Se guarda cifrado en este teléfono.
            </Text>
          </View>
          <Switch
            value={enabled}
            onValueChange={(value) => {
              void handleToggleLock(value);
            }}
            trackColor={{ false: theme.border, true: theme.primary }}
            thumbColor="#FFFFFF"
          />
        </View>

        {enabled && canUseBiometric ? (
          <>
            <View style={[styles.divider, { backgroundColor: theme.border }]} />
            <View style={styles.row}>
              <View style={styles.text}>
                <Text style={[styles.title, { color: theme.text }]}>Biometría</Text>
                <Text style={[styles.note, { color: theme.textMuted }]}>Huella o rostro antes del PIN.</Text>
              </View>
              <Switch
                value={biometric}
                onValueChange={(value) => {
                  void handleToggleBiometric(value);
                }}
                trackColor={{ false: theme.border, true: theme.primary }}
                thumbColor="#FFFFFF"
              />
            </View>
          </>
        ) : null}

        {enabled ? (
          <>
            <View style={[styles.divider, { backgroundColor: theme.border }]} />
            <Pressable
              onPress={() => {
                setDraft('');
                setError(null);
                setStep('verify-change');
              }}
              style={({ pressed }) => [styles.change, pressed && { opacity: 0.6 }]}
            >
              <Text style={{ color: theme.primary, fontWeight: '600', fontSize: 14 }}>Cambiar PIN</Text>
            </Pressable>
          </>
        ) : null}
      </PremiumCard>

      {step ? (
        <Modal visible animationType="slide" onRequestClose={resetModal}>
          <LockScreen
            title={modalCopy.title}
            subtitle={modalCopy.subtitle}
            error={error}
            onComplete={(pin) => {
              void handleComplete(pin);
            }}
            onCancel={resetModal}
          />
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { padding: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  text: { flex: 1 },
  title: { fontWeight: '600', fontSize: 15 },
  note: { marginTop: 2, fontSize: 12.5, lineHeight: 17 },
  divider: { height: StyleSheet.hairlineWidth, marginHorizontal: 16 },
  change: { paddingHorizontal: 16, paddingVertical: 14 },
});
