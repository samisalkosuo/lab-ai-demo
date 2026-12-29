"use client";

import { useState, useEffect, useCallback } from "react";
import type { KnowledgeBase } from "@/lib/ingestion/client";

export interface UseKnowledgeBasesResult {
  knowledgeBases: KnowledgeBase[];
  loading: boolean;
  error: string | null;
  reload: () => void;
}

export function useKnowledgeBases(): UseKnowledgeBasesResult {
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    const handleKbChange = () => reload();
    window.addEventListener("kb-changed", handleKbChange);
    return () => window.removeEventListener("kb-changed", handleKbChange);
  }, [reload]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch("/api/knowledge-bases")
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load knowledge bases: ${res.status}`);
        return res.json() as Promise<KnowledgeBase[]>;
      })
      .then((data) => {
        if (!cancelled) {
          setKnowledgeBases(Array.isArray(data) ? data : []);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [tick]);

  return { knowledgeBases, loading, error, reload };
}
