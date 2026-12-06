---
name: ExpenseApp
description: Escritorio financiero sobrio de precisión Mercury / Copilot Money para finanzas personales.
colors:
  mercury-cobalt: "#2B5CE6"
  mercury-cobalt-wash: "#2B5CE618"
  mercury-paper: "#F6F6F4"
  mercury-surface: "#FFFFFF"
  mercury-ink: "#111114"
  mercury-muted: "#6B6B76"
  mercury-hairline: "rgba(17, 17, 20, 0.08)"
  confirmed-green: "#0E9F6E"
  pending-amber: "#C27803"
  rejected-red: "#DC4C4C"
  night-obsidian: "#09090B"
  night-surface: "#111114"
  night-card: "#16161A"
  night-text: "#F4F4F5"
  night-muted: "#8E8E98"
  night-hairline: "rgba(255, 255, 255, 0.08)"
  signal-cobalt-night: "#5E8BFF"
  confirmed-green-night: "#30C48D"
  pending-amber-night: "#E5A93B"
  rejected-red-night: "#F06A6A"
  scrim: "rgba(9, 9, 11, 0.72)"
typography:
  hero-balance:
    fontFamily: "Roboto, sans-serif"
    fontSize: "40px"
    fontWeight: 700
    letterSpacing: "-1.2px"
    fontVariant: "tabular-nums"
  page-title:
    fontFamily: "Roboto, sans-serif"
    fontSize: "26px"
    fontWeight: 700
    letterSpacing: "-0.6px"
  headline:
    fontFamily: "Roboto, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    letterSpacing: "-0.2px"
  title:
    fontFamily: "Roboto, sans-serif"
    fontSize: "15px"
    fontWeight: 600
  body:
    fontFamily: "Roboto, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "20px"
  label:
    fontFamily: "Roboto, sans-serif"
    fontSize: "12px"
    fontWeight: 600
  kicker:
    fontFamily: "Roboto, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    letterSpacing: "0.7px"
    textTransform: "uppercase"
rounded:
  control: "12px"
  card: "16px"
  dialog: "18px"
  pill: "999px"
spacing:
  tight: "8px"
  stack: "12px"
  page: "16px"
  section: "22px"
  dialog: "20px"
components:
  button-primary-mono:
    backgroundColor: "{colors.mercury-ink}"
    textColor: "{colors.mercury-paper}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  button-primary-mono-night:
    backgroundColor: "{colors.night-text}"
    textColor: "{colors.night-obsidian}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  button-outline:
    backgroundColor: "transparent"
    textColor: "{colors.mercury-ink}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  input:
    backgroundColor: "transparent"
    textColor: "{colors.mercury-ink}"
    rounded: "{rounded.control}"
    padding: "10px 12px"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.mercury-ink}"
    rounded: "{rounded.pill}"
    padding: "8px 12px"
  chip-selected:
    backgroundColor: "{colors.mercury-ink}"
    textColor: "{colors.mercury-paper}"
    rounded: "{rounded.pill}"
    padding: "8px 12px"
  card:
    backgroundColor: "{colors.mercury-surface}"
    textColor: "{colors.mercury-ink}"
    rounded: "{rounded.card}"
    padding: "16px"
  card-night:
    backgroundColor: "{colors.night-card}"
    textColor: "{colors.night-text}"
    rounded: "{rounded.card}"
    padding: "16px"
  nav:
    backgroundColor: "{colors.mercury-surface}"
    textColor: "{colors.mercury-muted}"
    activeTextColor: "{colors.mercury-ink}"
    height: "58px"
  nav-quick-add:
    backgroundColor: "{colors.mercury-ink}"
    textColor: "{colors.mercury-paper}"
    rounded: "{rounded.pill}"
    size: "42px"
---

# Design System: ExpenseApp (Mercury System)

## Overview

**Creative North Star: "Precisión financiera silenciosa"**

ExpenseApp adopta una estética editorial inspirada en **Mercury** y **Copilot Money**: superficies mates, bordes hairline translúcidos, tipografía tabular de alto contraste y jerarquía limpia sin ruido cromático. El dinero y su ritmo mensual son el protagonista; la interfaz se aparta para dejar leer el saldo sin esfuerzo.

De día usa papel arquitectónico cálido (`#F6F6F4`) y tinta casi negra (`#111114`). De noche usa grafito obsidiana puro (`#09090B`) sin tinte azulado ni neón. Las acciones primarias recurrentes (confirmar, guardar, registrar `+`) usan contraste monocromo (tinta sobre papel / papel sobre tinta), reservando el cobalto (`#2B5CE6` / `#5E8BFF`) para acentos de estado interactivo y foco, y verde/ámbar/rojo estrictamente para el estado del dinero.

**Key Characteristics:**

- Una sola columna de teléfono con padding de página `16px`.
- Patrimonio neto hero directamente sobre el lienzo (sin tarjeta contenedora) en Inicio y Cuentas.
- Tarjetas mates planas de radio `16px` con borde hairline translúcido (`rgba(..., 0.08)`), sin degradados ni sombras en reposo.
- Cifras financieras siempre en `tabular-nums` (`tabularNums` en `tokens.ts`).
- Barra inferior plana de ancho completo con botón central `+` monocromo integrado (sin FAB lateral flotante).
- Sin barras laterales de color (`borderLeftWidth > 1`), sin semáforos de múltiples colores por tarjeta y sin tarjetas anidadas.

