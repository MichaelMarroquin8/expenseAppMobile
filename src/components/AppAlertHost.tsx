import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useAppTheme } from '../core/theme/ThemeProvider';
import {
  type AppAlertButton,
  type AppAlertRequest,
  type AppAlertTone,
  subscribeAppAlerts,
} from '../core/ui/appAlert';

const inferVisuals = (
  request: AppAlertRequest,
): { tone: AppAlertTone; icon: keyof typeof Ionicons.glyphMap } => {
  if (request.tone && request.icon) {
    return { tone: request.tone, icon: request.icon };
  }

  const text = `${request.title} ${request.message ?? ''}`.toLowerCase();
  const hasDestructive = request.buttons.some((btn) => btn.style === 'destructive');

  let tone: AppAlertTone = request.tone ?? 'neutral';
  if (!request.tone) {
    if (hasDestructive || /error|fall[oó]|no fue posible|no se pudo|no se guard[oó]|rechaz/.test(text)) {
      tone = 'danger';
    } else if (/listo|actualiz|restaurad|combinad|activad|éxito|guardad/.test(text)) {
      tone = 'success';
    } else if (/presupuesto|requerid|incomplet|inválid|permiso|mínimo|supera|menor que|ya está|no parece/.test(text)) {
      tone = 'warning';
    }
  }

  let icon: keyof typeof Ionicons.glyphMap = request.icon ?? 'information-circle-outline';
  if (!request.icon) {
    if (tone === 'danger') {
      icon = hasDestructive ? 'trash-outline' : 'alert-circle-outline';
    } else if (tone === 'success') {
      icon = 'checkmark-circle-outline';
    } else if (tone === 'warning') {
      icon = /presupuesto/.test(text) ? 'stats-chart-outline' : 'warning-outline';
    }
  }

  return { tone, icon };
};

export function AppAlertHost() {
  const { theme, activeMode } = useAppTheme();
  const [queue, setQueue] = useState<AppAlertRequest[]>([]);
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.94)).current;

  useEffect(() => {
    return subscribeAppAlerts((request) => {
      setQueue((prev) => [...prev, request]);
    });
  }, []);

  const current = queue[0] ?? null;

  useEffect(() => {
    if (!current) return;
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
  }, [current?.id, opacityAnim, scaleAnim]);

  const dismiss = (onAfter?: () => void) => {
    setQueue((prev) => prev.slice(1));
    if (onAfter) {
      setTimeout(onAfter, 0);
    }
  };

  const handleBackdropPress = () => {
    if (!current || !current.cancelable) return;
    const cancelBtn = current.buttons.find((btn) => btn.style === 'cancel');
    dismiss(cancelBtn?.onPress);
  };

  if (!current) return null;

  const { tone, icon } = inferVisuals(current);
  const accentColor =
    tone === 'danger'
      ? theme.danger
      : tone === 'success'
        ? theme.success
        : tone === 'warning'
          ? theme.warning
          : theme.text;
  const iconBg = tone === 'neutral' ? theme.surface : `${accentColor}1A`;
  const backdropColor = activeMode === 'dark' ? 'rgba(0, 0, 0, 0.74)' : 'rgba(9, 9, 11, 0.48)';
  const stacked = current.buttons.length > 2;

  const renderButton = (btn: AppAlertButton, index: number) => {
    const isCancel = btn.style === 'cancel';
    const isDestructive = btn.style === 'destructive';
    const isPrimary = !isCancel && !isDestructive && (current.buttons.length === 1 || index === current.buttons.length - 1);

    const bgColor = isDestructive
      ? theme.danger
      : isPrimary
        ? theme.text
        : theme.surface;
    const borderColor = isDestructive
      ? theme.danger
      : isPrimary
        ? theme.text
        : theme.border;
    const textColor = isDestructive
      ? '#FFFFFF'
      : isPrimary
        ? theme.background
        : theme.text;

    return (
      <Pressable
        key={`${current.id}-${index}-${btn.text ?? 'ok'}`}
        accessibilityRole="button"
        accessibilityLabel={btn.text ?? 'Entendido'}
        onPress={() => dismiss(btn.onPress)}
        style={({ pressed }) => [
          styles.button,
          !stacked && styles.buttonFlex,
          { backgroundColor: bgColor, borderColor },
          pressed && styles.pressed,
        ]}
      >
        <Text style={[styles.buttonText, { color: textColor }]} numberOfLines={1}>
          {btn.text ?? 'Entendido'}
        </Text>
      </Pressable>
    );
  };

  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      animationType="none"
      onRequestClose={handleBackdropPress}
    >
      <Animated.View style={[styles.backdrop, { backgroundColor: backdropColor, opacity: opacityAnim }]}>
        <Pressable style={styles.backdropHit} onPress={handleBackdropPress}>
          <Animated.View
            style={[
              styles.cardWrap,
              { transform: [{ scale: scaleAnim }] },
            ]}
          >
            <Pressable
              style={[
                styles.card,
                { backgroundColor: theme.card, borderColor: theme.border },
              ]}
              onPress={() => undefined}
            >
              <View style={[styles.iconBadge, { backgroundColor: iconBg }]}>
                <Ionicons name={icon} size={22} color={accentColor} />
              </View>
              <Text style={[styles.title, { color: theme.text }]}>{current.title}</Text>
              {current.message ? (
                <Text style={[styles.message, { color: theme.textMuted }]}>{current.message}</Text>
              ) : null}
              <View style={[styles.actions, stacked && styles.actionsStacked]}>
                {current.buttons.map(renderButton)}
              </View>
            </Pressable>
          </Animated.View>
        </Pressable>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
  },
  backdropHit: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  cardWrap: {
    width: '100%',
    maxWidth: 360,
  },
  card: {
    borderWidth: 1,
    borderRadius: 22,
    padding: 22,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 16,
  },
  iconBadge: {
    width: 44,
    height: 44,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.35,
  },
  message: {
    marginTop: 7,
    fontSize: 14,
    lineHeight: 20,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 22,
  },
  actionsStacked: {
    flexDirection: 'column',
  },
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 13,
    borderWidth: 1,
    paddingVertical: 13,
    paddingHorizontal: 14,
  },
  buttonFlex: {
    flex: 1,
  },
  buttonText: {
    fontWeight: '700',
    fontSize: 14,
  },
  pressed: {
    opacity: 0.8,
    transform: [{ scale: 0.98 }],
  },
});
