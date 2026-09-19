import { redirect } from "next/navigation";

type Props = { params: Promise<{ appId: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function AppPage({ params }: Props) {
  const { appId } = await params;
  if (!UUID.test(appId)) redirect("/");
  redirect(`/apps/${appId}`);
}
