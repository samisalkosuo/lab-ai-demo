import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { jobManager } from "@/lib/ingestion/jobManager";
import { getLLMConfig } from "@/lib/config";
import { auth } from "@/auth";

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: Params) {
  const t = await getTranslations("errors");
  const { id } = await params;
  const session = await auth();
  const username = session?.user?.name ?? null;

  // Model comes from the provider cookie (no request body is needed)
  let modelOverride: string | undefined;
  const config = getLLMConfig();
  const cookieVal = request.cookies.get(
    `SELECTED_MODEL_${config.provider.toUpperCase()}`
  )?.value;
  if (cookieVal) {
    modelOverride = decodeURIComponent(cookieVal);
  }

  // ── Start background generation job ──────────────────────────────────────
  const startResult = jobManager.startGenerationJob(id, modelOverride, username);
  if (!startResult.started) {
    if (startResult.error === "UNSUPPORTED_KB") {
      return NextResponse.json(
        { error: t("generationNotSupported") },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: t("documentAlreadyProcessing") },
      { status: 409 }
    );
  }

  return NextResponse.json(
    {
      message: "Generation started",
      job: {
        filename: startResult.job.filename,
        kbId: startResult.job.kbId,
      },
    },
    { status: 202 }
  );
}
