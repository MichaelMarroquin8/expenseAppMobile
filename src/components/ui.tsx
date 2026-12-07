import { Ionicons } from '@expo/vector-icons';
import React, { forwardRef, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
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

/** Manija superior discreta para hojas emergentes (bottom sheets) estilo Mercury. */
export function SheetHandle() {
  const { theme } = useAppTheme();
  return (
    <View style={styles.sheetHandleWrap}>
      <View style={[styles.sheetHandleBar, { backgroundColor: theme.border }]} />
    </View>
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
      style={[style, focused ? { borderColor: theme.text } : null]}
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
  const { theme, activeMode } = useAppTheme();
  const isDanger = tone === 'danger';
  const iconColor = isDanger ? theme.danger : theme.text;
  const iconBg = isDanger ? `${theme.danger}1A` : theme.surface;
  const confirmBg = isDanger ? theme.danger : theme.text;
  const confirmTextColor = isDanger ? '#FFFFFF' : theme.background;
  const backdropColor = activeMode === 'dark' ? 'rgba(0, 0, 0, 0.74)' : 'rgba(9, 9, 11, 0.48)';

  const opacityAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.94)).current;

  useEffect(() => {
    if (!open) return;
    opacityAnim.setValue(0);
    scaleAnim.setValue(0.94);
    Animated.parallel([
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 160,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        damping: 20,
        stiffness: 280,
        mass: 0.7,
        useNativeDriver: true,
      }),
    ]).start();
  }, [open, opacityAnim, scaleAnim]);

  return (
    <Modal
      visible={open}
      transparent
      statusBarTranslucent
      animationType="none"
      onRequestClose={onCancel}
    >
      <Animated.View style={[styles.confirmBackdrop, { backgroundColor: backdropColor, opacity: opacityAnim }]}>
        <Pressable style={styles.confirmHit} onPress={onCancel}>
          <Animated.View style={[styles.confirmWrap, { transform: [{ scale: scaleAnim }] }]}>
            <Pressable
              style={[styles.confirmCard, { backgroundColor: theme.card, borderColor: theme.border }]}
              onPress={() => undefined}
            >
              <View style={[styles.confirmIcon, { backgroundColor: iconBg }]}>
                <Ionicons name={icon} size={22} color={iconColor} />
              </View>
              <Text style={[styles.confirmTitle, { color: theme.text }]}>{title}</Text>
              <Text style={[styles.confirmMessage, { color: theme.textMuted }]}>{message}</Text>
              <View style={styles.confirmActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={cancelLabel}
                  onPress={onCancel}
                  style={({ pressed }) => [
                    styles.confirmButton,
                    styles.confirmCancel,
                    { borderColor: theme.border, backgroundColor: theme.surface },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.confirmButtonText, { color: theme.text }]}>{cancelLabel}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={confirmLabel}
                  onPress={onConfirm}
                  style={({ pressed }) => [
                    styles.confirmButton,
                    { backgroundColor: confirmBg, borderWidth: 1, borderColor: confirmBg },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.confirmButtonText, { color: confirmTextColor }]}>
                    {confirmLabel}
                  </Text>
                </Pressable>
              </View>
            </Pressable>
          </Animated.View>
        </Pressable>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  sheetHandleWrap: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 4,
  },
  sheetHandleBar: {
    width: 38,
    height: 4,
    borderRadius: 999,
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
  },
  confirmHit: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  confirmWrap: {
    width: '100%',
    maxWidth: 360,
  },
  confirmCard: {
    borderWidth: 1,
    borderRadius: 22,
    padding: 22,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 16,
  },
  confirmIcon: {
    width: 44,
    height: 44,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  confirmTitle: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.35,
  },
  confirmMessage: {
    marginTop: 7,
    fontSize: 14,
    lineHeight: 20,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 22,
  },
  confirmButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 13,
    paddingVertical: 13,
  },
  confirmCancel: {
    borderWidth: 1,
  },
  confirmButtonText: {
    fontWeight: '700',
    fontSize: 14,
  },
  pressed: {
    opacity: 0.8,
    transform: [{ scale: 0.98 }],
  },
});
