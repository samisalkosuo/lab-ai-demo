import { redirect } from "next/navigation";

interface Props {
  params: Promise<{ type: string }>;
}

export default async function DocumentStatsPage({ params }: Props) {
  const { type } = await params;
  redirect(`/knowledge-bases/${type}/stats`);
}
