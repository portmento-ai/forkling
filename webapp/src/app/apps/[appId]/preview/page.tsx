import { notFound } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { appDatabaseDialect } from "@/lib/server/appDatabase";

import PrototypeAppSandbox from "../PrototypeAppSandbox";

type Props = { params: Promise<{ appId: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function AppPage({ params }: Props) {
  const { userId, redirectToSignIn } = await auth();
  if (!userId) {
    redirectToSignIn();
    return null;
  }
  const { appId } = await params;
  if (!UUID.test(appId)) notFound();
  const databaseDialect = await appDatabaseDialect(appId, userId);
  if (!databaseDialect) notFound();

  const publishedAppsUrl = process.env.NEXT_PUBLIC_PUBLISHED_APPS_BASE_URL;
  if (!publishedAppsUrl) {
    return <main className="setup-error">NEXT_PUBLIC_PUBLISHED_APPS_BASE_URL is not configured.</main>;
  }
  return <PrototypeAppSandbox appId={appId} databaseDialect={databaseDialect} appUrl={`${publishedAppsUrl.replace(/\/$/, "")}/${appId}/`} />;
}
