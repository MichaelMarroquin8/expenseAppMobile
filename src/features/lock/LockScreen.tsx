import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../../core/theme/ThemeProvider';

const PIN_LENGTH = 4;

const KEYPAD_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['bio', '0', 'del'],
] as const;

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
          paddingTop: insets.top + 36,
          paddingBottom: Math.max(insets.bottom + 28, 36),
        },
      ]}
    >
      <View style={styles.heading}>
        <View style={[styles.lockBadge, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Ionicons name="lock-closed" size={26} color={theme.primary} />
        </View>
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
        <View style={styles.errorSlot}>
          {error ? <Text style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}
        </View>
      </View>

      <View style={styles.bottomZone}>
        <View style={[styles.pad, disabled && styles.padDisabled]}>
          {KEYPAD_ROWS.map((row, rowIndex) => (
            <View key={rowIndex} style={styles.padRow}>
              {row.map((key) => {
                if (key === 'bio') {
                  if (!biometric || !onBiometricPress) {
                    return <View key={key} style={styles.keySlot} />;
                  }
                  return (
                    <View key={key} style={styles.keySlot}>
                      <Pressable
                        disabled={disabled}
                        onPress={onBiometricPress}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel="Desbloquear con biometría"
                        style={({ pressed }) => [
                          styles.keyButton,
                          styles.bioButton,
                          {
                            backgroundColor: pressed ? theme.border : theme.surface,
                            borderColor: theme.border,
                          },
                          pressed && styles.keyPressed,
                        ]}
                      >
                        <Ionicons name="finger-print" size={28} color={theme.primary} />
                      </Pressable>
                    </View>
                  );
                }

                if (key === 'del') {
                  return (
                    <View key={key} style={styles.keySlot}>
                      <Pressable
                        disabled={disabled || pin.length === 0}
                        onPress={() => setPin((current) => current.slice(0, -1))}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel="Borrar dígito"
                        style={({ pressed }) => [
                          styles.keyButton,
                          pressed && { backgroundColor: theme.surface },
                          pressed && styles.keyPressed,
                          pin.length === 0 && styles.delInactive,
                        ]}
                      >
                        <Ionicons name="backspace-outline" size={26} color={theme.text} />
                      </Pressable>
                    </View>
                  );
                }

                return (
                  <View key={key} style={styles.keySlot}>
                    <Pressable
                      disabled={disabled}
                      onPress={() => append(key)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Dígito ${key}`}
                      style={({ pressed }) => [
                        styles.keyButton,
                        {
                          backgroundColor: pressed ? theme.border : theme.surface,
                        },
                        pressed && styles.keyPressed,
                      ]}
                    >
                      <Text style={[styles.keyText, { color: theme.text }]}>{key}</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ))}
        </View>

        {onCancel ? (
          <Pressable onPress={onCancel} style={styles.cancel} hitSlop={8}>
            <Text style={{ color: theme.textMuted, fontWeight: '700', fontSize: 15 }}>Cancelar</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    paddingHorizontal: 24,
    justifyContent: 'space-between',
  },
  heading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingBottom: 12,
  },
  lockBadge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 280,
  },
  dots: {
    flexDirection: 'row',
    gap: 16,
    marginTop: 14,
  },
  dot: {
    width: 15,
    height: 15,
    borderRadius: 8,
    borderWidth: 2,
  },
  errorSlot: {
    minHeight: 22,
    justifyContent: 'center',
    marginTop: 4,
  },
  error: {
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  bottomZone: {
    width: '100%',
    maxWidth: 320,
    alignSelf: 'center',
    gap: 16,
  },
  pad: {
    gap: 14,
  },
  padDisabled: {
    opacity: 0.45,
  },
  padRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  keySlot: {
    width: 84,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyButton: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bioButton: {
    borderWidth: 1,
  },
  keyPressed: {
    transform: [{ scale: 0.94 }],
  },
  delInactive: {
    opacity: 0.4,
  },
  keyText: {
    fontSize: 28,
    fontWeight: '600',
    includeFontPadding: false,
  },
  cancel: {
    alignItems: 'center',
    paddingVertical: 10,
  },
});
