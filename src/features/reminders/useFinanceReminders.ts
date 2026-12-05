import { useEffect, useRef } from 'react';
import { useFinanceStore } from '../../store/useFinanceStore';
import { refreshFinanceReminders } from './scheduleFinanceReminders';

/** Mantiene los avisos del sistema alineados con tarjetas, deudas y metas. */
export function useFinanceReminders(ready: boolean) {
  const enabled = useFinanceStore((state) => state.settings.remindersEnabled);
  const currency = useFinanceStore((state) => state.settings.currency);
  const cards = useFinanceStore((state) => state.cards);
  const accounts = useFinanceStore((state) => state.accounts);
  const goals = useFinanceStore((state) => state.goals);
  const generation = useRef(0);

  useEffect(() => {
    if (!ready) return;
    const current = ++generation.current;
    const timer = setTimeout(() => {
      void refreshFinanceReminders({ enabled, currency, cards, accounts, goals }).catch(() => {
        if (generation.current !== current) return;
      });
    }, 600);
    return () => clearTimeout(timer);
  }, [accounts, cards, currency, enabled, goals, ready]);
}
