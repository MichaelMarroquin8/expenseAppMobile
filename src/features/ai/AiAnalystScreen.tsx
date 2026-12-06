import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { RouteProp, useFocusEffect, useRoute } from '@react-navigation/native';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { type RootStackParamList, useAppNavigation } from '../../app/navigation/types';
import {
  type AiStructuredReport,
  askAiFinancialQuestion,
  generateMonthlyAiReport,
  type InsightTone,
} from '../../backend/aiClient';
import { convertToBase, getExchangeRates } from '../../backend/exchangeRates';
import { KeyboardSafeScroll } from '../../components/KeyboardSafeScroll';
import { Field, PremiumCard, Screen } from '../../components/ui';
import { useAppTheme } from '../../core/theme/ThemeProvider';
import { tabularNums } from '../../core/theme/tokens';
import { formatMoney, monthKey } from '../../core/utils/format';
import { type AiAnalysisMode, buildAiMonthlyDossier } from '../../domain/aiFinancialContext';
import { useFinanceStore } from '../../store/useFinanceStore';
import {
  getAiProviderMeta,
  resolveActiveAiCredentials,
  type ResolvedAiCredentials,
} from './aiConfigStore';

type AnalystTab = AiAnalysisMode | 'qa';

type AnalystRoute = RouteProp<RootStackParamList, 'AiAnalyst'>;

const SHORT_MONTH_FORMATTER = new Intl.DateTimeFormat('es-CO', {
  month: 'short',
  year: '2-digit',
});

const MODE_TABS: ReadonlyArray<{ id: AnalystTab; label: string }> = [
  { id: 'diagnosis', label: 'Diagnóstico' },
  { id: 'leaks', label: 'Hormiga' },
  { id: 'plan', label: 'Plan' },
  { id: 'qa', label: 'Preguntar' },
];

const QUICK_QUESTIONS = [
  '¿Cuánto puedo gastar por día hasta fin de mes sin afectar mis fijos?',
  '¿En qué comercios o días estoy fugando más dinero sin notarlo?',
  '¿Qué prioridad me recomiendas para bajar mis tarjetas y ahorrar más?',
] as const;

const reportCacheKey = (mk: string, mode: AiAnalysisMode) =>
  `expenseapp.ai.report.v1.${mk}.${mode}`;

