import React, { useEffect, useMemo, useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import { useAppTheme } from '../core/theme/ThemeProvider';
import { tabularNums } from '../core/theme/tokens';
import { formatMoney } from '../core/utils/format';
import {
  buildNetWorthSeries,
  type NetWorthHistoryPoint,
} from '../domain/netWorthHistory';
import type { FinanceAccount, NetWorthSnapshot, Transaction } from '../domain/models';
import type { NetWorthSummary } from '../domain/netWorth';
import { PremiumCard } from './ui';

interface NetWorthChartCardProps {
  current: NetWorthSummary;
  currency: string;
  accounts: FinanceAccount[];
  transactions: Transaction[];
  snapshots: NetWorthSnapshot[];
  balancesHidden?: boolean;
}

const CHART_HEIGHT = 148;
const PAD_TOP = 18;
const PAD_BOTTOM = 16;
const PAD_X = 10;
const HIDDEN_AMOUNT = '••••••';

const formatCompactAxis = (value: number, currency: string): string => {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (currency === 'COP' || currency === 'CLP') {
    if (abs >= 1_000_000_000) {
      return `${sign}$${(abs / 1_000_000_000).toFixed(1).replace('.', ',')} B`;
    }
    if (abs >= 1_000_000) {
      const m = abs / 1_000_000;
      return `${sign}$${m >= 100 ? m.toFixed(0) : m.toFixed(1).replace('.', ',')} M`;
    }
    if (abs >= 1_000) {
      return `${sign}$${Math.round(abs / 1_000)} mil`;
    }
  } else if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  } else if (abs >= 1_000) {
    return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  }
  return formatMoney(value, currency);
};

interface Coord {
  x: number;
  y: number;
}

