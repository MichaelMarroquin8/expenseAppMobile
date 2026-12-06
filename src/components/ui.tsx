import { Ionicons } from '@expo/vector-icons';
import React, { forwardRef, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../core/theme/ThemeProvider';

export function Screen({ children }: { children: React.ReactNode }) {
  const { theme } = useAppTheme();
  return (
    <SafeAreaView edges={['top']} style={[styles.screen, { backgroundColor: theme.background }]}>
      {children}
    </SafeAreaView>
  );
}

/**
 * Contenedor de superficie Mercury: plano mate, radio 16 y filete hairline.
 * Sin degradados decorativos ni sombras en reposo.
 */
export function PremiumCard({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useAppTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }, style]}>
      {children}
    </View>
  );
}

export const Field = forwardRef<TextInput, TextInputProps>(function Field(
  { style, onFocus, onBlur, placeholderTextColor, ...rest },
  ref,
) {
  const { theme } = useAppTheme();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      ref={ref}
      placeholderTextColor={placeholderTextColor ?? theme.textMuted}
      selectionColor={theme.primary}
      {...rest}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      style={[style, focused ? { borderColor: theme.primary } : null]}
    />
  );
});

export function SectionTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  const { theme } = useAppTheme();
  return (
    <View style={styles.sectionHeader}>
      <Text style={[styles.sectionTitle, { color: theme.text }]}>{title}</Text>
      {subtitle ? <Text style={[styles.sectionSubtitle, { color: theme.textMuted }]}>{subtitle}</Text> : null}
    </View>
  );
}

type ConfirmTone = 'danger' | 'primary';

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  tone = 'danger',
  icon = 'trash-outline',
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  icon?: keyof typeof Ionicons.glyphMap;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { theme } = useAppTheme();
  const accent = tone === 'danger' ? theme.danger : theme.primary;
  const [cancelFocused, setCancelFocused] = useState(false);
  const [confirmFocused, setConfirmFocused] = useState(false);

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onCancel}>
      <Pressable style={styles.confirmBackdrop} onPress={onCancel}>
        <Pressable
          style={[styles.confirmCard, { backgroundColor: theme.surface, borderColor: theme.border }]}
          onPress={() => undefined}
        >
          <View style={[styles.confirmIcon, { backgroundColor: `${accent}1A` }]}>
            <Ionicons name={icon} size={20} color={accent} />
          </View>
          <Text style={[styles.confirmTitle, { color: theme.text }]}>{title}</Text>
          <Text style={[styles.confirmMessage, { color: theme.textMuted }]}>{message}</Text>
          <View style={styles.confirmActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={cancelLabel}
              onPress={onCancel}
              onFocus={() => setCancelFocused(true)}
              onBlur={() => setCancelFocused(false)}
              style={({ pressed }) => [
                styles.confirmButton,
                styles.confirmCancel,
                { borderColor: cancelFocused ? theme.primary : theme.border },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.confirmButtonText, { color: theme.text }]}>{cancelLabel}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={confirmLabel}
              onPress={onConfirm}
              onFocus={() => setConfirmFocused(true)}
              onBlur={() => setConfirmFocused(false)}
              style={({ pressed }) => [
                styles.confirmButton,
                { backgroundColor: accent, borderWidth: 1, borderColor: confirmFocused ? theme.text : accent },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.confirmButtonText, styles.confirmConfirmText]}>{confirmLabel}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 12,
  },
  sectionHeader: {
    marginBottom: 18,
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.6,
  },
  sectionSubtitle: {
    fontSize: 13,
    marginTop: 4,
    lineHeight: 18,
  },
  confirmBackdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
    backgroundColor: 'rgba(9, 9, 11, 0.76)',
  },
  confirmCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 20,
  },
  confirmIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  confirmTitle: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  confirmMessage: {
    marginTop: 6,
    fontSize: 14,
    lineHeight: 20,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
  },
  confirmButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    paddingVertical: 12,
  },
  confirmCancel: {
    borderWidth: 1,
  },
  confirmButtonText: {
    fontWeight: '600',
    fontSize: 14,
  },
  confirmConfirmText: {
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.98 }],
  },
});
