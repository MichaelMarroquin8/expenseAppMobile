import { Ionicons } from '@expo/vector-icons';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
} from '@react-navigation/native';
import {
  type BottomTabBarButtonProps,
  createBottomTabNavigator,
} from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React, { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DashboardScreen } from '../../features/dashboard/DashboardScreen';
import { TransactionsScreen } from '../../features/transactions/TransactionsScreen';
import { CategoryPeriodScreen, InsightsScreen } from '../../features/insights';
import { BudgetsScreen } from '../../features/budgets/BudgetsScreen';
import { SmsInboxScreen } from '../../features/sms/SmsInboxScreen';
import { SettingsScreen } from '../../features/settings/SettingsScreen';
import { GoalsScreen } from '../../features/goals/GoalsScreen';
import { CardFormScreen, CardsScreen } from '../../features/cards/CardsScreen';
import { CardDetailScreen } from '../../features/cards/CardDetailScreen';
import { AccountsScreen } from '../../features/accounts/AccountsScreen';
import { AccountDetailScreen } from '../../features/accounts/AccountDetailScreen';
import { AccountFormScreen } from '../../features/accounts/AccountFormScreen';
import { ReceivableDebtScreen } from '../../features/accounts/ReceivableDebtScreen';
import { InvestmentHoldingScreen } from '../../features/accounts/InvestmentHoldingScreen';
import { CategoriesScreen } from '../../features/categories';
import { MerchantRulesScreen } from '../../features/merchants/MerchantRulesScreen';
import { CurrencySelectScreen } from '../../features/settings/CurrencySelectScreen';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { QuickAddTransactionModal } from '../../features/transactions/QuickAddTransactionModal';
import { TransactionDetailScreen } from '../../features/transactions/TransactionDetailScreen';
import type { RootStackParamList, TabParamList } from './types';

export type { RootStackParamList, TabParamList } from './types';

const Tab = createBottomTabNavigator<TabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

const TAB_ICONS: Record<
  keyof TabParamList,
  { active: keyof typeof Ionicons.glyphMap; inactive: keyof typeof Ionicons.glyphMap }
> = {
  Dashboard: { active: 'grid', inactive: 'grid-outline' },
  Transactions: { active: 'swap-horizontal', inactive: 'swap-horizontal-outline' },
  Insights: { active: 'pie-chart', inactive: 'pie-chart-outline' },
  Sms: { active: 'chatbubble-ellipses', inactive: 'chatbubble-ellipses-outline' },
  Settings: { active: 'settings', inactive: 'settings-outline' },
};

/**
 * Componente estable fuera de screenOptions.
 * Omite `ref` (LegacyRef incompatible con Pressable en React 19) para cumplir TS estricto.
 */
function TabBarButton({
  ref: _ref,
  style,
  pressColor: _pressColor,
  pressOpacity: _pressOpacity,
  hoverEffect: _hoverEffect,
  onPress,
  ...rest
}: BottomTabBarButtonProps) {
  return (
    <Pressable
      {...rest}
      android_ripple={null}
      style={style}
      onPress={(event) => {
        if (Platform.OS === 'web' && event != null && 'preventDefault' in event) {
          const webEvent = event as unknown as {
            metaKey?: boolean;
            altKey?: boolean;
            ctrlKey?: boolean;
            shiftKey?: boolean;
            button?: number;
            preventDefault: () => void;
          };
          const hasModifier =
            webEvent.metaKey || webEvent.altKey || webEvent.ctrlKey || webEvent.shiftKey;
          const isLeftClick = webEvent.button == null || webEvent.button === 0;
          if (hasModifier || !isLeftClick) return;
          webEvent.preventDefault();
        }
        onPress?.(event);
      }}
    />
  );
}

