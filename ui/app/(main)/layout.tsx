import { AppShell } from "@/components/layout/AppShell";
import { auth } from "@/auth";
import { SessionUserProvider } from "@/lib/session-user";
import { ModelProvider } from "@/lib/context/ModelContext";
import { IngestionProvider } from "@/lib/context/IngestionContext";

export default async function MainLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  return (
    <SessionUserProvider username={session?.user?.name ?? null}>
      <ModelProvider>
        <IngestionProvider>
          <AppShell username={session?.user?.name ?? null}>{children}</AppShell>
        </IngestionProvider>
      </ModelProvider>
    </SessionUserProvider>
  );
}
