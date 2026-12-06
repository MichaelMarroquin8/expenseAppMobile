import { useEffect } from 'react';
import { Linking } from 'react-native';

export type WidgetDeepLinkAction = 'quick-add' | 'inbox' | 'dashboard';

type Listener = (action: WidgetDeepLinkAction) => void;

let pendingAction: WidgetDeepLinkAction | null = null;
const listeners = new Set<Listener>();

const parseWidgetUrl = (url: string | null | undefined): WidgetDeepLinkAction | null => {
  if (!url) return null;
  const normalized = url.trim().toLowerCase();
  if (!normalized.startsWith('exp+expenseapp://')) return null;
  const route = normalized.slice('exp+expenseapp://'.length).replace(/^\/+/, '').split(/[/?#]/)[0];
  if (route === 'quick-add') return 'quick-add';
  if (route === 'inbox') return 'inbox';
  if (route === 'dashboard') return 'dashboard';
  return null;
};

const dispatchAction = (action: WidgetDeepLinkAction) => {
  if (listeners.size === 0) {
    pendingAction = action;
    return;
  }
  for (const listener of listeners) {
    listener(action);
  }
};

/** Escucha URLs iniciales y en caliente enviadas por el widget, incluso antes de desbloquear PIN. */
export function useInitWidgetDeepLinks() {
  useEffect(() => {
    let active = true;
    Linking.getInitialURL()
      .then((url) => {
        if (!active) return;
        const action = parseWidgetUrl(url);
        if (action) dispatchAction(action);
      })
      .catch(() => undefined);

    const sub = Linking.addEventListener('url', ({ url }) => {
      const action = parseWidgetUrl(url);
      if (action) dispatchAction(action);
    });

    return () => {
      active = false;
      sub.remove();
    };
  }, []);
}

/** Consume acciones pendientes del widget una vez montado el navegador principal (post-AppLockGate). */
export function useWidgetDeepLinkConsumer(onAction: Listener) {
  useEffect(() => {
    listeners.add(onAction);
    if (pendingAction) {
      const action = pendingAction;
      pendingAction = null;
      onAction(action);
    }
    return () => {
      listeners.delete(onAction);
    };
  }, [onAction]);
}
