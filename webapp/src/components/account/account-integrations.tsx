"use client"

import * as React from "react"
import { Plug, TriangleAlert } from "lucide-react"

import { openIntegrationConnect } from "@/lib/integration-connect"
import {
  type AccountIntegration,
  type AccountIntegrationApp,
  type IntegrationAccount,
  StatusBadge,
} from "@/components/sandbox/integration-status"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"

type State =
  | { status: "loading" }
  | { status: "ready"; integrations: AccountIntegration[]; stale: boolean }
  | { status: "error"; message: string }

/**
 * The account area's Integrations page: every service the user's apps use, the
 * accounts connected to each, and which apps are approved to use them.
 * Approvals stay per app, so they are changed on the app rows below a provider.
 */
export function AccountIntegrations() {
  const [state, setState] = React.useState<State>({ status: "loading" })
  const [pending, setPending] = React.useState<Record<string, boolean>>({})
  // Each call reads `.signal` off this once, up front: the ref is replaced every
  // time the effect re-runs, so a handler that consulted it after the fact would
  // be asking about a newer request than its own — and would report its own
  // cancellation as a failure.
  const lifetime = React.useRef<AbortController>(null)

  const load = React.useCallback(() => {
    const signal = lifetime.current?.signal
    return fetch("/api/account/integrations", { signal })
      .then(async (response) => {
        const body = (await response.json().catch(() => undefined)) as
          | { integrations?: AccountIntegration[]; stale?: boolean; error?: string }
          | undefined
        if (!response.ok || !body?.integrations) {
          setState({ status: "error", message: body?.error ?? "Integrations could not be loaded." })
          return
        }
        setState({ status: "ready", integrations: body.integrations, stale: Boolean(body.stale) })
      })
      .catch((error) => {
        if (signal?.aborted) return
        console.warn("Account integration list failed", error)
        setState({ status: "error", message: "Integrations could not be loaded." })
      })
  }, [])

  React.useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    void load()
    return () => controller.abort()
  }, [load])

  const mark = (key: string, busy: boolean) =>
    setPending((current) => {
      const next = { ...current }
      if (busy) next[key] = true
      else delete next[key]
      return next
    })

  /** Connecting has no app in scope, so it goes through the account endpoint. */
  const connect = async (provider: string) => {
    const signal = lifetime.current?.signal
    mark(provider, true)
    try {
      const response = await fetch(`/api/account/integrations/${encodeURIComponent(provider)}/connect`, {
        method: "POST",
      })
      const body = (await response.json().catch(() => undefined)) as
        | { connect_url?: string; error?: string }
        | undefined
      if (!response.ok || !body?.connect_url) {
        setState({ status: "error", message: body?.error ?? "The connection flow could not be started." })
        return
      }
      const outcome = await openIntegrationConnect(body.connect_url, { signal })
      if (outcome === "blocked") {
        setState({ status: "error", message: "Allow popups to connect this integration." })
        return
      }
      await load()
    } catch (error) {
      if (signal?.aborted) return
      console.warn("Account integration connect failed", error)
      setState({ status: "error", message: "The connection flow could not be started." })
    } finally {
      mark(provider, false)
    }
  }

  /** Approvals are per app, so these reuse the app-scoped bridge endpoints. */
  const approve = async (appId: string, provider: string, connectionId: string) => {
    const key = `${appId}:${provider}`
    const signal = lifetime.current?.signal
    mark(key, true)
    try {
      const response = await fetch(`/bridge/apps/${appId}/integrations/${encodeURIComponent(provider)}/grants`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connection_id: connectionId }),
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => undefined)) as { error?: string } | undefined
        setState({ status: "error", message: body?.error ?? "The approval could not be saved." })
        return
      }
      await load()
    } catch (error) {
      if (signal?.aborted) return
      console.warn("Account integration approval failed", error)
      setState({ status: "error", message: "The approval could not be saved." })
    } finally {
      mark(key, false)
    }
  }

  const revoke = async (appId: string, provider: string) => {
    const key = `${appId}:${provider}`
    const signal = lifetime.current?.signal
    mark(key, true)
    try {
      const response = await fetch(`/bridge/apps/${appId}/integrations/${encodeURIComponent(provider)}/grants`, {
        method: "DELETE",
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => undefined)) as { error?: string } | undefined
        setState({ status: "error", message: body?.error ?? "The approval could not be revoked." })
        return
      }
      await load()
    } catch (error) {
      if (signal?.aborted) return
      console.warn("Account integration revoke failed", error)
      setState({ status: "error", message: "The approval could not be revoked." })
    } finally {
      mark(key, false)
    }
  }

  if (state.status === "loading") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Integrations</CardTitle>
          <CardDescription>Services your apps use.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-3">
            {[0, 1].map((index) => (
              <div key={index} className="flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-1/4" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    )
  }

  if (state.status === "error") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Integrations</CardTitle>
        </CardHeader>
        <CardContent>
          <Empty className="py-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TriangleAlert />
              </EmptyMedia>
              <EmptyTitle>Integrations unavailable</EmptyTitle>
              <EmptyDescription>{state.message}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      </Card>
    )
  }

  if (!state.integrations.length) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Integrations</CardTitle>
        </CardHeader>
        <CardContent>
          <Empty className="py-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Plug />
              </EmptyMedia>
              <EmptyTitle>No integrations yet</EmptyTitle>
              <EmptyDescription>
                When one of your apps asks to use a service, it appears here.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      </Card>
    )
  }

  return (
    <>
      {state.stale && (
        <p className="text-xs text-muted-foreground">
          Live connection status is unavailable, so this may be out of date.
        </p>
      )}
      {state.integrations.map((integration) => (
        <Card key={integration.provider}>
          <CardHeader>
            <CardTitle>{integration.name}</CardTitle>
            <CardDescription>
              {integration.connections.length
                ? integration.connections.map((connection) => connection.name).join(", ")
                : "No account connected."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {integration.apps.map((app, index) => (
              <React.Fragment key={app.app_id}>
                {index > 0 && <Separator />}
                <AppRow
                  app={app}
                  connections={integration.connections}
                  busy={Boolean(pending[`${app.app_id}:${integration.provider}`])}
                  onApprove={(connectionId) => void approve(app.app_id, integration.provider, connectionId)}
                  onRevoke={() => void revoke(app.app_id, integration.provider)}
                />
              </React.Fragment>
            ))}
            {!integration.apps.length && (
              <p className="text-xs text-muted-foreground">No app is using this yet.</p>
            )}
            <div className="flex justify-end pt-1">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void connect(integration.provider)}
                disabled={Boolean(pending[integration.provider]) || !integration.available}
              >
                {pending[integration.provider]
                  ? "Connecting…"
                  : integration.connections.length
                    ? "Connect another account"
                    : "Connect"}
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}
    </>
  )
}

function AppRow({
  app,
  connections,
  busy,
  onApprove,
  onRevoke,
}: {
  app: AccountIntegrationApp
  connections: IntegrationAccount[]
  busy: boolean
  onApprove: (connectionId: string) => void
  onRevoke: () => void
}) {
  return (
    <div className="flex items-center gap-3 py-1">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold" title={app.app_name}>
            {app.app_name}
          </span>
          <StatusBadge status={app.status} />
        </span>
        {app.approved_connection_name && (
          <span className="truncate text-xs text-muted-foreground">Using {app.approved_connection_name}</span>
        )}
      </span>

      {busy ? (
        <span className="text-xs text-muted-foreground">Saving…</span>
      ) : app.status === "not_connected" ? (
        <span className="text-xs text-muted-foreground">Connect an account first</span>
      ) : (
        <>
          {connections.length === 1 ? (
            app.status !== "approved" && (
              <Button size="sm" onClick={() => onApprove(connections[0].connection_id)}>
                {app.status === "revoked" ? "Approve again" : "Approve"}
              </Button>
            )
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button size="sm" variant={app.status === "approved" ? "secondary" : "default"}>
                    {app.status === "approved" ? "Change account" : "Approve"}
                  </Button>
                }
              />
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Use account</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={app.approved_connection_id ?? ""}>
                  {connections.map((connection) => (
                    <DropdownMenuRadioItem
                      key={connection.connection_id}
                      value={connection.connection_id}
                      onClick={() => onApprove(connection.connection_id)}
                    >
                      {connection.name}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {app.status === "approved" && (
            <Button size="sm" variant="destructive" onClick={onRevoke}>
              Revoke
            </Button>
          )}
        </>
      )}
    </div>
  )
}
