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

  // ── Parse uploaded file and model override ────────────────────────────────
  let file: File;
  let modelOverride: string | undefined;
  try {
    const formData = await request.formData();
    const entry = formData.get("file");
    if (!entry || !(entry instanceof File)) {
      return NextResponse.json({ error: t("invalidJson") }, { status: 400 });
    }
    file = entry;
    const modelEntry = formData.get("model");
    if (typeof modelEntry === "string" && modelEntry.trim()) {
      modelOverride = modelEntry.trim();
    }
  } catch {
    return NextResponse.json({ error: t("invalidJson") }, { status: 400 });
  }

  // Fallback to provider cookie if model was not in formData
  if (!modelOverride) {
    const config = getLLMConfig();
    const cookieVal = request.cookies.get(
      `SELECTED_MODEL_${config.provider.toUpperCase()}`
    )?.value;
    if (cookieVal) {
      modelOverride = decodeURIComponent(cookieVal);
    }
  }

  // ── Start background ingestion job ───────────────────────────────────────
  const startResult = jobManager.startJob(id, file, modelOverride, username);
  if (!startResult.started) {
    return NextResponse.json(
      { error: t("documentAlreadyProcessing") },
      { status: 409 }
    );
  }

  return NextResponse.json(
    {
      message: "Ingestion started",
      job: {
        filename: startResult.job.filename,
        kbId: startResult.job.kbId,
      },
    },
    { status: 202 }
  );
}
