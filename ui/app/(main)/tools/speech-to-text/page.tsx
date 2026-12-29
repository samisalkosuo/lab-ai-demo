import { Suspense } from "react";
import { SpeechToTextPage } from "@/components/stt/SpeechToTextPage";

export default function Page() {
  return (
    <Suspense fallback={null}>
      <SpeechToTextPage />
    </Suspense>
  );
}
