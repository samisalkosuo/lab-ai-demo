"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ComponentType } from "react";
import {
  SideNav,
  SideNavDivider,
  SideNavItems,
  SideNavLink,
  SideNavMenu,
  SideNavMenuItem,
  SkeletonText,
  Tooltip,
} from "@carbon/react";
import {
  Activity,
  Add,
  Building,
  ChartBar,
  Chat,
  Document,
  DocumentView,
  Events,
  Folders,
  Information,
  Microphone,
  Stethoscope,
  Tools,
  Translate,
  Car,
  FolderParent,
} from "@carbon/icons-react";
import { useKnowledgeBases } from "@/lib/knowledge-bases/useKnowledgeBases";
import { useTranslations } from "next-intl";
import { CreateKnowledgeBaseDialog } from "@/components/knowledge-bases/CreateKnowledgeBaseDialog";
import styles from "./AppSidebar.module.scss";

type IconComponent = ComponentType<{ size?: number | string }>;

const DOC_ICONS: Record<string, IconComponent> = {
  "building-inspection": Building,
  "doctor-visit": Stethoscope,
  "project-update": Folders,
  "social-services-visit": Events,
  "traffic-incident": Car,
};


interface AppSidebarProps {
  /** Whether the side navigation is open on small screens (from HeaderContainer). */
  isSideNavExpanded: boolean;
  /** Toggles the side navigation (from HeaderContainer). */
  onClickSideNavExpand: () => void;
}

export function AppSidebar({
  isSideNavExpanded,
  onClickSideNavExpand,
}: AppSidebarProps) {
  const t = useTranslations("sidebar");
  const pathname = usePathname();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const { knowledgeBases, loading, reload } = useKnowledgeBases();

  const isActive = (href: string) => pathname.startsWith(href);

  return (
    <>
      <SideNav
        aria-label={t("ariaLabel")}
        expanded={isSideNavExpanded}
        onSideNavBlur={onClickSideNavExpand}
        onOverlayClick={onClickSideNavExpand}
      >
        <SideNavItems>
          {/* Overview */}
          <SideNavLink
            as={Link}
            href="/stats"
            renderIcon={ChartBar}
            isActive={isActive("/stats")}
            aria-current={isActive("/stats") ? "page" : undefined}
            tabIndex={0}
          >
            {t("overview")}
          </SideNavLink>

          <SideNavDivider />

          {/* Knowledge Bases section */}
          <SideNavMenu
            title={t("knowledgeBases")}
            renderIcon={FolderParent}
            isActive={isActive("/knowledge-bases")}
            defaultExpanded
            tabIndex={0}
          >
            {loading ? (
              <>
                <li className={styles.skeletonItem}>
                  <SkeletonText />
                </li>
                <li className={styles.skeletonItem}>
                  <SkeletonText />
                </li>
                <li className={styles.skeletonItem}>
                  <SkeletonText />
                </li>
              </>
            ) : (
              knowledgeBases.map((kb) => {
                const href = `/knowledge-bases/${kb.slug}`;
                const Icon = DOC_ICONS[kb.slug] ?? Document;
                return (
                  <SideNavMenuItem
                    key={kb.slug}
                    as={Link}
                    href={href}
                    isActive={isActive(href)}
                    aria-current={isActive(href) ? "page" : undefined}
                  >
                    <span className={styles.kbItem}>
                      <Icon size={16} />
                      <span>{kb.name}</span>
                    </span>
                  </SideNavMenuItem>
                );
              })
            )}
            <SideNavMenuItem
              as="button"
              type="button"
              className={styles.createItem}
              onClick={() => setCreateDialogOpen(true)}
            >
              <span className={styles.kbItem}>
                <Add size={16} />
                <span>{t("createKnowledgeBase")}</span>
              </span>
            </SideNavMenuItem>
          </SideNavMenu>

          <SideNavDivider />

          {/* Chat */}
          <SideNavLink
            as={Link}
            href="/chat"
            renderIcon={Chat}
            isActive={isActive("/chat")}
            aria-current={isActive("/chat") ? "page" : undefined}
            tabIndex={0}
          >
            {t("chat")}
          </SideNavLink>

          <SideNavDivider />

          {/* Tools section */}
          <SideNavMenu
            title={t("tools")}
            renderIcon={Tools}
            defaultExpanded
            tabIndex={0}
          >
            <SideNavMenuItem
              as={Link}
              href="/tools/explore"
              isActive={isActive("/tools/explore")}
              aria-current={isActive("/tools/explore") ? "page" : undefined}
            >
              <span className={styles.kbItem}>
                <DocumentView size={16} />
                <span>{t("exploreDocument")}</span>
              </span>
            </SideNavMenuItem>
            <SideNavMenuItem
              as={Link}
              href="/tools/translate"
              isActive={isActive("/tools/translate")}
              aria-current={isActive("/tools/translate") ? "page" : undefined}
            >
              <span className={styles.kbItem}>
                <Translate size={16} />
                <span>{t("translate")}</span>
              </span>
            </SideNavMenuItem>
            <SideNavMenuItem
              as={Link}
              href="/tools/speech-to-text"
              isActive={isActive("/tools/speech-to-text")}
              aria-current={isActive("/tools/speech-to-text") ? "page" : undefined}
            >
              <span className={styles.kbItem}>
                <Microphone size={16} />
                <span>{t("speechToText")}</span>
              </span>
            </SideNavMenuItem>
          </SideNavMenu>
        </SideNavItems>

        {/* Bottom area */}
        <SideNavItems className={styles.bottomItems}>
          <SideNavDivider />
          <SideNavLink
            as={Link}
            href="/system"
            renderIcon={Information}
            isActive={isActive("/system")}
            aria-current={isActive("/system") ? "page" : undefined}
            tabIndex={0}
          >
            {t("system")}
          </SideNavLink>
          <li className={styles.version}>
            <Activity size={16} aria-hidden="true" />
            <span>{t("version")}</span>
          </li>
        </SideNavItems>
      </SideNav>

      <CreateKnowledgeBaseDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        onCreated={reload}
      />
    </>
  );
}
