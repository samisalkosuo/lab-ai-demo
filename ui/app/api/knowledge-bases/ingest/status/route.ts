import { NextResponse } from "next/server";
import { jobManager } from "@/lib/ingestion/jobManager";

export async function GET() {
  const status = jobManager.getStatus();
  return NextResponse.json(status);
}
