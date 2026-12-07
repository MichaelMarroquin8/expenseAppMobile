import type { Ionicons } from '@expo/vector-icons';

export type AppAlertButtonStyle = 'default' | 'cancel' | 'destructive';

export interface AppAlertButton {
  text?: string;
  onPress?: () => void;
  style?: AppAlertButtonStyle;
}

export type AppAlertTone = 'neutral' | 'success' | 'warning' | 'danger';

export interface AppAlertOptions {
  cancelable?: boolean;
  tone?: AppAlertTone;
  icon?: keyof typeof Ionicons.glyphMap;
}

export interface AppAlertRequest {
  id: number;
  title: string;
  message?: string;
  buttons: AppAlertButton[];
  cancelable: boolean;
  tone?: AppAlertTone;
  icon?: keyof typeof Ionicons.glyphMap;
}

type Listener = (request: AppAlertRequest) => void;

let nextId = 1;
const listeners = new Set<Listener>();
const pendingQueue: AppAlertRequest[] = [];

export const subscribeAppAlerts = (listener: Listener): (() => void) => {
  listeners.add(listener);
  if (pendingQueue.length > 0) {
    const queued = pendingQueue.splice(0, pendingQueue.length);
    for (const item of queued) {
      listener(item);
    }
  }
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Reemplazo universal estilo Mercury de `Alert.alert(...)`.
 * Acepta la misma firma `(title, message?, buttons?, options?)` para migración limpia.
 */
export const showAppAlert = (
  title: string,
  message?: string,
  buttons?: AppAlertButton[],
  options?: AppAlertOptions,
): void => {
  const normalizedButtons: AppAlertButton[] =
    buttons && buttons.length > 0 ? buttons : [{ text: 'Entendido', style: 'default' }];
  const request: AppAlertRequest = {
    id: nextId++,
    title,
    message,
    buttons: normalizedButtons,
    cancelable: options?.cancelable ?? true,
    tone: options?.tone,
    icon: options?.icon,
  };
  if (listeners.size === 0) {
    pendingQueue.push(request);
    return;
  }
  for (const listener of listeners) {
    listener(request);
  }
};
