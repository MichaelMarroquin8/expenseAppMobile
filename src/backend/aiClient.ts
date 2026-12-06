import type { AiAnalysisMode, AiMonthlyDossier } from '../domain/aiFinancialContext';
import type { AiProviderId, ResolvedAiCredentials } from '../features/ai/aiConfigStore';

export type InsightTone = 'info' | 'success' | 'warning' | 'danger';

export interface AiInsightItem {
  title: string;
  detail: string;
  tone: InsightTone;
  metric?: string;
}

export interface AiActionItem {
  title: string;
  detail: string;
  estimatedImpact?: string;
}

export interface AiStructuredReport {
  healthScore: number;
  healthLabel: string;
  headline: string;
  summary: string;
  hiddenInsights: AiInsightItem[];
  leaks: AiInsightItem[];
  actions: AiActionItem[];
  generatedAt: string;
  provider: AiProviderId;
  model: string;
  mode: AiAnalysisMode;
  monthKey: string;
}

const REQUEST_TIMEOUT_MS = 35_000;

const SYSTEM_PROMPT_STRUCTURED = `Eres un asesor financiero personal de primer nivel (estilo CFO personal / Copilot Money) que analiza las finanzas de una persona en español latinoamericano claro, directo, empático y sin tecnicismos innecesarios.

REGLAS ESTRICTAS:
1. Usa ÚNICAMENTE las cifras del JSON proporcionado. No inventes montos, comercios ni porcentajes.
2. En lugar de repetir obviedades ("gastaste X en total"), revela PATRONES OCULTOS que no se ven a simple vista: gastos hormiga acumulados, concentración de fin de semana, categorías que crecieron frente a meses previos, presión sobre el disponible real tras fijos pendientes, utilización de tarjetas o ritmo proyectado de cierre.
3. Sé específico: cita comercios, categorías y cifras formateadas en la moneda del usuario.
4. Responde SIEMPRE con un único objeto JSON válido (sin texto adicional ni bloques markdown) con EXACTAMENTE esta estructura:
{
  "healthScore": 0-100,
  "healthLabel": "Sólido" | "Estable" | "Atención" | "En riesgo",
  "headline": "Frase corta de alto impacto (máx 110 caracteres)",
  "summary": "Resumen ejecutivo directo de 2 a 3 frases sobre el estado del mes",
  "hiddenInsights": [
    { "title": "Título corto", "detail": "Explicación concreta con datos", "tone": "info" | "success" | "warning" | "danger", "metric": "Dato clave corto opcional" }
  ],
  "leaks": [
    { "title": "Fuga o gasto hormiga", "detail": "Qué se repite y cuánto suma en el mes", "tone": "warning" | "danger" | "info", "metric": "Monto o % opcional" }
  ],
  "actions": [
    { "title": "Acción concreta", "detail": "Paso específico y realista para aplicar esta semana", "estimatedImpact": "Ahorro o impacto estimado opcional" }
  ]
}
Incluye 3 a 4 elementos en hiddenInsights, 2 a 3 en leaks (o 1 positivo si no hay fugas claras) y exactamente 3 en actions.`;

const SYSTEM_PROMPT_QA = `Eres un asesor financiero personal claro, directo y honesto que responde en español latinoamericano.
Usa ÚNICAMENTE los datos financieros entregados en el contexto JSON del usuario.
Responde en máximo 2 a 4 párrafos cortos o viñetas limpias, citando sus cifras reales (en su moneda) y dando una recomendación práctica y accionable. No inventes datos que no estén en el JSON.`;

const modeDirective = (mode: AiAnalysisMode): string => {
  if (mode === 'leaks') {
    return 'ENFOQUE PRIORITARIO: Detección profunda de gastos hormiga, compras repetitivas pequeñas, concentración en fines de semana, suscripciones activas y picos silenciosos por categoría.';
  }
  if (mode === 'plan') {
    return 'ENFOQUE PRIORITARIO: Plan práctico para cerrar bien el mes, cuánto gastar por día con el disponible real tras fijos pendientes, cómo priorizar deuda de tarjetas y cómo proteger las metas de ahorro.';
  }
  return 'ENFOQUE PRIORITARIO: Diagnóstico integral 360° del mes — salud financiera general, hallazgos ocultos frente a meses anteriores, fugas principales y las 3 palancas de mayor impacto inmediato.';
};

