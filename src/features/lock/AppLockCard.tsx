import React, { useEffect, useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { PremiumCard } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { useFinanceStore } from '../../store/useFinanceStore';
import { LockScreen } from './LockScreen';
import { biometricAvailability, clearPin, hasStoredPin, savePin } from './pinStore';

export function AppLockCard() {
  const { theme } = useAppTheme();
  const enabled = useFinanceStore((state) => state.settings.appLockEnabled);
  const biometric = useFinanceStore((state) => state.settings.appLockBiometric);
  const updateSettings = useFinanceStore((state) => state.updateSettings);
  const [canUseBiometric, setCanUseBiometric] = useState(false);
  const [setup, setSetup] = useState<'create' | 'confirm' | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void biometricAvailability().then(setCanUseBiometric);
  }, []);

  const finish = (pin: string) => {
    void savePin(pin).then(() => {
      updateSettings({ appLockEnabled: true, appLockBiometric: canUseBiometric });
      setSetup(null);
      setDraft('');
      setError(null);
    });
  };

  const onComplete = (pin: string) => {
    if (pin === 'biometric') return;
    if (setup === 'create') {
      setDraft(pin);
      setError(null);
      setSetup('confirm');
      return;
    }
    if (pin !== draft) {
      setDraft('');
      setError('No coincide. Elige el PIN de nuevo.');
      setSetup('create');
      return;
    }
    finish(pin);
  };

  const disable = () => {
    Alert.alert('Quitar bloqueo', 'La app volverá a abrir sin pedir PIN.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Quitar',
        style: 'destructive',
        onPress: () => {
          void clearPin().then(() => updateSettings({ appLockEnabled: false, appLockBiometric: false }));
        },
      },
    ]);
  };

  return (
    <>
      <PremiumCard style={styles.card}>
        <View style={styles.row}>
          <View style={styles.text}>
            <Text style={[styles.title, { color: theme.text }]}>Bloqueo al abrir</Text>
            <Text style={[styles.note, { color: theme.textMuted }]}>
              PIN de 4 dígitos al volver del fondo. El PIN se queda en este teléfono.
            </Text>
          </View>
          <Switch
            value={enabled}
            onValueChange={(value) => {
              if (!value) {
                disable();
                return;
              }
              void hasStoredPin().then((stored) => {
                if (stored) updateSettings({ appLockEnabled: true });
                else setSetup('create');
              });
            }}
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
                onValueChange={(value) => updateSettings({ appLockBiometric: value })}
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
                setSetup('create');
              }}
              style={styles.change}
            >
              <Text style={{ color: theme.primary, fontWeight: '700' }}>Cambiar PIN</Text>
            </Pressable>
          </>
        ) : null}
      </PremiumCard>
      {setup ? (
        <Modal visible animationType="slide" onRequestClose={() => setSetup(null)}>
          <LockScreen
            title={setup === 'create' ? 'Elige un PIN' : 'Confirma el PIN'}
            subtitle={
              setup === 'create'
                ? 'Cuatro dígitos. Los vas a usar al abrir la app.'
                : 'Vuelve a escribir los mismos cuatro dígitos.'
            }
            error={error}
            onComplete={onComplete}
            onCancel={() => {
              setSetup(null);
              setDraft('');
              setError(null);
            }}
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
  title: { fontWeight: '700', fontSize: 16 },
  note: { marginTop: 4, fontSize: 13, lineHeight: 18 },
  divider: { height: 1, marginHorizontal: 16 },
  change: { paddingHorizontal: 16, paddingVertical: 14 },
});
