import { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useFinanceStore } from '../../store/useFinanceStore';
import { refreshFinanceReminders } from './scheduleFinanceReminders';

/** Mantiene los avisos del sistema alineados con tarjetas, deudas y metas. */
export function useFinanceReminders(ready: boolean) {
  const { enabled, currency, cards, accounts, goals } = useFinanceStore(
    useShallow((state) => ({
      enabled: state.settings.remindersEnabled,
      currency: state.settings.currency,
      cards: state.cards,
      accounts: state.accounts,
      goals: state.goals,
    })),
  );
  const generation = useRef(0);

  useEffect(() => {
    if (!ready) return;
    const current = ++generation.current;
    const timer = setTimeout(() => {
      refreshFinanceReminders({ enabled, currency, cards, accounts, goals }).catch((error) => {
        if (generation.current !== current) return;
        console.warn('[reminders] no se pudieron reprogramar los avisos', error);
      });
    }, 600);
    return () => clearTimeout(timer);
  }, [accounts, cards, currency, enabled, goals, ready]);
}
