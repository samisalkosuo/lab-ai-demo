"use client";

import { useRouter } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import { Select, SelectItem, Tooltip } from "@carbon/react";
import { Language } from "@carbon/icons-react";
import { locales } from "@/i18n/config";
import { setLocale } from "@/app/actions/locale";
import styles from "./Header.module.scss";

export function LanguageSwitcher() {
  const t = useTranslations("languageSwitcher");
  const router = useRouter();
  const currentLocale = useLocale();

  async function handleChange(value: string) {
    if (!value || value === currentLocale) return;
    await setLocale(value);
    router.refresh();
  }

  return (
    <Tooltip description={t("tooltip")} align="bottom">
      <div className={styles.pill}>
        <Language size={16} aria-hidden="true" />
        <Select
          id="language-switcher"
          labelText={t("ariaLabel")}
          hideLabel
          inline
          size="sm"
          value={currentLocale}
          onChange={(e) => handleChange(e.target.value)}
        >
          {locales.map((locale) => (
            <SelectItem
              key={locale.code}
              value={locale.code}
              text={locale.nativeName}
            />
          ))}
        </Select>
      </div>
    </Tooltip>
  );
}