export function AiAnalystScreen() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const navigation = useAppNavigation();
  const route = useRoute<AnalystRoute>();

  const { transactions, accounts, holdings, budgets, goals, cards, currency } = useFinanceStore(
    useShallow((state) => ({
      transactions: state.transactions,
      accounts: state.accounts,
      holdings: state.holdings,
      budgets: state.budgets,
      goals: state.goals,
      cards: state.cards,
      currency: state.settings.currency,
    })),
  );

  const [selectedMonth, setSelectedMonth] = useState<string>(
    () => route.params?.monthKey ?? monthKey(),
  );
  const [activeTab, setActiveTab] = useState<AnalystTab>('diagnosis');
  const [creds, setCreds] = useState<ResolvedAiCredentials | null>(null);
  const [credsLoaded, setCredsLoaded] = useState(false);
  const [rates, setRates] = useState<Record<string, number> | null>(null);

  const [report, setReport] = useState<AiStructuredReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [qaHistory, setQaHistory] = useState<Array<{ q: string; a: string; at: string }>>([]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: 'Analista IA',
      headerRight: () => (
        <Pressable
          onPress={() => navigation.navigate('AiSettings')}
          hitSlop={10}
          style={styles.headerBtn}
          accessibilityRole="button"
          accessibilityLabel="Configurar IA"
        >
          <Ionicons name="options-outline" size={21} color={theme.text} />
        </Pressable>
      ),
    });
  }, [navigation, theme.text]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void resolveActiveAiCredentials().then((resolved) => {
        if (active) {
          setCreds(resolved);
          setCredsLoaded(true);
        }
      });
      return () => {
        active = false;
      };
    }, []),
  );

  useEffect(() => {
    let cancelled = false;
    getExchangeRates(currency)
      .then((res) => {
        if (!cancelled) setRates(res);
      })
      .catch(() => {
        if (!cancelled) setRates({ [currency]: 1 });
      });
    return () => {
      cancelled = true;
    };
  }, [currency]);

  const toBase = useCallback(
    (amount: number, code: string): number => {
      if (code === currency) return amount;
      if (!rates) return 0;
      return convertToBase(amount, code, currency, rates) ?? 0;
    },
    [currency, rates],
  );

  const monthOptions = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 6 }, (_, offset) => {
      const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      return {
        id: monthKey(d),
        label:
          offset === 0
            ? 'Este mes'
            : offset === 1
              ? 'Mes pasado'
              : SHORT_MONTH_FORMATTER.format(d),
      };
    });
  }, []);

  const dossier = useMemo(
    () =>
      buildAiMonthlyDossier({
        targetMonthKey: selectedMonth,
        currency,
        transactions,
        accounts,
        holdings,
        budgets,
        goals,
        cards,
        toBase,
        ratesReady: Boolean(rates),
      }),
    [accounts, budgets, cards, currency, goals, holdings, rates, selectedMonth, toBase, transactions],
  );

  // Cargar reporte cacheado para el mes y modo seleccionado
  useEffect(() => {
    if (activeTab === 'qa') return;
    let active = true;
    setErrorMsg(null);
    void AsyncStorage.getItem(reportCacheKey(selectedMonth, activeTab))
      .then((raw) => {
        if (!active) return;
        if (!raw) {
          setReport(null);
          return;
        }
        try {
          setReport(JSON.parse(raw) as AiStructuredReport);
        } catch {
          setReport(null);
        }
      })
      .catch(() => {
        if (active) setReport(null);
      });
    return () => {
      active = false;
    };
  }, [activeTab, selectedMonth]);

  const runAnalysis = async () => {
    if (activeTab === 'qa') return;
    if (!creds) {
      navigation.navigate('AiSettings');
      return;
    }
    setLoadingReport(true);
    setErrorMsg(null);
    try {
      const result = await generateMonthlyAiReport(creds, dossier, activeTab);
      setReport(result);
      await AsyncStorage.setItem(
        reportCacheKey(selectedMonth, activeTab),
        JSON.stringify(result),
      ).catch(() => undefined);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'No se pudo generar el análisis.');
    } finally {
      setLoadingReport(false);
    }
  };

  const handleAsk = async (promptText?: string) => {
    const q = (promptText ?? question).trim();
    if (!q) return;
    if (!creds) {
      navigation.navigate('AiSettings');
      return;
    }
    setAsking(true);
    setErrorMsg(null);
    if (!promptText) setQuestion('');
    try {
      const answer = await askAiFinancialQuestion(creds, dossier, q);
      setQaHistory((prev) => [{ q, a: answer, at: new Date().toISOString() }, ...prev].slice(0, 10));
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'No se pudo responder la pregunta.');
    } finally {
      setAsking(false);
    }
  };

  const providerMeta = creds ? getAiProviderMeta(creds.provider) : null;

  const toneColor = (tone: InsightTone) => {
    if (tone === 'success') return theme.success;
    if (tone === 'warning') return theme.warning;
    if (tone === 'danger') return theme.danger;
    return theme.primary;
  };

  const scoreColor = (score: number) => {
    if (score >= 75) return theme.success;
    if (score >= 55) return theme.primary;
    if (score >= 35) return theme.warning;
    return theme.danger;
  };

  return (
    <Screen>
      <KeyboardSafeScroll
        contentContainerStyle={[
          styles.container,
          { paddingBottom: Math.max(insets.bottom + 36, 48) },
        ]}
      >
        {/* Selector de mes */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.periodRow}
        >
          {monthOptions.map((option) => {
            const active = option.id === selectedMonth;
            return (
              <Pressable
                key={option.id}
                onPress={() => setSelectedMonth(option.id)}
                style={styles.periodItem}
              >
                <Text
                  style={[
                    styles.periodLabel,
                    { color: active ? theme.text : theme.textMuted },
                    active && styles.periodLabelActive,
                  ]}
                >
                  {option.label}
                </Text>
                {active ? (
                  <View style={[styles.periodUnderline, { backgroundColor: theme.text }]} />
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Pulso determinístico inmediato del mes */}
        <PremiumCard>
          <View style={styles.pulseRow}>
            <View style={styles.pulseCol}>
              <Text style={[styles.pulseLabel, { color: theme.textMuted }]}>Gastos</Text>
              <Text style={[styles.pulseVal, tabularNums, { color: theme.danger }]} numberOfLines={1}>
                {formatMoney(dossier.totals.expenses, currency)}
              </Text>
            </View>
            <View style={[styles.vDivider, { backgroundColor: theme.border }]} />
            <View style={styles.pulseCol}>
              <Text style={[styles.pulseLabel, { color: theme.textMuted }]}>Ingresos</Text>
              <Text style={[styles.pulseVal, tabularNums, { color: theme.success }]} numberOfLines={1}>
                {formatMoney(dossier.totals.income, currency)}
              </Text>
            </View>
            <View style={[styles.vDivider, { backgroundColor: theme.border }]} />
            <View style={styles.pulseCol}>
              <Text style={[styles.pulseLabel, { color: theme.textMuted }]}>
                {dossier.isCurrentMonth ? 'Disp. real' : 'Ahorro'}
              </Text>
              <Text
                style={[
                  styles.pulseVal,
                  tabularNums,
                  {
                    color: dossier.isCurrentMonth
                      ? dossier.liquidity.realAvailable >= 0
                        ? theme.text
                        : theme.danger
                      : (dossier.totals.savingsRatePct ?? 0) >= 0
                        ? theme.text
                        : theme.danger,
                  },
                ]}
                numberOfLines={1}
              >
                {dossier.isCurrentMonth
                  ? formatMoney(dossier.liquidity.realAvailable, currency)
                  : dossier.totals.savingsRatePct != null
                    ? `${Math.round(dossier.totals.savingsRatePct)}%`
                    : '—'}
              </Text>
            </View>
          </View>
          {dossier.smallExpensesSummary.count > 0 || dossier.weekendConcentration.weekendSharePct > 0 ? (
            <Text style={[styles.pulseHint, tabularNums, { color: theme.textMuted }]}>
              {dossier.smallExpensesSummary.count} gastos hormiga ({dossier.smallExpensesSummary.shareOfExpensesPct.toFixed(0)}%)
              {dossier.weekendConcentration.weekendSharePct > 0
                ? ` · ${dossier.weekendConcentration.weekendSharePct.toFixed(0)}% en fin de semana`
                : ''}
            </Text>
          ) : null}
        </PremiumCard>

        {/* Sin API Key configurada */}
        {credsLoaded && !creds ? (
          <View style={[styles.setupBlock, { borderColor: theme.border, backgroundColor: theme.card }]}>
            <View style={[styles.sparkIcon, { backgroundColor: `${theme.primary}1C` }]}>
              <Ionicons name="sparkles" size={22} color={theme.primary} />
            </View>
            <Text style={[styles.setupTitle, { color: theme.text }]}>
              Conecta tu proveedor de IA
            </Text>
            <Text style={[styles.setupBody, { color: theme.textMuted }]}>
              Elige Gemini, OpenAI o Claude y guarda tu propia API key cifrada en este dispositivo
              para analizar tus finanzas del mes y descubrir fugas ocultas.
            </Text>
            <Pressable
              onPress={() => navigation.navigate('AiSettings')}
              style={({ pressed }) => [
                styles.primaryBtn,
                { backgroundColor: theme.text, width: '100%', marginTop: 14 },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.primaryBtnText, { color: theme.background }]}>
                Configurar proveedor y API Key
              </Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* Selector de modo */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.modeRow}
            >
              {MODE_TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <Pressable
                    key={tab.id}
                    onPress={() => {
                      setActiveTab(tab.id);
                      setErrorMsg(null);
                    }}
                    style={[
                      styles.modePill,
                      { borderColor: active ? theme.text : theme.border },
                      active && { backgroundColor: theme.text },
                    ]}
                  >
                    <Text
                      style={[
                        styles.modePillText,
                        { color: active ? theme.background : theme.textMuted },
                      ]}
                    >
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {errorMsg ? (
              <View
                style={[
                  styles.errorBox,
                  { borderColor: theme.danger, backgroundColor: `${theme.danger}14` },
                ]}
              >
                <Ionicons name="alert-circle" size={16} color={theme.danger} />
                <Text style={[styles.errorText, { color: theme.danger }]}>{errorMsg}</Text>
              </View>
            ) : null}

            {activeTab !== 'qa' ? (
              <>
                <Pressable
                  disabled={loadingReport || !creds}
                  onPress={() => void runAnalysis()}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    { backgroundColor: theme.text, marginBottom: 14 },
                    loadingReport && styles.busy,
                    pressed && styles.pressed,
                  ]}
                >
                  {loadingReport ? (
                    <View style={styles.loadingRow}>
                      <ActivityIndicator size="small" color={theme.background} />
                      <Text style={[styles.primaryBtnText, { color: theme.background }]}>
                        Analizando con {providerMeta?.label ?? 'IA'}…
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.loadingRow}>
                      <Ionicons name="sparkles" size={16} color={theme.background} />
                      <Text style={[styles.primaryBtnText, { color: theme.background }]}>
                        {report
                          ? `Regenerar con ${providerMeta?.label ?? 'IA'}`
                          : `Analizar ${dossier.monthLabel} con ${providerMeta?.label ?? 'IA'}`}
                      </Text>
                    </View>
                  )}
                </Pressable>

                {report ? (
                  <>
                    {/* Tarjeta de salud financiera */}
                    <PremiumCard>
                      <View style={styles.scoreHeader}>
                        <View style={styles.scoreLeft}>
                          <Text style={[styles.scoreKicker, { color: theme.textMuted }]}>
                            SALUD FINANCIERA
                          </Text>
                          <View style={styles.scoreValueRow}>
                            <Text
                              style={[
                                styles.scoreFigure,
                                tabularNums,
                                { color: scoreColor(report.healthScore) },
                              ]}
                            >
                              {report.healthScore}
                            </Text>
                            <Text style={[styles.scoreMax, tabularNums, { color: theme.textMuted }]}>
                              / 100
                            </Text>
                          </View>
                        </View>
                        <View
                          style={[
                            styles.healthPill,
                            { backgroundColor: `${scoreColor(report.healthScore)}1A` },
                          ]}
                        >
                          <Text
                            style={[
                              styles.healthPillText,
                              { color: scoreColor(report.healthScore) },
                            ]}
                          >
                            {report.healthLabel}
                          </Text>
                        </View>
                      </View>

                      <Text style={[styles.headline, { color: theme.text }]}>{report.headline}</Text>
                      <Text style={[styles.summary, { color: theme.textMuted }]}>{report.summary}</Text>

                      <Text style={[styles.metaStamp, { color: theme.textMuted }]}>
                        {getAiProviderMeta(report.provider).label} · {report.model} ·{' '}
                        {new Date(report.generatedAt).toLocaleString('es-CO')}
                      </Text>
                    </PremiumCard>

                    {/* Hallazgos ocultos */}
                    {report.hiddenInsights.length > 0 ? (
                      <>
                        <Text style={[styles.kicker, { color: theme.textMuted }]}>
                          LO QUE NO SE VE A SIMPLE VISTA
                        </Text>
                        <PremiumCard style={styles.flushCard}>
                          {report.hiddenInsights.map((item, idx) => (
                            <View
                              key={`${item.title}_${idx}`}
                              style={[
                                styles.insightRow,
                                idx > 0 && {
                                  borderTopWidth: StyleSheet.hairlineWidth,
                                  borderTopColor: theme.border,
                                },
                              ]}
                            >
                              <View
                                style={[
                                  styles.toneDot,
                                  { backgroundColor: toneColor(item.tone) },
                                ]}
                              />
                              <View style={styles.insightBody}>
                                <View style={styles.insightTitleRow}>
                                  <Text style={[styles.insightTitle, { color: theme.text }]}>
                                    {item.title}
                                  </Text>
                                  {item.metric ? (
                                    <Text
                                      style={[
                                        styles.metricTag,
                                        tabularNums,
                                        { color: toneColor(item.tone) },
                                      ]}
                                    >
                                      {item.metric}
                                    </Text>
                                  ) : null}
                                </View>
                                <Text style={[styles.insightDetail, { color: theme.textMuted }]}>
                                  {item.detail}
                                </Text>
                              </View>
                            </View>
                          ))}
                        </PremiumCard>
                      </>
                    ) : null}

                    {/* Fugas y gastos hormiga */}
                    {report.leaks.length > 0 ? (
                      <>
                        <Text style={[styles.kicker, { color: theme.textMuted }]}>
                          FUGAS Y GASTOS HORMIGA
                        </Text>
                        <PremiumCard style={styles.flushCard}>
                          {report.leaks.map((item, idx) => (
                            <View
                              key={`${item.title}_${idx}`}
                              style={[
                                styles.insightRow,
                                idx > 0 && {
                                  borderTopWidth: StyleSheet.hairlineWidth,
                                  borderTopColor: theme.border,
                                },
                              ]}
                            >
                              <View
                                style={[
                                  styles.toneDot,
                                  { backgroundColor: toneColor(item.tone) },
                                ]}
                              />
                              <View style={styles.insightBody}>
                                <View style={styles.insightTitleRow}>
                                  <Text style={[styles.insightTitle, { color: theme.text }]}>
                                    {item.title}
                                  </Text>
                                  {item.metric ? (
                                    <Text
                                      style={[
                                        styles.metricTag,
                                        tabularNums,
                                        { color: toneColor(item.tone) },
                                      ]}
                                    >
                                      {item.metric}
                                    </Text>
                                  ) : null}
                                </View>
                                <Text style={[styles.insightDetail, { color: theme.textMuted }]}>
                                  {item.detail}
                                </Text>
                              </View>
                            </View>
                          ))}
                        </PremiumCard>
                      </>
                    ) : null}

                    {/* Plan de acción */}
                    {report.actions.length > 0 ? (
                      <>
                        <Text style={[styles.kicker, { color: theme.textMuted }]}>
                          ACCIONES RECOMENDADAS
                        </Text>
                        <PremiumCard style={styles.flushCard}>
                          {report.actions.map((act, idx) => (
                            <View
                              key={`${act.title}_${idx}`}
                              style={[
                                styles.insightRow,
                                idx > 0 && {
                                  borderTopWidth: StyleSheet.hairlineWidth,
                                  borderTopColor: theme.border,
                                },
                              ]}
                            >
                              <View
                                style={[
                                  styles.stepBadge,
                                  { backgroundColor: theme.background, borderColor: theme.border },
                                ]}
                              >
                                <Text style={[styles.stepBadgeText, tabularNums, { color: theme.text }]}>
                                  {idx + 1}
                                </Text>
                              </View>
                              <View style={styles.insightBody}>
                                <Text style={[styles.insightTitle, { color: theme.text }]}>
                                  {act.title}
                                </Text>
                                <Text style={[styles.insightDetail, { color: theme.textMuted }]}>
                                  {act.detail}
                                </Text>
                                {act.estimatedImpact ? (
                                  <Text
                                    style={[
                                      styles.impactText,
                                      tabularNums,
                                      { color: theme.success },
                                    ]}
                                  >
                                    Impacto estimado: {act.estimatedImpact}
                                  </Text>
                                ) : null}
                              </View>
                            </View>
                          ))}
                        </PremiumCard>
                      </>
                    ) : null}
                  </>
                ) : !loadingReport ? (
                  <View style={[styles.emptyBlock, { borderColor: theme.border }]}>
                    <Ionicons name="sparkles-outline" size={24} color={theme.textMuted} />
                    <Text style={[styles.emptyTitle, { color: theme.text }]}>
                      Listo para analizar {dossier.monthLabel}
                    </Text>
                    <Text style={[styles.emptyBody, { color: theme.textMuted }]}>
                      Detectaremos fugas hormiga, picos inusuales frente a meses anteriores,
                      concentración de fin de semana y acciones concretas con tus cifras reales.
                    </Text>
                  </View>
                ) : null}
              </>
            ) : (
              /* Modo Preguntar (Q&A libre sobre tus finanzas) */
              <>
                <Text style={[styles.kicker, { color: theme.textMuted }]}>PREGUNTAS RÁPIDAS</Text>
                <View style={styles.quickQList}>
                  {QUICK_QUESTIONS.map((prompt) => (
                    <Pressable
                      key={prompt}
                      disabled={asking}
                      onPress={() => void handleAsk(prompt)}
                      style={({ pressed }) => [
                        styles.quickQChip,
                        { backgroundColor: theme.card, borderColor: theme.border },
                        pressed && styles.pressedSoft,
                      ]}
                    >
                      <Text style={[styles.quickQText, { color: theme.text }]}>{prompt}</Text>
                      <Ionicons name="arrow-up-circle-outline" size={18} color={theme.textMuted} />
                    </Pressable>
                  ))}
                </View>

                <PremiumCard>
                  <Field
                    value={question}
                    onChangeText={setQuestion}
                    placeholder="Ej. ¿Puedo comprar algo de $800.000 este mes sin descuadrarme?"
                    multiline
                    style={[
                      styles.qaInput,
                      { color: theme.text, borderColor: theme.border, backgroundColor: theme.background },
                    ]}
                  />
                  <Pressable
                    disabled={asking || !question.trim()}
                    onPress={() => void handleAsk()}
                    style={({ pressed }) => [
                      styles.primaryBtn,
                      { backgroundColor: theme.text, marginTop: 10 },
                      (asking || !question.trim()) && styles.busy,
                      pressed && styles.pressed,
                    ]}
                  >
                    {asking ? (
                      <View style={styles.loadingRow}>
                        <ActivityIndicator size="small" color={theme.background} />
                        <Text style={[styles.primaryBtnText, { color: theme.background }]}>
                          Consultando a {providerMeta?.label ?? 'IA'}…
                        </Text>
                      </View>
                    ) : (
                      <Text style={[styles.primaryBtnText, { color: theme.background }]}>
                        Preguntar
                      </Text>
                    )}
                  </Pressable>
                </PremiumCard>

                {qaHistory.map((entry) => (
                  <PremiumCard key={entry.at}>
                    <Text style={[styles.qaQuestion, { color: theme.text }]}>{entry.q}</Text>
                    <View style={[styles.qaDivider, { backgroundColor: theme.border }]} />
                    <Text style={[styles.qaAnswer, { color: theme.text }]}>{entry.a}</Text>
                  </PremiumCard>
                ))}
              </>
            )}
          </>
        )}
      </KeyboardSafeScroll>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  headerBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  periodRow: {
    gap: 20,
    paddingBottom: 14,
  },
  periodItem: {
    alignItems: 'center',
    paddingBottom: 4,
  },
  periodLabel: {
    fontSize: 13.5,
    fontWeight: '500',
    textTransform: 'capitalize',
  },
  periodLabelActive: {
    fontWeight: '700',
  },
  periodUnderline: {
    marginTop: 5,
    height: 2,
    width: '100%',
    borderRadius: 2,
  },
  pulseRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pulseCol: {
    flex: 1,
    paddingRight: 6,
  },
  vDivider: {
    width: 1,
    height: 28,
    marginRight: 10,
  },
  pulseLabel: {
    fontSize: 11,
    fontWeight: '500',
  },
  pulseVal: {
    fontSize: 14,
    fontWeight: '700',
    marginTop: 3,
  },
  pulseHint: {
    fontSize: 11.5,
    marginTop: 10,
  },
  setupBlock: {
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 16,
    padding: 22,
    marginTop: 4,
  },
  sparkIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  setupTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 12,
  },
  setupBody: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 6,
  },
  modeRow: {
    gap: 8,
    paddingBottom: 14,
  },
  modePill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  modePillText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  errorText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 18,
  },
  primaryBtn: {
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    paddingHorizontal: 16,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  scoreHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  scoreLeft: {},
  scoreKicker: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  scoreValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    marginTop: 2,
  },
  scoreFigure: {
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -1,
  },
  scoreMax: {
    fontSize: 14,
    fontWeight: '600',
  },
  healthPill: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  healthPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  headline: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
    marginTop: 12,
  },
  summary: {
    fontSize: 13.5,
    lineHeight: 20,
    marginTop: 6,
  },
  metaStamp: {
    fontSize: 11,
    marginTop: 12,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginTop: 4,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  flushCard: {
    padding: 0,
    overflow: 'hidden',
  },
  insightRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  toneDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginTop: 6,
  },
  insightBody: {
    flex: 1,
  },
  insightTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  insightTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
  },
  metricTag: {
    fontSize: 12,
    fontWeight: '700',
  },
  insightDetail: {
    fontSize: 13,
    lineHeight: 19,
    marginTop: 4,
  },
  stepBadge: {
    width: 24,
    height: 24,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  stepBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  impactText: {
    fontSize: 12,
    fontWeight: '700',
    marginTop: 6,
  },
  emptyBlock: {
    alignItems: 'center',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 16,
    paddingVertical: 28,
    paddingHorizontal: 20,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    marginTop: 10,
  },
  emptyBody: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 6,
  },
  quickQList: {
    gap: 8,
    marginBottom: 12,
  },
  quickQChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  quickQText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 18,
  },
  qaInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 74,
    textAlignVertical: 'top',
    fontSize: 13.5,
  },
  qaQuestion: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 19,
  },
  qaDivider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 10,
  },
  qaAnswer: {
    fontSize: 13.5,
    lineHeight: 21,
  },
  busy: {
    opacity: 0.65,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.99 }],
  },
  pressedSoft: {
    opacity: 0.75,
  },
});
