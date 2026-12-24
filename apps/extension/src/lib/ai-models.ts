export interface AiProviderOption {
  id: string;
  name?: string;
  models?: string[];
  configured?: boolean;
  auth?: "chatgpt" | "api_key" | string;
  has_user_key?: boolean;
  key_hint?: string | null;
}

export interface ChatGptModelOption {
  slug?: string;
  display_name?: string;
}

export interface AiSettingsPayload {
  selected_provider: string;
  selected_model: string;
  chatgpt?: {
    connected?: boolean;
    plan_usage_enabled?: boolean;
    email?: string | null;
    models?: ChatGptModelOption[];
  };
  available_providers?: AiProviderOption[];
}

export interface ModelChoice {
  slug: string;
  label: string;
}

const PROVIDER_ORDER = ["chatgpt", "openai", "anthropic", "gemini", "grok"];

const PROVIDER_LABELS: Record<string, string> = {
  chatgpt: "ChatGPT",
  openai: "OpenAI",
  anthropic: "Claude",
  gemini: "Gemini",
  grok: "Grok",
};

export function modelChoicesForProvider(settings: AiSettingsPayload): ModelChoice[] {
  const provider = settings.available_providers?.find((item) => item.id === settings.selected_provider);
  const chatgptModels = settings.selected_provider === "chatgpt" ? settings.chatgpt?.models || [] : [];
  const slugs =
    settings.selected_provider === "chatgpt" && chatgptModels.length
      ? chatgptModels.map((item) => item.slug).filter((slug): slug is string => Boolean(slug))
      : provider?.models || [];
  const unique = [...new Set([settings.selected_model, ...slugs].filter(Boolean))];
  return unique.map((slug) => ({
    slug,
    label: chatgptModels.find((item) => item.slug === slug)?.display_name || slug,
  }));
}

export function providerDisplayName(settings: AiSettingsPayload): string {
  return (
    PROVIDER_LABELS[settings.selected_provider] ||
    settings.available_providers?.find((item) => item.id === settings.selected_provider)?.name ||
    settings.selected_provider
  );
}

export function orderedProviders(settings: AiSettingsPayload | null): AiProviderOption[] {
  const providers = settings?.available_providers || [];
  return [...providers].sort((a, b) => {
    const aIndex = PROVIDER_ORDER.indexOf(a.id);
    const bIndex = PROVIDER_ORDER.indexOf(b.id);
    return (aIndex === -1 ? 99 : aIndex) - (bIndex === -1 ? 99 : bIndex);
  });
}

export function providerShortName(provider: AiProviderOption): string {
  return PROVIDER_LABELS[provider.id] || provider.name || provider.id;
}

export function providerStatusLabel(provider: AiProviderOption): string {
  if (provider.id === "chatgpt") {
    return provider.configured ? "Connected" : "Sign in";
  }
  if (provider.has_user_key || provider.configured) {
    return provider.key_hint ? `Key ••••${provider.key_hint}` : "Key saved";
  }
  return "Add key";
}

export function defaultModelForProvider(settings: AiSettingsPayload, providerId: string): string {
  if (settings.selected_provider === providerId && settings.selected_model) {
    return settings.selected_model;
  }
  const choices = modelChoicesForProvider({
    ...settings,
    selected_provider: providerId,
    selected_model: "",
  });
  return choices[0]?.slug || settings.selected_model;
}

export function providerIsReady(provider: AiProviderOption | undefined): boolean {
  return Boolean(provider?.configured);
}