## Colors

### Primary & Accent

- **Cobalto Mercury** (`mercury-cobalt` `#2B5CE6` de día, `signal-cobalt-night` `#5E8BFF` de noche): foco de campos, enlaces discretos, indicadores de foco y progreso principal.
- **Acción monocroma** (`mercury-ink` / `night-text` como fondo con texto invertido): botones principales de confirmación, filtro activo en listas y botón central `+` de la barra inferior.

### Neutral

- **Papel cálido** (`mercury-paper` `#F6F6F4`): lienzo de pantalla en claro.
- **Superficie blanca** (`mercury-surface` `#FFFFFF`): tarjetas, barra inferior y modales en claro.
- **Tinta** (`mercury-ink` `#111114`): cifras, títulos y acciones principales en claro.
- **Texto secundario** (`mercury-muted` `#6B6B76`): subtítulos, fechas, categorías y pestañas inactivas.
- **Filete claro** (`mercury-hairline` `rgba(17, 17, 20, 0.08)`): bordes de tarjeta, campos y divisores internos.
- **Grafito obsidiana** (`night-obsidian` `#09090B`): lienzo nocturno y fondo del splash nativo.
- **Superficie nocturna** (`night-surface` `#111114`): barra inferior y cabeceras en oscuro.
- **Tarjeta nocturna** (`night-card` `#16161A`): tarjetas mates en oscuro.
- **Texto nocturno** (`night-text` `#F4F4F5`) y **secundario nocturno** (`night-muted` `#8E8E98`).
- **Filete nocturno** (`night-hairline` `rgba(255, 255, 255, 0.08)`).

### Status

- **Verde confirmado** (`#0E9F6E` día / `#30C48D` noche): ingresos, ahorro y saldo positivo.
- **Ámbar pendiente** (`#C27803` día / `#E5A93B` noche): alertas de presupuesto y recordatorios próximos.
- **Rojo rechazado** (`#DC4C4C` día / `#F06A6A` noche): gastos excedidos, deudas vencidas y acciones destructivas.

## Typography

**Font Family:** Sans-serif del sistema (`Roboto` en Android) con `fontVariant: ['tabular-nums']` obligatorio en toda cifra monetaria o contador numérico.

### Hierarchy

- **Hero Balance** (`40px`, peso `700`, tracking `-1.2`, `tabular-nums`): patrimonio neto en Inicio y Cuentas, colocado directamente sobre el lienzo.
- **Page Title** (`26px`, peso `700`, tracking `-0.6`): encabezado editorial de pantalla (`SectionTitle`).
- **Headline** (`17px`, peso `700`, tracking `-0.2`): encabezados de tarjetas y modales.
- **Title** (`15px`, peso `600`): nombres de cuentas, comercios y filas de ajustes.
- **Body** (`14px`, peso `400`, line-height `20px`): descripciones y notas.
- **Label / Meta** (`12px`, peso `600` o `500`): subtítulos de movimiento, fecha y etiquetas de formulario.
- **Kicker** (`11px`, peso `700`, mayúsculas, tracking `0.7`): etiquetas de sección agrupada (`MÓDULOS`, `CUENTA Y NUBE`, `SEGURIDAD`, encabezados de día en Movimientos).

## Layout & Navigation

- Columna única con padding horizontal `16px`.
- Secciones agrupadas con kicker en mayúsculas fuera de la tarjeta y filas internas separadas por `StyleSheet.hairlineWidth`.
- Barra de navegación inferior plana a ras (`elevation: 0`), borde superior `hairlineWidth`, cinco posiciones equilibradas: **Inicio**, **Movs**, botón central **`+`** (abre el modal de registro rápido), **Inbox** (con punto discreto si hay detecciones pendientes) y **Más**.
- Colchón inferior moderado (`insets.bottom + 84`) ya que no existe FAB flotante que tape contenido.

## Elevation, Depth & Shapes

- En reposo no se usan sombras: la separación ocurre por contraste tonal (`#F6F6F4` → `#FFFFFF` en claro; `#09090B` → `#16161A` en oscuro) y bordes hairline translúcidos.
- Radios estrictos: `16px` para tarjetas (`PremiumCard`), `12px` para controles (botones, campos, íconos en pozo), `18px` para modales de confirmación, `999px` para píldoras, barras de progreso y botón `+`.
- Los modales se separan mediante velo (`scrim`) y borde hairline.

## Do's and Don'ts

### Do:
- **Do** aplicar `tabularNums` a cada monto, porcentaje o total.
- **Do** dejar los totales principales (Patrimonio) libres sobre el lienzo y agrupar listas secundarias en tarjetas mates con divisores hairline.
- **Do** usar contraste monocromo en los botones primarios y en el botón central `+`.
- **Do** mantener los colores de estado (verde/ámbar/rojo) solo donde comuniquen estado financiero real.

### Don't:
- **Don't** usar degradados en tarjetas o botones.
- **Don't** añadir bordes laterales gruesos de color (`borderLeftWidth > 1`).
- **Don't** teñir tarjetas completas con fondos de color por cuenta o categoría (usar únicamente un badge de ícono compacto).
- **Don't** anidar tarjetas dentro de tarjetas ni crear múltiples badges de colores competidores en una misma fila.
