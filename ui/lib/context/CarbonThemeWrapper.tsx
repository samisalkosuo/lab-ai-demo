"use client";

import { Theme } from "@carbon/react";
import { useTheme } from "@/lib/context/ThemeContext";

/** Applies the user's selected Carbon theme to all descendants. */
export function CarbonThemeWrapper({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <Theme theme={theme} className="app-theme-root">
      {children}
    </Theme>
  );
}
