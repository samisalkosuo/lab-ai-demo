"use client";

import { useTranslations } from "next-intl";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  const t = useTranslations("documents");

  return (
    <div className="p-6">
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-6 space-y-3">
        <h3 className="font-medium text-destructive">{t("errorTitle")}</h3>
        <p className="text-sm text-muted-foreground">{error.message}</p>
        <button
          onClick={reset}
          className="text-sm text-primary underline underline-offset-2"
        >
          {t("tryAgain")}
        </button>
      </div>
    </div>
  );
}
