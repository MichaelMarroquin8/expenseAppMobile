import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PremiumCard, Screen, SectionTitle } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { useFinanceStore } from '../../store/useFinanceStore';

export function MerchantRulesScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const rules = useFinanceStore((state) => state.merchantRules);
  const visible = rules.filter((rule) => !rule.removed);
  const deleteMerchantRule = useFinanceStore((state) => state.deleteMerchantRule);

  return (
    <Screen>
      <ScrollView contentContainerStyle={[styles.container, { paddingBottom: Math.max(insets.bottom + 24, 32) }]}>
        <SectionTitle
          title="Reglas de comercio"
          subtitle="Cuando un comercio se repite, la app propone la misma categoría en el registro y en los avisos."
        />
        {visible.length === 0 ? (
          <PremiumCard>
            <Text style={[styles.empty, { color: theme.textMuted }]}>
              Todavía no hay reglas. Guarda un gasto con comercio, por ejemplo Éxito o Rappi, y la próxima vez la categoría queda lista.
            </Text>
          </PremiumCard>
        ) : (
          visible.map((rule) => (
            <PremiumCard key={rule.id}>
              <View style={styles.row}>
                <View style={styles.text}>
                  <Text style={[styles.merchant, { color: theme.text }]}>{rule.merchant}</Text>
                  <Text style={[styles.meta, { color: theme.textMuted }]}>
                    {rule.kind === 'income' ? 'Ingreso' : 'Gasto'} · {rule.category}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Quitar regla de ${rule.merchant}`}
                  onPress={() => deleteMerchantRule(rule.id)}
                  hitSlop={8}
                >
                  <Ionicons name="trash-outline" size={20} color={theme.danger} />
                </Pressable>
              </View>
            </PremiumCard>
          ))
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  empty: { fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1 },
  merchant: { fontWeight: '700', fontSize: 16 },
  meta: { marginTop: 2, fontSize: 13 },
});
