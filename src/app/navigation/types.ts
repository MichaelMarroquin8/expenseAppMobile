import { useNavigation } from '@react-navigation/native';
import type { CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

export type TabParamList = {
  Dashboard: undefined;
  Transactions: undefined;
  QuickAdd: undefined;
  Sms: undefined;
  Settings: undefined;
};

export type RootStackParamList = {
  Tabs: undefined;
  Insights: undefined;
  Goals: undefined;
  Cards: undefined;
  CardForm: { cardId?: string; accountId?: string } | undefined;
  CardDetail: { cardId: string };
  Accounts: undefined;
  AccountDetail: { accountId: string };
  AccountForm: { accountId?: string } | undefined;
  ReceivableDebt: { accountId: string; debtId?: string };
  InvestmentHolding: { accountId: string; holdingId?: string };
  Categories: undefined;
  MerchantRules: undefined;
  Budgets: undefined;
  Recurring: undefined;
  AiSettings: undefined;
  AiAnalyst: { monthKey?: string } | undefined;
  CurrencySelect: undefined;
  TransactionDetail: { transactionId: string };
  CategoryPeriod: {
    category: string;
    kind: 'expense' | 'income';
    periodMode: 'month' | 'year';
    periodId: string;
    color: string;
  };
};

export type AppNavigationProp = CompositeNavigationProp<
  BottomTabNavigationProp<TabParamList>,
  NativeStackNavigationProp<RootStackParamList>
>;

export const useAppNavigation = () => useNavigation<AppNavigationProp>();

export const useStackNavigation = <K extends keyof RootStackParamList>() =>
  useNavigation<NativeStackNavigationProp<RootStackParamList, K>>();
