"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function ForkAppPanel({ appId, appName }: { appId: string; appName: string }) {
  const router = useRouter();
  const [name, setName] = useState(`${appName} (fork)`);
  const [creating, setCreating] = useState(false);
  async function create() {
    if (!name.trim() || creating) return;
    setCreating(true);
    const response = await fetch(`/api/apps/${encodeURIComponent(appId)}/fork`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
    const body = await response.json().catch(() => undefined) as { appId?: unknown } | undefined;
    if (response.ok && typeof body?.appId === "string") router.push(`/apps/${body.appId}?new_edit=1`);
    else setCreating(false);
  }
  return <div className="p-5"><h2 className="font-heading text-lg font-medium">Fork {appName}</h2><p className="mt-1 text-sm text-muted-foreground">Create your own editable copy.</p><label className="mt-5 block text-sm font-medium">App name<Input className="mt-2" value={name} onChange={(event) => setName(event.target.value)} /></label><Button className="mt-5" disabled={!name.trim() || creating} onClick={() => void create()}>{creating ? "Creating…" : "Create fork"}</Button></div>;
}
