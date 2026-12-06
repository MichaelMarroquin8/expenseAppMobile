import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { useFinanceStore } from '../../store/useFinanceStore';
import {
  buildWidgetSummary,
  isAndroidWidgetAvailable,
  syncAndroidWidget,
} from './androidWidgetSync';

/** Mantiene el widget nativo de Android sincronizado con el mes actual y el Inbox. */
export function useWidgetSync(ready: boolean) {
  const { transactions, smsDetections, currency, balancesHidden } = useFinanceStore(
    useShallow((state) => ({
      transactions: state.transactions,
      smsDetections: state.smsDetections,
      currency: state.settings.currency,
      balancesHidden: state.settings.balancesHidden,
    })),
  );

  const [dayTick, setDayTick] = useState(0);
  const lastSyncedHiddenRef = useRef<boolean | null>(null);
  const lastAppStateRef = useRef<AppStateStatus>(AppState.currentState);

  useEffect(() => {
    if (!isAndroidWidgetAvailable()) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      const prev = lastAppStateRef.current;
      lastAppStateRef.current = nextState;
      if (prev !== 'active' && nextState === 'active') {
        setDayTick((tick) => tick + 1);
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!ready || !isAndroidWidgetAvailable()) return;

    // Solo propaga `hidden` cuando el usuario cambió el ojo dentro de la app (o al primer sync),
    // para no pisar el botón de ojo tocado directamente en el widget.
    const shouldPushHidden =
      lastSyncedHiddenRef.current === null || lastSyncedHiddenRef.current !== balancesHidden;

    const timer = setTimeout(() => {
      const payload = buildWidgetSummary({
        transactions,
        smsDetections,
        currency,
        hidden: shouldPushHidden ? balancesHidden : undefined,
      });
      syncAndroidWidget(payload)
        .then(() => {
          lastSyncedHiddenRef.current = balancesHidden;
        })
        .catch(() => undefined);
    }, 250);

    return () => clearTimeout(timer);
  }, [balancesHidden, currency, dayTick, ready, smsDetections, transactions]);
}
