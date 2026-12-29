"use client";

/**
 * ThemeContext — global client-side state for the Carbon theme.
 *
 * Stores "white" (light) or "g100" (dark), persisted in localStorage under
 * "carbon-theme". Defaults to "white". Exposes { theme, toggleTheme } via useTheme().
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";

export type CarbonTheme = "white" | "g100";

const STORAGE_KEY = "carbon-theme";

interface ThemeContextValue {
  theme: CarbonTheme;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "white",
  toggleTheme: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<CarbonTheme>("white");

  // Read the stored preference after mount to avoid a hydration mismatch.
  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      // Syncing from an external system (localStorage) on mount is intentional.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (stored === "white" || stored === "g100") setTheme(stored);
    } catch {
      // localStorage unavailable — keep the default
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: CarbonTheme = prev === "white" ? "g100" : "white";
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // localStorage unavailable — the choice applies for this session only
      }
      return next;
    });
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
