"use client";

import dynamic from "next/dynamic";
import { SkeletonPlaceholder } from "@carbon/react";

/** pdf.js needs browser APIs, so the viewer is client-only (no SSR). */
export const PdfViewerLazy = dynamic(() => import("./PdfViewer"), {
  ssr: false,
  loading: () => <SkeletonPlaceholder style={{ height: "60vh", width: "100%" }} />,
});

export type { PdfTarget } from "./PdfViewer";
