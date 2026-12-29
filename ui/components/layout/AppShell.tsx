"use client";

import { Content, HeaderContainer } from "@carbon/react";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { Header } from "@/components/layout/Header";

/**
 * Client-side shell. Carbon's HeaderContainer coordinates the hamburger button
 * and the SideNav through a render prop, which cannot be passed from a server
 * component, so the shell lives here.
 */
export function AppShell({
  username,
  children,
}: {
  username: string | null;
  children: React.ReactNode;
}) {
  return (
    <HeaderContainer
      render={({ isSideNavExpanded, onClickSideNavExpand }) => (
        <>
          <Header
            username={username}
            isSideNavExpanded={isSideNavExpanded}
            onClickSideNavExpand={onClickSideNavExpand}
          />
          <AppSidebar
            isSideNavExpanded={isSideNavExpanded}
            onClickSideNavExpand={onClickSideNavExpand}
          />
          <Content id="main-content">{children}</Content>
        </>
      )}
    />
  );
}
