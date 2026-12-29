"use client";

import { useTranslations } from "next-intl";
import { Button } from "@carbon/react";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("documents");

  return (
    <div style={{ padding: "1.5rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div
        style={{
          borderRadius: "0.25rem",
          border: "1px solid var(--cds-support-error)",
          background: "var(--cds-support-error-inverse)",
          padding: "1rem",
          color: "var(--cds-support-error)",
        }}
      >
        <p style={{ fontWeight: 500 }}>{t("failedToLoad", { error: error.message })}</p>
      </div>
      <Button kind="secondary" onClick={reset}>
        {t("tryAgain")}
      </Button>
    </div>
  );
}
