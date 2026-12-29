import { Suspense } from "react";
import { TranslatePage } from "@/components/translate/TranslatePage";

export default function Page() {
  return (
    <Suspense fallback={null}>
      <TranslatePage />
    </Suspense>
  );
}
