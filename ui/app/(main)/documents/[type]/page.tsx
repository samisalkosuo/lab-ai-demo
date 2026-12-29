import { redirect } from "next/navigation";
import { DOCUMENT_TYPES } from "@/lib/documents/types";

interface Props {
  params: Promise<{ type: string }>;
}

export default async function DocumentListPage({ params }: Props) {
  const { type } = await params;
  redirect(`/knowledge-bases/${type}`);
}

export function generateStaticParams() {
  return DOCUMENT_TYPES.map((dt) => ({ type: dt.slug }));
}
