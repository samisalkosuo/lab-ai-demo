"use client";

/**
 * usePersistentState — `useState` backed by per-tab sessionStorage.
 *
 *  - `key` is namespaced by the logged-in username; with no key or no user the
 *    hook behaves exactly like `useState` (nothing is stored).
 *  - The stored value is read after mount (not during render) to avoid SSR
 *    hydration mismatches. Writes only start once the key has been hydrated, so
 *    the defaults never overwrite stored data.
 *  - If `key` changes, state is reloaded for the new key (or reset to `initial`).
 *  - `parse` validates/normalises a stored value; return `undefined` to reject it.
 *  - `serialize` (optional) maps the state to what is written, e.g. to leave out
 *    translated text that must not be persisted.
 */

import { useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { useSessionUser } from "@/lib/session-user";
import { readSession, storageKey, writeSession } from "@/lib/session-store";

export function usePersistentState<T>(
  key: string | null,
  initial: T,
  parse?: (raw: unknown) => T | undefined,
  serialize?: (value: T) => unknown
): [T, Dispatch<SetStateAction<T>>] {
  const username = useSessionUser();
  const fullKey = key && username ? storageKey(username, key) : null;

  const [state, setState] = useState<T>(initial);
  const initialRef = useRef(initial);
  const parseRef = useRef(parse);
  const serializeRef = useRef(serialize);
  const hydratedKey = useRef<string | null>(null);

  // Declared before the hydrate effect so that, in a commit where the key changed,
  // it still sees hydratedKey === null and skips writing stale state to the new key.
  useEffect(() => {
    if (fullKey && hydratedKey.current === fullKey) {
      writeSession(fullKey, serializeRef.current ? serializeRef.current(state) : state);
    }
  }, [state, fullKey]);

  useEffect(() => {
    hydratedKey.current = fullKey;
    if (!fullKey) return;
    const raw = readSession(fullKey);
    const parsed =
      raw === undefined ? undefined : parseRef.current ? parseRef.current(raw) : (raw as T);
    setState(parsed === undefined ? initialRef.current : parsed);
    // Cleanup also covers React StrictMode's double-invoked effects in dev.
    return () => {
      hydratedKey.current = null;
    };
  }, [fullKey]);

  return [state, setState];
}
