import { describe, expect, it } from "vitest";
import {
  defaultModelForProvider,
  modelChoicesForProvider,
  orderedProviders,
  providerDisplayName,
  providerStatusLabel,
} from "../src/lib/ai-models";

describe("Extension AI model choices", () => {
  it("lists the selected provider models and keeps the current model", () => {
    const choices = modelChoicesForProvider({
      selected_provider: "openai",
      selected_model: "gpt-4o",
      available_providers: [
        { id: "openai", name: "OpenAI", models: ["gpt-4o", "gpt-4o-mini", "o3-mini"] },
        { id: "gemini", name: "Gemini", models: ["gemini-2.5-flash"] },
      ],
    });
    expect(choices.map((item) => item.slug)).toEqual(["gpt-4o", "gpt-4o-mini", "o3-mini"]);
    expect(providerDisplayName({ selected_provider: "openai", selected_model: "gpt-4o", available_providers: [{ id: "openai", name: "OpenAI" }] })).toBe(
      "OpenAI"
    );
  });

  it("uses ChatGPT plan model names when that provider is selected", () => {
    const choices = modelChoicesForProvider({
      selected_provider: "chatgpt",
      selected_model: "gpt-4o",
      chatgpt: {
        models: [
          { slug: "gpt-4o", display_name: "GPT-4o" },
          { slug: "gpt-5", display_name: "GPT-5" },
        ],
      },
      available_providers: [{ id: "chatgpt", name: "ChatGPT", models: ["gpt-4o"] }],
    });
    expect(choices).toEqual([
      { slug: "gpt-4o", label: "GPT-4o" },
      { slug: "gpt-5", label: "GPT-5" },
    ]);
  });

  it("orders providers and labels setup status for the side panel", () => {
    const settings = {
      selected_provider: "chatgpt",
      selected_model: "gpt-4o",
      available_providers: [
        { id: "grok", name: "Grok", models: ["grok-3"], configured: false },
        { id: "chatgpt", name: "ChatGPT", models: ["gpt-4o"], configured: true, auth: "chatgpt" },
        { id: "openai", name: "OpenAI", models: ["gpt-4o", "gpt-4o-mini"], configured: true, has_user_key: true, key_hint: "9xyz" },
        { id: "anthropic", name: "Claude", models: ["claude-3-7-sonnet-latest"], configured: false },
      ],
    };
    expect(orderedProviders(settings).map((item) => item.id)).toEqual(["chatgpt", "openai", "anthropic", "grok"]);
    expect(providerStatusLabel(settings.available_providers[1])).toBe("Connected");
    expect(providerStatusLabel(settings.available_providers[2])).toBe("Key ••••9xyz");
    expect(providerStatusLabel(settings.available_providers[0])).toBe("Add key");
    expect(defaultModelForProvider(settings, "openai")).toBe("gpt-4o");
    expect(defaultModelForProvider({ ...settings, selected_model: "gpt-5" }, "chatgpt")).toBe("gpt-5");
  });
});
