import { notFound } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { appDatabaseContext } from "@/lib/server/appDatabase";

import PrototypeAppSandbox from "./PrototypeAppSandbox";

type Props = { params: Promise<{ appId: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function AppPage({ params, searchParams }: Props & { searchParams: Promise<{ new_edit?: string }> }) {
  const { userId, redirectToSignIn } = await auth();
  if (!userId) {
    redirectToSignIn();
    return null;
  }
  const { appId } = await params;
  if (!UUID.test(appId)) notFound();
  const app = await appDatabaseContext(appId, userId);
  if (!app || !app.liveUrl) notFound();
  return <PrototypeAppSandbox appId={appId} appName={app.name} forkedFromName={app.forkedFromName} newEdit={(await searchParams).new_edit === "1"} databaseDialect={app.dialect} appUrl={app.liveUrl} canShare={app.owned} />;
}
