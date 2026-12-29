"use client";

/**
 * ModelContext — global client-side state for the active LLM model.
 *
 * Fetches available models from GET /api/ollama/models on mount, and the
 * server-configured default model from GET /api/system.
 * Persists the selected model in a browser cookie (SELECTED_MODEL).
 * Exposes { models, modelDetails, selectedModel, setSelectedModel, loading, refresh }
 * to all components via useModelSelector().
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { getSelectedModel, setSelectedModel as persistModel } from "@/lib/model-store";
import type { ModelInfo } from "@/lib/llm/types";

// ─── Types ────────────────────────────────────────────────────────────────────

interface ModelContextValue {
  /** Non-embedding model names available on the server. */
  models: string[];
  /** Full model details including loaded status, VRAM, expiry. */
  modelDetails: ModelInfo[];
  /** Currently selected model name (from cookie or first available). */
  selectedModel: string | null;
  /** Update the selection — writes to cookie and updates state. */
  setSelectedModel: (model: string) => void;
  /** True while the initial model list is being fetched. */
  loading: boolean;
  /** Re-fetch the model list from the server (e.g. after models are added/removed). */
  refresh: () => Promise<void>;
}

// ─── Context ──────────────────────────────────────────────────────────────────

const ModelContext = createContext<ModelContextValue>({
  models: [],
  modelDetails: [],
  selectedModel: null,
  setSelectedModel: () => {},
  loading: true,
  refresh: async () => {},
});

// ─── Provider ─────────────────────────────────────────────────────────────────

export function ModelProvider({ children }: { children: React.ReactNode }) {
  const [models, setModels] = useState<string[]>([]);
  const [modelDetails, setModelDetails] = useState<ModelInfo[]>([]);
  const [selectedModel, setSelectedModelState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Provider name is fetched from /api/system and used to namespace the cookie.
  const [provider, setProvider] = useState<string>("");

  const fetchModels = useCallback(async () => {
    try {
      // Fetch model list and server default in parallel
      const [modelsRes, systemRes] = await Promise.all([
        fetch("/api/ollama/models"),
        fetch("/api/system"),
      ]);

      const modelsData = await modelsRes.json();
      const details: ModelInfo[] = modelsData.models ?? [];
      const names = details.map((m) => m.name);

      setModelDetails(details);
      setModels(names);

      // Server-configured default model and provider name
      let serverDefault: string | null = null;
      let providerName = "";
      if (systemRes.ok) {
        const systemData = await systemRes.json();
        serverDefault = systemData?.llm?.defaultModel ?? null;
        providerName = systemData?.llm?.provider ?? "";
        setProvider(providerName);
      }

      // Resolve the active model (cookie is namespaced by provider):
      //   1. Cookie value for this provider (if still in the list)
      //   2. Server-configured default (if in the list)
      //   3. First available model
      //   4. null
      const stored = providerName ? getSelectedModel(providerName) : null;
      const active =
        (stored && names.includes(stored))
          ? stored
          : (serverDefault && names.includes(serverDefault))
          ? serverDefault
          : names.length > 0
          ? names[0]
          : null;

      setSelectedModelState(active);
      if (active && providerName) persistModel(providerName, active);
    } catch {
      // Provider unreachable — keep whatever was already set
    }
  }, []);

  // Initial fetch
  useEffect(() => {
    (async () => {
      setLoading(true);
      await fetchModels();
      setLoading(false);
    })();
  }, [fetchModels]);

  const setSelectedModel = useCallback((model: string) => {
    if (provider) persistModel(provider, model);
    setSelectedModelState(model);
  }, [provider]);

  const refresh = useCallback(async () => {
    setLoading(true);
    await fetchModels();
    setLoading(false);
  }, [fetchModels]);

  return (
    <ModelContext.Provider
      value={{ models, modelDetails, selectedModel, setSelectedModel, loading, refresh }}
    >
      {children}
    </ModelContext.Provider>
  );
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useModelSelector(): ModelContextValue {
  return useContext(ModelContext);
}
