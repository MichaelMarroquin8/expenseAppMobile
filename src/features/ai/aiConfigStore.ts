import * as SecureStore from 'expo-secure-store';

export type AiProviderId = 'gemini' | 'openai' | 'claude';

export interface AiProviderCatalogItem {
  id: AiProviderId;
  label: string;
  tagline: string;
  keyPlaceholder: string;
  defaultModel: string;
  suggestedModels: ReadonlyArray<{ id: string; label: string }>;
}

export const AI_PROVIDERS: ReadonlyArray<AiProviderCatalogItem> = [
  {
    id: 'gemini',
    label: 'Gemini',
    tagline: 'Google AI Studio · rápido y con capa gratuita generosa',
    keyPlaceholder: 'AIza...',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: [
      { id: 'gemini-2.5-flash', label: '2.5 Flash' },
      { id: 'gemini-2.5-flash-lite', label: '2.5 Flash-Lite' },
      { id: 'gemini-2.0-flash', label: '2.0 Flash' },
      { id: 'gemini-2.5-pro', label: '2.5 Pro' },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    tagline: 'ChatGPT API · modelos GPT-4o / 4.1',
    keyPlaceholder: 'sk-...',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: [
      { id: 'gpt-4o-mini', label: 'GPT-4o mini (rápido)' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini' },
      { id: 'gpt-4o', label: 'GPT-4o' },
    ],
  },
  {
    id: 'claude',
    label: 'Claude',
    tagline: 'Anthropic API · análisis financiero muy claro',
    keyPlaceholder: 'sk-ant-...',
    defaultModel: 'claude-haiku-4-5',
    suggestedModels: [
      { id: 'claude-haiku-4-5', label: 'Haiku 4.5 (rápido)' },
      { id: 'claude-sonnet-4-5', label: 'Sonnet 4.5 (profundo)' },
    ],
  },
];

export const getAiProviderMeta = (id: AiProviderId): AiProviderCatalogItem =>
  AI_PROVIDERS.find((item) => item.id === id) ?? AI_PROVIDERS[0];

export interface AiConfigState {
  provider: AiProviderId;
  /** Modelo elegido por proveedor (si está vacío usa `defaultModel`). */
  models: Partial<Record<AiProviderId, string>>;
  /** Estado de qué proveedores tienen API key guardada en SecureStore (sin exponerla si no se pide). */
  hasKey: Record<AiProviderId, boolean>;
}

export interface ResolvedAiCredentials {
  provider: AiProviderId;
  apiKey: string;
  model: string;
}

const META_KEY = 'expenseapp.ai.meta.v1';
const apiKeyStorageKey = (provider: AiProviderId) => `expenseapp.ai.key.${provider}.v1`;

const isValidProvider = (value: unknown): value is AiProviderId =>
  value === 'gemini' || value === 'openai' || value === 'claude';

const secureOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

const readMeta = async (): Promise<{
  provider: AiProviderId;
  models: Partial<Record<AiProviderId, string>>;
}> => {
  try {
    const raw = await SecureStore.getItemAsync(META_KEY);
    if (!raw) return { provider: 'gemini', models: {} };
    const parsed = JSON.parse(raw) as {
      provider?: unknown;
      models?: Record<string, unknown>;
    };
    const provider: AiProviderId = isValidProvider(parsed.provider) ? parsed.provider : 'gemini';
    const models: Partial<Record<AiProviderId, string>> = {};
    if (parsed.models && typeof parsed.models === 'object') {
      for (const id of ['gemini', 'openai', 'claude'] as const) {
        const value = parsed.models[id];
        if (typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 80) {
          models[id] = value.trim();
        }
      }
    }
    return { provider, models };
  } catch {
    return { provider: 'gemini', models: {} };
  }
};

const writeMeta = async (meta: {
  provider: AiProviderId;
  models: Partial<Record<AiProviderId, string>>;
}): Promise<void> => {
  await SecureStore.setItemAsync(META_KEY, JSON.stringify(meta), secureOptions);
};

export const maskApiKey = (key: string): string => {
  const clean = key.trim();
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••••${clean.slice(-4)}`;
};

export const loadAiConfig = async (): Promise<AiConfigState> => {
  const meta = await readMeta();
  const [geminiKey, openaiKey, claudeKey] = await Promise.all([
    SecureStore.getItemAsync(apiKeyStorageKey('gemini')).catch(() => null),
    SecureStore.getItemAsync(apiKeyStorageKey('openai')).catch(() => null),
    SecureStore.getItemAsync(apiKeyStorageKey('claude')).catch(() => null),
  ]);
  return {
    provider: meta.provider,
    models: meta.models,
    hasKey: {
      gemini: Boolean(geminiKey && geminiKey.trim()),
      openai: Boolean(openaiKey && openaiKey.trim()),
      claude: Boolean(claudeKey && claudeKey.trim()),
    },
  };
};

export const getProviderApiKey = async (provider: AiProviderId): Promise<string | null> => {
  try {
    const value = await SecureStore.getItemAsync(apiKeyStorageKey(provider));
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
};

export const saveAiProviderConfig = async (input: {
  provider: AiProviderId;
  apiKey?: string;
  model?: string;
}): Promise<AiConfigState> => {
  const meta = await readMeta();
  const nextModels: Partial<Record<AiProviderId, string>> = { ...meta.models };
  const trimmedModel = input.model?.trim();
  if (trimmedModel) {
    nextModels[input.provider] = trimmedModel;
  } else if (input.model !== undefined) {
    delete nextModels[input.provider];
  }
  await writeMeta({ provider: input.provider, models: nextModels });

  if (input.apiKey !== undefined) {
    const trimmedKey = input.apiKey.trim();
    if (trimmedKey) {
      await SecureStore.setItemAsync(apiKeyStorageKey(input.provider), trimmedKey, secureOptions);
    } else {
      await SecureStore.deleteItemAsync(apiKeyStorageKey(input.provider));
    }
  }
  return loadAiConfig();
};

export const deleteAiProviderKey = async (provider: AiProviderId): Promise<AiConfigState> => {
  await SecureStore.deleteItemAsync(apiKeyStorageKey(provider));
  return loadAiConfig();
};

export const resolveActiveAiCredentials = async (): Promise<ResolvedAiCredentials | null> => {
  const meta = await readMeta();
  const apiKey = await getProviderApiKey(meta.provider);
  if (!apiKey) return null;
  const fallback = getAiProviderMeta(meta.provider).defaultModel;
  const model = meta.models[meta.provider]?.trim() || fallback;
  return {
    provider: meta.provider,
    apiKey,
    model,
  };
};