const fetchWithTimeout = async (
  url: string,
  init: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('La IA tardó demasiado en responder. Intenta de nuevo.');
    }
    throw new Error('Sin conexión o error de red al contactar el proveedor de IA.');
  } finally {
    clearTimeout(timer);
  }
};

const extractProviderErrorDetail = async (response: Response): Promise<string> => {
  try {
    const body = (await response.json()) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof body?.error === 'string') return body.error;
    if (typeof body?.error?.message === 'string') return body.error.message;
    if (typeof body?.message === 'string') return body.message;
  } catch {
    // ignorar
  }
  return '';
};

const mapHttpError = async (provider: AiProviderId, response: Response): Promise<Error> => {
  const detail = await extractProviderErrorDetail(response);
  const name = provider === 'gemini' ? 'Gemini' : provider === 'openai' ? 'OpenAI' : 'Claude';
  if (response.status === 401 || response.status === 403) {
    return new Error(`API key inválida o sin permisos en ${name}. Revísala en Configuración de IA.`);
  }
  if (response.status === 404) {
    return new Error(
      detail
        ? `Modelo no disponible en ${name}: ${detail.slice(0, 140)}`
        : `El modelo seleccionado no está disponible en ${name}. Toca "Ver modelos" para cargar los disponibles en tu clave.`,
    );
  }
  if (response.status === 429) {
    return new Error(`Límite de uso o cuota alcanzada en ${name}. Espera un momento o revisa tu plan.`);
  }
  if (response.status >= 500) {
    return new Error(`${name} está teniendo problemas temporales (${response.status}). Intenta en unos minutos.`);
  }
  return new Error(
    detail
      ? `${name} respondió (${response.status}): ${detail.slice(0, 160)}`
      : `Error ${response.status} al consultar ${name}.`,
  );
};

const GEMINI_REPORT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    healthScore: { type: 'INTEGER' },
    healthLabel: { type: 'STRING' },
    headline: { type: 'STRING' },
    summary: { type: 'STRING' },
    hiddenInsights: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          detail: { type: 'STRING' },
          tone: { type: 'STRING', enum: ['info', 'success', 'warning', 'danger'] },
          metric: { type: 'STRING' },
        },
        required: ['title', 'detail', 'tone'],
      },
    },
    leaks: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          detail: { type: 'STRING' },
          tone: { type: 'STRING', enum: ['info', 'success', 'warning', 'danger'] },
          metric: { type: 'STRING' },
        },
        required: ['title', 'detail', 'tone'],
      },
    },
    actions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          detail: { type: 'STRING' },
          estimatedImpact: { type: 'STRING' },
        },
        required: ['title', 'detail'],
      },
    },
  },
  required: ['healthScore', 'healthLabel', 'headline', 'summary', 'hiddenInsights', 'leaks', 'actions'],
};