/** Construye una curva suave sin sobrepasos abruptos (Catmull-Rom amortiguado). */
const buildSmoothLinePath = (coords: Coord[]): string => {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`;
  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    const midX = (p0.x + p1.x) / 2;
    d += ` C ${midX.toFixed(1)} ${p0.y.toFixed(1)}, ${midX.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
};

export function NetWorthChartCard({
  current,
  currency,
  accounts,
  transactions,
  snapshots,
  balancesHidden = false,
}: NetWorthChartCardProps) {
  const { theme } = useAppTheme();
  const [rangeMonths, setRangeMonths] = useState<6 | 12>(6);
  const [chartWidth, setChartWidth] = useState(300);

  const series = useMemo(
    () =>
      buildNetWorthSeries({
        current,
        currency,
        accounts,
        transactions,
        snapshots,
        months: rangeMonths,
      }),
    [accounts, currency, current, rangeMonths, snapshots, transactions],
  );

  const [selectedIndex, setSelectedIndex] = useState<number>(() => series.points.length - 1);

  useEffect(() => {
    setSelectedIndex(series.points.length - 1);
  }, [rangeMonths, series.points.length]);

  const safeIndex = Math.min(Math.max(0, selectedIndex), series.points.length - 1);
  const activePoint: NetWorthHistoryPoint = series.points[safeIndex] ?? series.points[series.points.length - 1];
  const isLatest = safeIndex === series.points.length - 1;

  const lineColor = series.periodChange >= 0 ? theme.success : theme.danger;

  const handleLayout = (event: LayoutChangeEvent) => {
    const w = Math.floor(event.nativeEvent.layout.width);
    if (w > 40 && Math.abs(w - chartWidth) > 1) {
      setChartWidth(w);
    }
  };

  const { coords, linePath, areaPath, plotBottom } = useMemo(() => {
    const pts = series.points;
    const usableW = Math.max(40, chartWidth - PAD_X * 2);
    const usableH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
    const bottomY = CHART_HEIGHT - PAD_BOTTOM;

    const span = series.maxNet - series.minNet;
    const padSpan = span < 1 ? Math.max(Math.abs(series.maxNet) * 0.1, 1) : span * 0.12;
    const domainMin = series.minNet - padSpan;
    const domainMax = series.maxNet + padSpan;
    const domainSpan = Math.max(1, domainMax - domainMin);

    const mapped: Coord[] = pts.map((point, index) => {
      const x =
        pts.length === 1
          ? PAD_X + usableW / 2
          : PAD_X + (index / (pts.length - 1)) * usableW;
      const ratio = (point.net - domainMin) / domainSpan;
      const y = PAD_TOP + (1 - ratio) * usableH;
      return { x, y };
    });

    const line = buildSmoothLinePath(mapped);
    const area =
      mapped.length >= 2
        ? `${line} L ${mapped[mapped.length - 1].x.toFixed(1)} ${bottomY} L ${mapped[0].x.toFixed(1)} ${bottomY} Z`
        : '';

    return {
      coords: mapped,
      linePath: line,
      areaPath: area,
      plotBottom: bottomY,
    };
  }, [chartWidth, series.maxNet, series.minNet, series.points]);

  const money = (amount: number) => (balancesHidden ? HIDDEN_AMOUNT : formatMoney(amount, currency));

  const statusBadge = isLatest
    ? { label: 'Actual', bg: `${theme.success}18`, color: theme.success }
    : activePoint.estimated
      ? { label: 'Estimado', bg: theme.surface, color: theme.textMuted }
      : { label: 'Cierre real', bg: theme.surface, color: theme.text };

  const activeCoord = coords[safeIndex];

  return (
    <View style={styles.wrap}>
      <View style={styles.eyebrowRow}>
        <Text style={[styles.kicker, { color: theme.textMuted }]}>PATRIMONIO NETO</Text>
        <View style={[styles.rangeSwitch, { borderColor: theme.border, backgroundColor: theme.card }]}>
          {([6, 12] as const).map((option) => {
            const active = rangeMonths === option;
            return (
              <Pressable
                key={option}
                onPress={() => setRangeMonths(option)}
                accessibilityRole="button"
                accessibilityLabel={`Ver últimos ${option} meses`}
                style={[
                  styles.rangePill,
                  active && { backgroundColor: theme.text },
                ]}
              >
                <Text
                  style={[
                    styles.rangePillText,
                    tabularNums,
                    { color: active ? theme.background : theme.textMuted },
                  ]}
                >
                  {option}M
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <PremiumCard>
        <View style={styles.headerRow}>
          <View style={styles.monthRow}>
            <Text style={[styles.monthTitle, { color: theme.text }]}>{activePoint.fullLabel}</Text>
            <View style={[styles.statusBadge, { backgroundColor: statusBadge.bg }]}>
              <Text style={[styles.statusBadgeText, { color: statusBadge.color }]}>
                {statusBadge.label}
              </Text>
            </View>
          </View>
          {series.periodChangePct !== null && !balancesHidden ? (
            <View
              style={[
                styles.deltaPill,
                { backgroundColor: series.periodChange >= 0 ? `${theme.success}1A` : `${theme.danger}1A` },
              ]}
            >
              <Text
                style={[
                  styles.deltaPillText,
                  tabularNums,
                  { color: series.periodChange >= 0 ? theme.success : theme.danger },
                ]}
              >
                {series.periodChange >= 0 ? '+' : ''}
                {series.periodChangePct.toFixed(1)}% ({rangeMonths}M)
              </Text>
            </View>
          ) : null}
        </View>

        <Text
          style={[styles.heroValue, tabularNums, { color: theme.text }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
        >
          {money(activePoint.net)}
        </Text>

        <View style={[styles.metricsRow, { borderColor: theme.border }]}>
          <View style={styles.metricCol}>
            <Text style={[styles.metricLabel, { color: theme.textMuted }]}>Activos</Text>
            <Text style={[styles.metricVal, tabularNums, { color: theme.text }]} numberOfLines={1}>
              {money(activePoint.assets)}
            </Text>
          </View>
          <View style={styles.metricCol}>
            <Text style={[styles.metricLabel, { color: theme.textMuted }]}>Pasivos</Text>
            <Text
              style={[
                styles.metricVal,
                tabularNums,
                { color: activePoint.liabilities > 0 ? theme.warning : theme.text },
              ]}
              numberOfLines={1}
            >
              {money(activePoint.liabilities)}
            </Text>
          </View>
          <View style={styles.metricCol}>
            <Text style={[styles.metricLabel, { color: theme.textMuted }]}>Vs. mes ant.</Text>
            <Text
              style={[
                styles.metricVal,
                tabularNums,
                {
                  color:
                    activePoint.deltaFromPrev === null || activePoint.deltaFromPrev === 0
                      ? theme.textMuted
                      : activePoint.deltaFromPrev > 0
                        ? theme.success
                        : theme.danger,
                },
              ]}
              numberOfLines={1}
            >
              {activePoint.deltaFromPrev === null
                ? '—'
                : balancesHidden
                  ? HIDDEN_AMOUNT
                  : `${activePoint.deltaFromPrev > 0 ? '+' : ''}${formatCompactAxis(activePoint.deltaFromPrev, currency)}`}
            </Text>
          </View>
        </View>

        {/* Área interactiva de la curva */}
        <View style={styles.chartOuter} onLayout={handleLayout}>
          {!balancesHidden ? (
            <View pointerEvents="none" style={styles.axisLabels}>
              <Text style={[styles.axisText, tabularNums, { color: theme.textMuted }]}>
                {formatCompactAxis(series.maxNet, currency)}
              </Text>
              <Text style={[styles.axisText, tabularNums, { color: theme.textMuted }]}>
                {formatCompactAxis(series.minNet, currency)}
              </Text>
            </View>
          ) : null}

          <Svg width={chartWidth} height={CHART_HEIGHT}>
            <Defs>
              <LinearGradient id="nwGrad" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor={lineColor} stopOpacity={0.22} />
                <Stop offset="100%" stopColor={lineColor} stopOpacity={0.0} />
              </LinearGradient>
            </Defs>

            {/* Guías horizontales sutiles */}
            <Line
              x1={PAD_X}
              y1={PAD_TOP}
              x2={chartWidth - PAD_X}
              y2={PAD_TOP}
              stroke={theme.border}
              strokeWidth={1}
              strokeDasharray="3 4"
            />
            <Line
              x1={PAD_X}
              y1={plotBottom}
              x2={chartWidth - PAD_X}
              y2={plotBottom}
              stroke={theme.border}
              strokeWidth={1}
            />

            {areaPath ? <Path d={areaPath} fill="url(#nwGrad)" /> : null}
            {linePath ? (
              <Path
                d={linePath}
                fill="none"
                stroke={lineColor}
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}

            {/* Línea vertical de selección */}
            {activeCoord ? (
              <Line
                x1={activeCoord.x}
                y1={PAD_TOP}
                x2={activeCoord.x}
                y2={plotBottom}
                stroke={theme.textMuted}
                strokeWidth={1}
                strokeDasharray="2 3"
                opacity={0.6}
              />
            ) : null}

            {/* Puntos discretos en meses reales y punto destacado en seleccionado */}
            {coords.map((coord, idx) => {
              const selected = idx === safeIndex;
              const isReal = !series.points[idx].estimated;
              if (!selected && !isReal) return null;
              return (
                <Circle
                  key={series.points[idx].monthKey}
                  cx={coord.x}
                  cy={coord.y}
                  r={selected ? 5.2 : 2.6}
                  fill={selected ? theme.card : lineColor}
                  stroke={lineColor}
                  strokeWidth={selected ? 2.4 : 0}
                />
              );
            })}
          </Svg>

          {/* Columnas táctiles invisibles sobre el gráfico para seleccionar cualquier mes con facilidad */}
          <View style={styles.touchOverlay}>
            {series.points.map((point, index) => (
              <Pressable
                key={point.monthKey}
                accessibilityRole="button"
                accessibilityLabel={`Patrimonio en ${point.fullLabel}`}
                onPress={() => setSelectedIndex(index)}
                style={styles.touchSlice}
              />
            ))}
          </View>
        </View>

        {/* Etiquetas de meses */}
        <View style={styles.labelsRow}>
          {series.points.map((point, index) => {
            const selected = index === safeIndex;
            const showLabel =
              rangeMonths === 6 ||
              selected ||
              index === 0 ||
              index === series.points.length - 1 ||
              index % 2 === 1;
            return (
              <Pressable
                key={point.monthKey}
                onPress={() => setSelectedIndex(index)}
                style={styles.labelCell}
              >
                <Text
                  style={[
                    styles.labelText,
                    { color: selected ? theme.text : theme.textMuted },
                    selected && styles.labelTextSelected,
                  ]}
                  numberOfLines={1}
                >
                  {showLabel ? point.shortLabel : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.footer, { borderTopColor: theme.border }]}>
          <View style={styles.footerTopRow}>
            <Text style={[styles.footerLabel, { color: theme.textMuted }]}>
              Cambio en {rangeMonths} meses
            </Text>
            <Text
              style={[
                styles.footerVal,
                tabularNums,
                { color: series.periodChange >= 0 ? theme.success : theme.danger },
              ]}
            >
              {balancesHidden
                ? HIDDEN_AMOUNT
                : `${series.periodChange > 0 ? '+' : ''}${formatMoney(series.periodChange, currency)}`}
            </Text>
          </View>
          {series.hasEstimatedPoints ? (
            <Text style={[styles.footerNote, { color: theme.textMuted }]}>
              Meses anteriores reconstruidos con tus movimientos; cada mes nuevo guarda tu cierre real.
            </Text>
          ) : null}
        </View>
      </PremiumCard>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 4 },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    marginLeft: 2,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  rangeSwitch: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 999,
    padding: 2,
    gap: 2,
  },
  rangePill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  rangePillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
  },
  monthTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  statusBadge: {
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  deltaPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  deltaPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  heroValue: {
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.6,
    marginTop: 4,
    marginBottom: 12,
  },
  metricsRow: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
    marginBottom: 10,
    gap: 8,
  },
  metricCol: {
    flex: 1,
    minWidth: 0,
  },
  metricLabel: {
    fontSize: 11,
    fontWeight: '500',
    marginBottom: 2,
  },
  metricVal: {
    fontSize: 13,
    fontWeight: '700',
  },
  chartOuter: {
    position: 'relative',
    height: CHART_HEIGHT,
  },
  axisLabels: {
    position: 'absolute',
    right: 6,
    top: 2,
    bottom: 18,
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    zIndex: 1,
  },
  axisText: {
    fontSize: 10,
    fontWeight: '600',
    opacity: 0.72,
  },
  touchOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
  },
  touchSlice: {
    flex: 1,
    height: '100%',
  },
  labelsRow: {
    flexDirection: 'row',
    marginTop: 4,
  },
  labelCell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 3,
  },
  labelText: {
    fontSize: 10.5,
    fontWeight: '500',
  },
  labelTextSelected: {
    fontWeight: '700',
  },
  footer: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  footerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  footerLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  footerVal: {
    fontSize: 13,
    fontWeight: '700',
  },
  footerNote: {
    fontSize: 11,
    lineHeight: 15,
    opacity: 0.8,
  },
});
