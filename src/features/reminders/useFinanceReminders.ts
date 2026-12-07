import { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useFinanceStore } from '../../store/useFinanceStore';
import {
  checkAndNotifyBudgetAlerts,
  refreshFinanceReminders,
} from './scheduleFinanceReminders';

/** Mantiene los avisos del sistema alineados con tarjetas, gastos fijos, metas y presupuestos. */
export function useFinanceReminders(ready: boolean) {
  const { enabled, currency, cards, accounts, goals, transactions, budgets } = useFinanceStore(
    useShallow((state) => ({
      enabled: state.settings.remindersEnabled,
      currency: state.settings.currency,
      cards: state.cards,
      accounts: state.accounts,
      goals: state.goals,
      transactions: state.transactions,
      budgets: state.budgets,
    })),
  );
  const generation = useRef(0);

  useEffect(() => {
    if (!ready) return;
    const current = ++generation.current;
    const timer = setTimeout(() => {
      refreshFinanceReminders({
        enabled,
        currency,
        cards,
        accounts,
        goals,
        transactions,
        budgets,
      }).catch((error) => {
        if (generation.current !== current) return;
        console.warn('[reminders] no se pudieron reprogramar los avisos', error);
      });
    }, 600);
    return () => clearTimeout(timer);
  }, [accounts, budgets, cards, currency, enabled, goals, ready, transactions]);

  useEffect(() => {
    if (!ready || !enabled || budgets.length === 0) return;
    const timer = setTimeout(() => {
      checkAndNotifyBudgetAlerts({ enabled, budgets, transactions, currency }).catch((error) => {
        console.warn('[reminders] no se pudieron revisar alertas de presupuesto', error);
      });
    }, 900);
    return () => clearTimeout(timer);
  }, [budgets, currency, enabled, ready, transactions]);
}
