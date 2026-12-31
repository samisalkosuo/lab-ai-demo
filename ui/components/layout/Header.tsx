"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { logout } from "@/app/actions/auth";
import {
  Header as CarbonHeader,
  HeaderGlobalAction,
  HeaderGlobalBar,
  HeaderMenuButton,
  HeaderName,
  SkipToContent,
  Theme,
  Tooltip,
} from "@carbon/react";
import {
  Activity,
  Asleep,
  CheckmarkFilled,
  ErrorFilled,
  InProgress,
  Light,
  Logout,
} from "@carbon/icons-react";
import { useTranslations } from "next-intl";
import { clearAllSessionState } from "@/lib/session-store";
import { LanguageSwitcher } from "@/components/layout/LanguageSwitcher";
import { ModelSelector } from "@/components/layout/ModelSelector";
import { useIngestion } from "@/lib/context/IngestionContext";
import { useTheme } from "@/lib/context/ThemeContext";
import styles from "./Header.module.scss";

interface HealthData {
  status: string;
  db: string;
  embedding_provider: string;
  llm_provider: string;
}

function HealthBadge() {
  const t = useTranslations("header");
  const tc = useTranslations("common");
  const [health, setHealth] = useState<HealthData | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => {
        if (!r.ok) throw new Error("unhealthy");
        return r.json();
      })
      .then((d: HealthData) => setHealth(d))
      .catch(() => setError(true));
  }, []);

  if (!health && !error) {
    return (
      <div className={`${styles.badge} ${styles.badgeConnecting}`}>
        <Activity size={16} aria-hidden="true" />
        <span>{t("connecting")}</span>
      </div>
    );
  }

  const ok = !error && health?.status === "ok";

  const description = health ? (
    <span className={styles.tooltipLines}>
      <span>{t("healthDb", { value: health.db })}</span>
      <span>{t("healthEmbeddings", { value: health.embedding_provider })}</span>
      <span>{t("healthLlm", { value: health.llm_provider })}</span>
    </span>
  ) : (
    t("cannotReachApi")
  );

  return (
    <Tooltip description={description} align="bottom">
      <button
        type="button"
        className={`${styles.badge} ${ok ? styles.badgeOk : styles.badgeError}`}
      >
        {ok ? (
          <CheckmarkFilled size={16} aria-hidden="true" />
        ) : (
          <ErrorFilled size={16} aria-hidden="true" />
        )}
        <span>{ok ? tc("connected") : tc("disconnected")}</span>
      </button>
    </Tooltip>
  );
}

function ProcessingBadge({ username }: { username: string | null }) {
  const t = useTranslations("header");
  const { isProcessing, currentJob } = useIngestion();

  if (!isProcessing || !currentJob) return null;

  // Visible only for the user that initiated the upload
  const isInitiator =
    currentJob.initiatedBy !== undefined
      ? currentJob.initiatedBy === username
      : true;

  if (!isInitiator) return null;

  const text = t("processingDocument", { filename: currentJob.filename });

  return (
    <Tooltip description={text} align="bottom">
      <button type="button" className={`${styles.badge} ${styles.badgeInfo}`}>
        <InProgress size={16} className={styles.spin} aria-hidden="true" />
        <span className={styles.badgeText}>{text}</span>
      </button>
    </Tooltip>
  );
}

/** Shown to every user while the automatic sample-document seeding runs. */
function SeedingBadge() {
  const t = useTranslations("knowledgeBases");
  const tc = useTranslations("common");
  const { seeding } = useIngestion();

  if (!seeding) return null;

  const text = t("seedingProgress", {
    kb: tc(`knowledgeBases.${seeding.kbId}` as Parameters<typeof tc>[0]),
    done: seeding.docsDone,
    total: seeding.docsTotal,
  });

  return (
    <Tooltip description={text} align="bottom">
      <button type="button" className={`${styles.badge} ${styles.badgeInfo}`}>
        <InProgress size={16} className={styles.spin} aria-hidden="true" />
        <span className={`${styles.badgeText} ${styles.badgeTextWide}`}>
          {text}
        </span>
      </button>
    </Tooltip>
  );
}

interface HeaderProps {
  /** Logged-in username, passed from the server layout. Null if not authenticated. */
  username: string | null;
  /** Whether the side navigation is open (provided by Carbon's HeaderContainer). */
  isSideNavExpanded: boolean;
  /** Toggles the side navigation (provided by Carbon's HeaderContainer). */
  onClickSideNavExpand: () => void;
}

export function Header({
  username,
  isSideNavExpanded,
  onClickSideNavExpand,
}: HeaderProps) {
  const t = useTranslations("header");
  const title = process.env.NEXT_PUBLIC_APP_TITLE ?? "AI Demo";
  const { theme, toggleTheme } = useTheme();
  const logoutFormRef = useRef<HTMLFormElement>(null);

  return (
    // The header is always dark (g100), independent of the content theme.
    <Theme theme="g100">
      <CarbonHeader aria-label={t("ariaLabel")}>
        <SkipToContent>{t("skipToContent")}</SkipToContent>
        <HeaderMenuButton
          aria-label={t("toggleMenu")}
          onClick={onClickSideNavExpand}
          isActive={isSideNavExpanded}
          aria-expanded={isSideNavExpanded}
        />
        <HeaderName as={Link} href="/stats" prefix="">
          {title}
        </HeaderName>
        <HeaderGlobalBar className={styles.globalBar}>
          <SeedingBadge />
          <ProcessingBadge username={username} />
          <HealthBadge />
          <div className={styles.divider} aria-hidden="true" />
          <ModelSelector />
          <div className={styles.divider} aria-hidden="true" />
          <LanguageSwitcher />
          <div className={styles.divider} aria-hidden="true" />
          <HeaderGlobalAction
            aria-label={t("toggleTheme")}
            onClick={toggleTheme}
            tooltipAlignment="end"
          >
            {theme === "white" ? <Asleep size={20} /> : <Light size={20} />}
          </HeaderGlobalAction>
          {username && (
            <>
              <div className={styles.divider} aria-hidden="true" />
              <div className={styles.userSection}>
                <span className={styles.username}>{username}</span>
                <form
                  ref={logoutFormRef}
                  action={logout}
                  onSubmit={clearAllSessionState}
                  className={styles.signOutForm}
                >
                  <HeaderGlobalAction
                    aria-label={t("signOut")}
                    onClick={() => logoutFormRef.current?.requestSubmit()}
                    tooltipAlignment="end"
                  >
                    <Logout size={20} />
                  </HeaderGlobalAction>
                </form>
              </div>
            </>
          )}
        </HeaderGlobalBar>
      </CarbonHeader>
    </Theme>
  );
}
