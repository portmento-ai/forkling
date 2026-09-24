"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, GitFork, LoaderCircle, Pencil, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";

import { RAIL, RAIL_ITEM, RAIL_LABEL } from "@/components/nav-rail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { PopoverClose } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

type Fork = {
  appId: string;
  name: string;
  status: "creating" | "ready" | "failed";
  error?: string;
  createdAt: string;
};

export function ForkAppPanel({ appId, appName }: { appId: string; appName: string }) {
  const router = useRouter();
  const [tab, setTab] = useState("create");
  const [name, setName] = useState(`${appName} (fork)`);
  const [forks, setForks] = useState<Fork[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadForks = useCallback(async () => {
    const response = await fetch(`/api/apps/${encodeURIComponent(appId)}/fork`, { cache: "no-store" });
    const body = await response.json().catch(() => undefined) as { forks?: Fork[] } | undefined;
    if (response.ok && Array.isArray(body?.forks)) setForks(body.forks);
    else console.error("Fork list failed", { status: response.status, body, correlationId: response.headers.get("x-correlation-id") });
    setLoading(false);
  }, [appId]);

  useEffect(() => {
    const initial = window.setTimeout(() => void loadForks(), 0);
    const interval = window.setInterval(() => void loadForks(), 2_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, [loadForks]);

  async function create() {
    const forkName = name.trim();
    if (!forkName || submitting) return;
    const forkAppId = crypto.randomUUID();
    setSubmitting(true);
    setTab("forks");
    setForks((current) => [{ appId: forkAppId, name: forkName, status: "creating", createdAt: new Date().toISOString() }, ...current]);
    const response = await fetch(`/api/apps/${encodeURIComponent(appId)}/fork`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: forkName, forkAppId }),
    });
    const body = await response.json().catch(() => undefined) as { appId?: unknown } | undefined;
    if (response.ok && typeof body?.appId === "string") router.push(`/apps/${body.appId}?new_edit=1`);
    else {
      console.error("Fork request failed", { status: response.status, body, correlationId: response.headers.get("x-correlation-id") });
      setSubmitting(false);
      void loadForks();
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 px-5 py-4">
        <Pencil className="size-6 shrink-0" strokeWidth={1.75} />
        <h2 className="truncate font-heading text-lg font-medium">{appName}</h2>
        <PopoverClose aria-label="Close panel" render={<Button variant="ghost" size="icon-sm" className="ml-auto rounded-full" />}>
          <X />
        </PopoverClose>
      </header>
      <Separator />

      <Tabs orientation="vertical" value={tab} onValueChange={(value) => setTab(value as string)} className="min-h-0 flex-1 gap-0">
        <TabsList variant="line" className={cn(RAIL, "group-data-vertical/tabs:h-full")}>
          <div aria-hidden className={cn(RAIL_LABEL, "pt-1")}>Edit app</div>
          <TabsTrigger value="create" className={RAIL_ITEM}>
            <Plus />
            New fork
          </TabsTrigger>
          <TabsTrigger value="forks" className={RAIL_ITEM}>
            <GitFork />
            Your forks
          </TabsTrigger>
        </TabsList>

        <TabsContent value="create" className="h-full min-h-0 min-w-0">
          <ScrollArea className="h-full">
            <div className="p-5">
              <Card>
                <CardHeader>
                  <CardTitle>Create an editable fork</CardTitle>
                  <CardDescription>Your source and migrations are copied into a new app.</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-4">
                  <label className="text-sm font-medium">
                    App name
                    <Input className="mt-2" value={name} onChange={(event) => setName(event.target.value)} />
                  </label>
                  <Button className="self-start" disabled={!name.trim() || submitting} onClick={() => void create()}>
                    {submitting ? <><LoaderCircle className="animate-spin" />Creating…</> : "Create fork"}
                  </Button>
                </CardContent>
              </Card>
            </div>
          </ScrollArea>
        </TabsContent>

        <TabsContent value="forks" className="h-full min-h-0 min-w-0">
          <ScrollArea className="h-full">
            <div className="p-5">
              <Card>
                <CardHeader>
                  <CardTitle>Your forks</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col">
                  {loading && forks.length === 0 ? (
                    <Empty className="py-8">
                      <EmptyHeader><EmptyMedia variant="icon"><LoaderCircle className="animate-spin" /></EmptyMedia><EmptyTitle>Loading forks</EmptyTitle></EmptyHeader>
                    </Empty>
                  ) : null}
                  {!loading && forks.length === 0 ? (
                    <Empty className="py-8">
                      <EmptyHeader><EmptyMedia variant="icon"><GitFork /></EmptyMedia><EmptyTitle>No forks yet</EmptyTitle><EmptyDescription>Create one from the New fork tab.</EmptyDescription></EmptyHeader>
                    </Empty>
                  ) : null}
                  {forks.map((fork, index) => (
                    <div key={fork.appId}>
                      {index > 0 ? <Separator /> : null}
                      <button type="button" disabled={fork.status !== "ready"} onClick={() => router.push(`/apps/${fork.appId}`)} className="flex w-full items-center gap-3 py-3 text-left disabled:cursor-default">
                        {fork.status === "creating" ? <LoaderCircle className="size-4 shrink-0 animate-spin text-muted-foreground" /> : fork.status === "ready" ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : <AlertCircle className="size-4 shrink-0 text-destructive" />}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{fork.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">{fork.error ?? new Date(fork.createdAt).toLocaleString()}</span>
                        </span>
                        <Badge variant={fork.status === "failed" ? "destructive" : "secondary"}>{fork.status}</Badge>
                      </button>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          </ScrollArea>
        </TabsContent>
      </Tabs>
    </div>
  );
}
