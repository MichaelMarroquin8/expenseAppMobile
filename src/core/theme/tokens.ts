export interface Theme {
  background: string;
  surface: string;
  card: string;
  text: string;
  textMuted: string;
  primary: string;
  success: string;
  warning: string;
  danger: string;
  border: string;
}

/**
 * Paleta Mercury: papel arquitectónico cálido de día, grafito obsidiana neutro de noche.
 * Bordes hairline translúcidos y un solo acento cobalto sobrio.
 */
export const lightTheme: Theme = {
  background: '#F6F6F4',
  surface: '#FFFFFF',
  card: '#FFFFFF',
  text: '#111114',
  textMuted: '#6B6B76',
  primary: '#2B5CE6',
  success: '#0E9F6E',
  warning: '#C27803',
  danger: '#DC4C4C',
  border: 'rgba(17, 17, 20, 0.08)',
};

export const darkTheme: Theme = {
  background: '#09090B',
  surface: '#111114',
  card: '#16161A',
  text: '#F4F4F5',
  textMuted: '#8E8E98',
  primary: '#5E8BFF',
  success: '#30C48D',
  warning: '#E5A93B',
  danger: '#F06A6A',
  border: 'rgba(255, 255, 255, 0.08)',
};

/** Estilo compartido para alinear cifras financieras verticalmente. */
export const tabularNums = {
  fontVariant: ['tabular-nums'] as ['tabular-nums'],
};

/**
 * Pasos de tinta y neutros para distinguir series, cuentas y tarjetas.
 * No incluye verde, ámbar ni rojo: esos colores nombran el estado del dinero.
 */
export const inkSeries = [
  '#2B5CE6',
  '#5E8BFF',
  '#4F46E5',
  '#0284C7',
  '#0D9488',
  '#7C3AED',
  '#64748B',
  '#3F3F46',
] as const;