function Tabs() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  return (
    <View style={styles.tabsContainer}>
      <Tab.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          safeAreaInsets: { top: 0, bottom: 0 },
          tabBarActiveTintColor: theme.primary,
          tabBarInactiveTintColor: theme.textMuted,
          tabBarButton: TabBarButton,
          tabBarStyle: {
            backgroundColor: theme.surface,
            borderTopColor: theme.border,
            height: 58 + insets.bottom,
            paddingBottom: insets.bottom,
            paddingTop: 6,
            margin: 0,
            left: 0,
            right: 0,
            bottom: 0,
            borderTopLeftRadius: 18,
            borderTopRightRadius: 18,
            borderBottomLeftRadius: 0,
            borderBottomRightRadius: 0,
            position: 'absolute',
            elevation: 0,
          },
          tabBarIcon: ({ color, focused, size }) => {
            const icons = TAB_ICONS[route.name];
            return (
              <View style={[styles.tabIconSlot, focused && { backgroundColor: theme.border }]}>
                <Ionicons name={focused ? icons.active : icons.inactive} size={size} color={color} />
              </View>
            );
          },
        })}
      >
        <Tab.Screen name="Dashboard" component={DashboardScreen} options={{ title: 'Inicio' }} />
        <Tab.Screen name="Transactions" component={TransactionsScreen} options={{ title: 'Movs' }} />
        <Tab.Screen name="Insights" component={InsightsScreen} options={{ title: 'Gráficos' }} />
        <Tab.Screen name="Sms" component={SmsInboxScreen} options={{ title: 'Inbox' }} />
        <Tab.Screen name="Settings" component={SettingsScreen} options={{ title: 'Más' }} />
      </Tab.Navigator>

      <Pressable
        style={[
          styles.quickAddButton,
          {
            bottom: Math.max(insets.bottom + 46, 56),
            backgroundColor: theme.primary,
            borderColor: theme.surface,
          },
        ]}
        onPress={() => setQuickAddOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Agregar movimiento"
      >
        <Ionicons name="add" size={30} color="#fff" />
      </Pressable>

      <QuickAddTransactionModal open={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
    </View>
  );
}

export function MainNavigator() {
  const { activeMode, theme } = useAppTheme();

  const navigationTheme = useMemo(
    () => ({
      ...(activeMode === 'dark' ? DarkTheme : DefaultTheme),
      colors: {
        ...(activeMode === 'dark' ? DarkTheme.colors : DefaultTheme.colors),
        background: theme.background,
        card: theme.surface,
        border: theme.border,
        text: theme.text,
        primary: theme.primary,
      },
    }),
    [activeMode, theme.background, theme.border, theme.primary, theme.surface, theme.text],
  );

  const stackScreenOptions = useMemo(
    () => ({
      headerStyle: { backgroundColor: theme.surface },
      headerTintColor: theme.text,
      contentStyle: { backgroundColor: theme.background },
    }),
    [theme.background, theme.surface, theme.text],
  );

  return (
    <NavigationContainer theme={navigationTheme}>
      <Stack.Navigator screenOptions={stackScreenOptions}>
        <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
        <Stack.Screen name="Goals" component={GoalsScreen} options={{ title: 'Metas' }} />
        <Stack.Screen name="Cards" component={CardsScreen} options={{ title: 'Tarjetas' }} />
        <Stack.Screen
          name="CardForm"
          component={CardFormScreen}
          options={{ title: 'Tarjeta', headerTitleAlign: 'center' }}
        />
        <Stack.Screen
          name="CardDetail"
          component={CardDetailScreen}
          options={{ title: 'Tarjeta', headerTitleAlign: 'center' }}
        />
        <Stack.Screen name="Accounts" component={AccountsScreen} options={{ title: 'Cuentas' }} />
        <Stack.Screen
          name="AccountDetail"
          component={AccountDetailScreen}
          options={{ title: 'Detalles', headerTitleAlign: 'center' }}
        />
        <Stack.Screen
          name="AccountForm"
          component={AccountFormScreen}
          options={({ route }) => ({
            headerTitleAlign: 'center',
            title: route.params?.accountId ? 'Editar' : 'Nueva cuenta',
          })}
        />
        <Stack.Screen
          name="ReceivableDebt"
          component={ReceivableDebtScreen}
          options={{ title: 'Deuda', headerTitleAlign: 'center' }}
        />
        <Stack.Screen
          name="InvestmentHolding"
          component={InvestmentHoldingScreen}
          options={{ title: 'Acción', headerTitleAlign: 'center' }}
        />
        <Stack.Screen name="Categories" component={CategoriesScreen} options={{ title: 'Categorías' }} />
        <Stack.Screen name="MerchantRules" component={MerchantRulesScreen} options={{ title: 'Comercios' }} />
        <Stack.Screen name="Budgets" component={BudgetsScreen} options={{ title: 'Presupuestos' }} />
        <Stack.Screen
          name="CurrencySelect"
          component={CurrencySelectScreen}
          options={{ headerShown: false, title: 'Seleccionar' }}
        />
        <Stack.Screen
          name="TransactionDetail"
          component={TransactionDetailScreen}
          options={{ title: 'Detalles', headerTitleAlign: 'center' }}
        />
        <Stack.Screen
          name="CategoryPeriod"
          component={CategoryPeriodScreen}
          options={({ route }) => ({
            title: route.params.category,
            headerTitleAlign: 'center',
          })}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  tabsContainer: {
    flex: 1,
  },
  tabIconSlot: {
    width: 56,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickAddButton: {
    position: 'absolute',
    right: 22,
    width: 62,
    height: 62,
    borderRadius: 31,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 4,
    zIndex: 10,
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
});
