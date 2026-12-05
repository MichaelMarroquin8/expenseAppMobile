import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../../core/theme/ThemeProvider';

const PIN_LENGTH = 4;

interface LockScreenProps {
  title: string;
  subtitle: string;
  biometric?: boolean;
  disabled?: boolean;
  error?: string | null;
  onComplete: (pin: string) => void;
  onBiometricPress?: () => void;
  onCancel?: () => void;
}

export function LockScreen({
  title,
  subtitle,
  biometric = false,
  disabled = false,
  error,
  onComplete,
  onBiometricPress,
  onCancel,
}: LockScreenProps) {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [pin, setPin] = useState('');

  useEffect(() => {
    setPin('');
  }, [error, title]);

  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (disabled || pin.length < PIN_LENGTH) return;
    const value = pin;
    setPin('');
    onCompleteRef.current(value);
  }, [disabled, pin]);

  const append = (digit: string) => {
    if (disabled) return;
    setPin((current) => (current.length >= PIN_LENGTH ? current : `${current}${digit}`));
  };

  return (
    <View
      style={[
        styles.screen,
        {
          backgroundColor: theme.background,
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 16,
        },
      ]}
    >
      <View style={styles.heading}>
        <Ionicons name="lock-closed" size={28} color={theme.primary} />
        <Text style={[styles.title, { color: theme.text }]}>{title}</Text>
        <Text style={[styles.subtitle, { color: theme.textMuted }]}>{subtitle}</Text>
        <View style={styles.dots}>
          {Array.from({ length: PIN_LENGTH }, (_, index) => (
            <View
              key={index}
              style={[
                styles.dot,
                {
                  borderColor: disabled ? theme.border : theme.primary,
                  backgroundColor: index < pin.length ? theme.primary : 'transparent',
                },
              ]}
            />
          ))}
        </View>
        {error ? <Text style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}
      </View>

      <View style={[styles.pad, disabled && styles.padDisabled]}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'bio', '0', 'del'].map((key) => {
          if (key === 'bio') {
            if (!biometric || !onBiometricPress) return <View key={key} style={styles.key} />;
            return (
              <Pressable
                key={key}
                style={styles.key}
                disabled={disabled}
                onPress={onBiometricPress}
                accessibilityRole="button"
                accessibilityLabel="Desbloquear con biometría"
              >
                <Ionicons name="finger-print" size={26} color={theme.primary} />
              </Pressable>
            );
          }
          if (key === 'del') {
            return (
              <Pressable
                key={key}
                style={styles.key}
                disabled={disabled}
                onPress={() => setPin((current) => current.slice(0, -1))}
                accessibilityRole="button"
                accessibilityLabel="Borrar dígito"
              >
                <Ionicons name="backspace-outline" size={24} color={theme.text} />
              </Pressable>
            );
          }
          return (
            <Pressable
              key={key}
              style={styles.key}
              disabled={disabled}
              onPress={() => append(key)}
              accessibilityRole="button"
              accessibilityLabel={`Dígito ${key}`}
            >
              <Text style={[styles.keyText, { color: theme.text }]}>{key}</Text>
            </Pressable>
          );
        })}
      </View>

      {onCancel ? (
        <Pressable onPress={onCancel} style={styles.cancel}>
          <Text style={{ color: theme.textMuted, fontWeight: '700' }}>Cancelar</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 24 },
  heading: { alignItems: 'center', gap: 8, marginBottom: 28 },
  title: { fontSize: 22, fontWeight: '800', textAlign: 'center' },
  subtitle: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  dots: { flexDirection: 'row', gap: 12, marginTop: 12 },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 2 },
  error: { fontSize: 13, fontWeight: '700', textAlign: 'center' },
  pad: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  padDisabled: { opacity: 0.45 },
  key: { width: '30%', aspectRatio: 1.4, alignItems: 'center', justifyContent: 'center' },
  keyText: { fontSize: 28, fontWeight: '600' },
  cancel: { alignItems: 'center', paddingVertical: 12 },
});
