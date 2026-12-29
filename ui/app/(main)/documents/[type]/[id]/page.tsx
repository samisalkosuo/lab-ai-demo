import { redirect } from "next/navigation";

interface Props {
  params: Promise<{ type: string; id: string }>;
}

export default async function DocumentDetailPage({ params }: Props) {
  const { type, id } = await params;
  redirect(`/knowledge-bases/${type}/${id}`);
}