const callProviderRaw = async (
  creds: ResolvedAiCredentials,
  systemPrompt: string,
  userPrompt: string,
  options: { expectJson: boolean; maxTokens: number },
): Promise<string> => {
  const { provider, apiKey, model } = creds;

  if (provider === 'gemini') {
    const cleanModel = model.replace(/^models\//i, '').trim();
    const safeModel = encodeURIComponent(cleanModel);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent`;
    const response = await fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.35,
          maxOutputTokens: options.maxTokens,
          ...(options.expectJson
            ? {
                responseMimeType: 'application/json',
                responseSchema: GEMINI_REPORT_SCHEMA,
              }
            : {}),
        },
      }),
    });
    if (!response.ok) throw await mapHttpError(provider, response);
    const data = (await response.json()) as {
      candidates?: Array<{
        finishReason?: string;
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
      }>;
    };
    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    // Excluir bloques internos de razonamiento (`thought: true`) en modelos Gemini 2.5/3.x
    const answerParts = parts.filter((part) => !part.thought && typeof part.text === 'string');
    const text = (answerParts.length > 0 ? answerParts : parts)
      .map((part) => part.text ?? '')
      .join('')
      .trim();
    if (!text) {
      if (candidate?.finishReason === 'MAX_TOKENS') {
        throw new Error('Gemini agotó el límite de salida pensando. Intenta de nuevo.');
      }
      throw new Error('Gemini devolvió una respuesta vacía.');
    }
    return text;
  }

  if (provider === 'openai') {
    const response = await fetchWithTimeout('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.35,
        max_tokens: options.maxTokens,
        ...(options.expectJson ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!response.ok) throw await mapHttpError(provider, response);
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('OpenAI devolvió una respuesta vacía.');
    return text;
  }

  // Claude (Anthropic Messages API)
  const response = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: options.maxTokens,
      temperature: 0.35,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    }),
  });
  if (!response.ok) throw await mapHttpError(provider, response);
  const data = (await response.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text = data.content
    ?.filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
  if (!text) throw new Error('Claude devolvió una respuesta vacía.');
  return text;
};

const VALID_TONES = new Set<InsightTone>(['info', 'success', 'warning', 'danger']);

const sanitizeTone = (value: unknown, fallback: InsightTone): InsightTone =>
  typeof value === 'string' && VALID_TONES.has(value as InsightTone)
    ? (value as InsightTone)
    : fallback;

const extractJsonObject = (raw: string): Record<string, unknown> => {
  let cleaned = raw.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  const parsed: unknown = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Formato de respuesta inesperado.');
  }
  return parsed as Record<string, unknown>;
};

export const parseStructuredReport = (
  rawText: string,
  meta: { provider: AiProviderId; model: string; mode: AiAnalysisMode; monthKey: string },
): AiStructuredReport => {
  let obj: Record<string, unknown>;
  try {
    obj = extractJsonObject(rawText);
  } catch {
    throw new Error('La IA no devolvió el reporte en el formato esperado. Intenta generar de nuevo.');
  }

  const rawScore = Number(obj.healthScore);
  const healthScore = Number.isFinite(rawScore)
    ? Math.max(0, Math.min(100, Math.round(rawScore)))
    : 50;

  const healthLabel =
    typeof obj.healthLabel === 'string' && obj.healthLabel.trim()
      ? obj.healthLabel.trim().slice(0, 28)
      : healthScore >= 75
        ? 'Sólido'
        : healthScore >= 55
          ? 'Estable'
          : healthScore >= 35
            ? 'Atención'
            : 'En riesgo';

  const headline =
    typeof obj.headline === 'string' && obj.headline.trim()
      ? obj.headline.trim()
      : 'Análisis financiero del mes';

  const summary =
    typeof obj.summary === 'string' && obj.summary.trim()
      ? obj.summary.trim()
      : 'Revisa los hallazgos y recomendaciones clave debajo.';

  const mapInsights = (input: unknown, defaultTone: InsightTone): AiInsightItem[] => {
    if (!Array.isArray(input)) return [];
    return input
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        title: typeof item.title === 'string' ? item.title.trim() : '',
        detail: typeof item.detail === 'string' ? item.detail.trim() : '',
        tone: sanitizeTone(item.tone, defaultTone),
        metric: typeof item.metric === 'string' && item.metric.trim() ? item.metric.trim() : undefined,
      }))
      .filter((item) => item.title.length > 0 && item.detail.length > 0)
      .slice(0, 6);
  };

  const mapActions = (input: unknown): AiActionItem[] => {
    if (!Array.isArray(input)) return [];
    return input
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        title: typeof item.title === 'string' ? item.title.trim() : '',
        detail: typeof item.detail === 'string' ? item.detail.trim() : '',
        estimatedImpact:
          typeof item.estimatedImpact === 'string' && item.estimatedImpact.trim()
            ? item.estimatedImpact.trim()
            : undefined,
      }))
      .filter((item) => item.title.length > 0 && item.detail.length > 0)
      .slice(0, 5);
  };

  return {
    healthScore,
    healthLabel,
    headline,
    summary,
    hiddenInsights: mapInsights(obj.hiddenInsights, 'info'),
    leaks: mapInsights(obj.leaks, 'warning'),
    actions: mapActions(obj.actions),
    generatedAt: new Date().toISOString(),
    provider: meta.provider,
    model: meta.model,
    mode: meta.mode,
    monthKey: meta.monthKey,
  };
};

export const generateMonthlyAiReport = async (
  creds: ResolvedAiCredentials,
  dossier: AiMonthlyDossier,
  mode: AiAnalysisMode,
): Promise<AiStructuredReport> => {
  const userPrompt = [
    modeDirective(mode),
    '',
    'DATOS FINANCIEROS DEL USUARIO (JSON):',
    JSON.stringify(dossier),
  ].join('\n');

  const raw = await callProviderRaw(creds, SYSTEM_PROMPT_STRUCTURED, userPrompt, {
    expectJson: true,
    maxTokens: 8192,
  });

  return parseStructuredReport(raw, {
    provider: creds.provider,
    model: creds.model,
    mode,
    monthKey: dossier.monthKey,
  });
};

export const askAiFinancialQuestion = async (
  creds: ResolvedAiCredentials,
  dossier: AiMonthlyDossier,
  question: string,
): Promise<string> => {
  const cleanQuestion = question.trim().slice(0, 500);
  if (!cleanQuestion) throw new Error('Escribe una pregunta primero.');

  const userPrompt = [
    'CONTEXTO FINANCIERO DEL MES (JSON):',
    JSON.stringify(dossier),
    '',
    `PREGUNTA DEL USUARIO: ${cleanQuestion}`,
  ].join('\n');

  return callProviderRaw(creds, SYSTEM_PROMPT_QA, userPrompt, {
    expectJson: false,
    maxTokens: 4096,
  });
};

export const fetchAvailableModels = async (
  provider: AiProviderId,
  apiKey: string,
): Promise<Array<{ id: string; label: string }>> => {
  const key = apiKey.trim();
  if (!key) throw new Error('Ingresa una API key primero.');

  if (provider === 'gemini') {
    const response = await fetchWithTimeout(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
      {
        method: 'GET',
        headers: { 'x-goog-api-key': key },
      },
    );
    if (!response.ok) throw await mapHttpError(provider, response);
    const data = (await response.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    const list = (data.models ?? [])
      .filter(
        (m) =>
          typeof m.name === 'string' &&
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          !/embedding|imagen|veo|tts|audio|robotics|computer-use|aqa/i.test(m.name),
      )
      .map((m) => {
        const id = (m.name ?? '').replace(/^models\//i, '');
        return { id, label: m.displayName?.trim() || id };
      });
    // Priorizar modelos flash/pro más recientes
    const rank = (id: string) => {
      let score = 0;
      if (/flash/i.test(id) && !/lite/i.test(id)) score += 30;
      if (/pro/i.test(id)) score += 20;
      if (/lite/i.test(id)) score += 15;
      if (/gemini-3/i.test(id)) score += 40;
      else if (/gemini-2\.5/i.test(id)) score += 30;
      else if (/gemini-2\.0/i.test(id)) score += 20;
      if (/exp|preview|001|002|latest/i.test(id)) score -= 5;
      return score;
    };
    return list.sort((a, b) => rank(b.id) - rank(a.id)).slice(0, 12);
  }

  if (provider === 'openai') {
    const response = await fetchWithTimeout('https://api.openai.com/v1/models', {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!response.ok) throw await mapHttpError(provider, response);
    const data = (await response.json()) as { data?: Array<{ id?: string }> };
    return (data.data ?? [])
      .map((m) => m.id ?? '')
      .filter(
        (id) =>
          /^(gpt-4|gpt-5|o3|o4)/i.test(id) &&
          !/audio|realtime|transcribe|tts|search|image/i.test(id),
      )
      .sort((a, b) => b.localeCompare(a))
      .slice(0, 12)
      .map((id) => ({ id, label: id }));
  }

  const response = await fetchWithTimeout('https://api.anthropic.com/v1/models', {
    method: 'GET',
    headers: {
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
  });
  if (!response.ok) throw await mapHttpError(provider, response);
  const data = (await response.json()) as {
    data?: Array<{ id?: string; display_name?: string }>;
  };
  return (data.data ?? [])
    .filter((m) => typeof m.id === 'string' && m.id.length > 0)
    .slice(0, 12)
    .map((m) => ({ id: m.id!, label: m.display_name?.trim() || m.id! }));
};

export const testAiConnection = async (creds: ResolvedAiCredentials): Promise<string> => {
  const reply = await callProviderRaw(
    creds,
    'Responde únicamente con "OK".',
    'Ping de conexión.',
    { expectJson: false, maxTokens: 512 },
  );
  return reply.slice(0, 40) || 'OK';
};
