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
import React, { useCallback, useMemo, useState } from 'react';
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
import { RecurringScreen } from '../../features/recurring/RecurringScreen';
import { AiSettingsScreen } from '../../features/ai/AiSettingsScreen';
import { AiAnalystScreen } from '../../features/ai/AiAnalystScreen';
import { CurrencySelectScreen } from '../../features/settings/CurrencySelectScreen';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { QuickAddTransactionModal } from '../../features/transactions/QuickAddTransactionModal';
import { TransactionDetailScreen } from '../../features/transactions/TransactionDetailScreen';
import {
  type WidgetDeepLinkAction,
  useWidgetDeepLinkConsumer,
} from '../../features/widget/widgetDeepLink';
import { useFinanceStore } from '../../store/useFinanceStore';
import { type RootStackParamList, type TabParamList, useAppNavigation } from './types';

export type { RootStackParamList, TabParamList } from './types';

const Tab = createBottomTabNavigator<TabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

const TAB_ICONS: Record<
  Exclude<keyof TabParamList, 'QuickAdd'>,
  { active: keyof typeof Ionicons.glyphMap; inactive: keyof typeof Ionicons.glyphMap }
> = {
  Dashboard: { active: 'home', inactive: 'home-outline' },
  Transactions: { active: 'swap-horizontal', inactive: 'swap-horizontal-outline' },
  Sms: { active: 'mail-unread', inactive: 'mail-outline' },
  Settings: { active: 'ellipsis-horizontal', inactive: 'ellipsis-horizontal' },
};

const EmptyPlaceholder = () => null;

/**
 * Botón estable para pestañas. Omite `ref` (LegacyRef incompatible con Pressable en React 19)
 * y añade respuesta táctil sutil.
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
      style={({ pressed }) => [style, pressed && styles.tabPressed]}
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
  const navigation = useAppNavigation();
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  const hasPendingInbox = useFinanceStore((state) =>
    state.smsDetections.some(
      (det) => det.status === 'pending' && !det.duplicate && typeof det.amount === 'number' && det.amount > 0,
    ),
  );

  const handleWidgetAction = useCallback(
    (action: WidgetDeepLinkAction) => {
      if (action === 'quick-add') {
        setQuickAddOpen(true);
        return;
      }
      if (action === 'inbox') {
        navigation.navigate('Sms');
        return;
      }
      if (action === 'dashboard') {
        navigation.navigate('Dashboard');
      }
    },
    [navigation],
  );

  useWidgetDeepLinkConsumer(handleWidgetAction);

  return (
    <View style={styles.tabsContainer}>
      <Tab.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          safeAreaInsets: { top: 0, bottom: 0 },
          tabBarActiveTintColor: theme.text,
          tabBarInactiveTintColor: theme.textMuted,
          tabBarButton: TabBarButton,
          tabBarLabelStyle: styles.tabLabel,
          tabBarStyle: {
            backgroundColor: theme.surface,
            borderTopWidth: 1,
            borderTopColor: theme.border,
            height: 60 + insets.bottom,
            paddingBottom: insets.bottom + 4,
            paddingTop: 6,
            paddingHorizontal: 4,
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            elevation: 0,
          },
          tabBarIcon: ({ color, focused }) => {
            if (route.name === 'QuickAdd') {
              return (
                <View style={[styles.centerAddBtn, { backgroundColor: theme.text }]}>
                  <Ionicons name="add" size={24} color={theme.background} />
                </View>
              );
            }
            const icons = TAB_ICONS[route.name];
            return (
              <View style={styles.iconWrap}>
                <Ionicons name={focused ? icons.active : icons.inactive} size={21} color={color} />
                {route.name === 'Sms' && hasPendingInbox ? (
                  <View style={[styles.unreadDot, { backgroundColor: theme.primary, borderColor: theme.surface }]} />
                ) : null}
              </View>
            );
          },
        })}
      >
        <Tab.Screen name="Dashboard" component={DashboardScreen} options={{ title: 'Inicio' }} />
        <Tab.Screen name="Transactions" component={TransactionsScreen} options={{ title: 'Movs' }} />
        <Tab.Screen
          name="QuickAdd"
          component={EmptyPlaceholder}
          options={{
            title: '',
            tabBarLabel: () => null,
            tabBarAccessibilityLabel: 'Agregar movimiento',
          }}
          listeners={{
            tabPress: (event) => {
              event.preventDefault();
              setQuickAddOpen(true);
            },
          }}
        />
        <Tab.Screen name="Sms" component={SmsInboxScreen} options={{ title: 'Inbox' }} />
        <Tab.Screen name="Settings" component={SettingsScreen} options={{ title: 'Más' }} />
      </Tab.Navigator>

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
      headerStyle: { backgroundColor: theme.background },
      headerShadowVisible: false,
      headerTintColor: theme.text,
      headerTitleStyle: { fontWeight: '700' as const, fontSize: 16 },
      contentStyle: { backgroundColor: theme.background },
    }),
    [theme.background, theme.text],
  );

  return (
    <NavigationContainer theme={navigationTheme}>
      <Stack.Navigator screenOptions={stackScreenOptions}>
        <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
        <Stack.Screen name="Insights" component={InsightsScreen} options={{ title: 'Gráficos' }} />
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
        <Stack.Screen name="Recurring" component={RecurringScreen} options={{ title: 'Recurrentes y fijos' }} />
        <Stack.Screen name="AiSettings" component={AiSettingsScreen} options={{ title: 'Inteligencia Artificial' }} />
        <Stack.Screen name="AiAnalyst" component={AiAnalystScreen} options={{ title: 'Analista IA' }} />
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
  tabPressed: {
    opacity: 0.65,
  },
  tabLabel: {
    fontSize: 10,
    fontWeight: '600',
    marginTop: 1,
  },
  iconWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadDot: {
    position: 'absolute',
    top: -1,
    right: -3,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
  },
  centerAddBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
});
