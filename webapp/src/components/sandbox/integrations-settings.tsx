"use client"

import * as React from "react"
import { useParams } from "next/navigation"
import { MoreHorizontal, Plug, TriangleAlert } from "lucide-react"

import { openIntegrationConnect } from "@/lib/integration-connect"
import {
  type AppIntegration,
  StatusBadge,
  integrationMeta,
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
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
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
  | { status: "ready"; integrations: AppIntegration[]; stale: boolean }
  | { status: "error"; message: string }

/** What a row is currently doing, so only that row's controls go quiet. */
type Pending = "connecting" | "approving" | "revoking"

/**
 * The dock's Integrations panel: every integration this app uses, connected or
 * not, and the flows for connecting an account, approving this app to use it,
 * and taking that approval back.
 */
export function IntegrationsSettings() {
  // The dock only mounts inside `/apps/[appId]`, so the route carries the app.
  const params = useParams<{ appId?: string }>()
  const appId = params?.appId
  const [state, setState] = React.useState<State>({ status: "loading" })
  const [pending, setPending] = React.useState<Record<string, Pending>>({})
  const [confirming, setConfirming] = React.useState<string>()
  // Tears down an in-flight OAuth popup watch if the panel closes mid-flow.
  // Each call reads `.signal` off this once, up front: the ref is replaced every
  // time the effect re-runs, so a handler that consulted it after the fact would
  // be asking about a newer request than its own — and would report its own
  // cancellation as a failure.
  const lifetime = React.useRef<AbortController>(null)

  const load = React.useCallback(() => {
    if (!appId) return Promise.resolve()
    const signal = lifetime.current?.signal
    return fetch(`/bridge/apps/${appId}/integrations`, { signal })
      .then(async (response) => {
        const body = (await response.json().catch(() => undefined)) as
          | { integrations?: AppIntegration[]; stale?: boolean; error?: string }
          | undefined
        if (!response.ok || !body?.integrations) {
          setState({ status: "error", message: body?.error ?? "Integrations could not be loaded." })
          return
        }
        setState({ status: "ready", integrations: body.integrations, stale: Boolean(body.stale) })
      })
      .catch((error) => {
        if (signal?.aborted) return
        console.warn("Integration list failed", error)
        setState({ status: "error", message: "Integrations could not be loaded." })
      })
  }, [appId])

  React.useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    void load()
    return () => controller.abort()
  }, [load])

  const mark = (provider: string, action?: Pending) =>
    setPending((current) => {
      const next = { ...current }
      if (action) next[provider] = action
      else delete next[provider]
      return next
    })

  /** Connect a new account, then reload so the server decides the new status. */
  const connect = async (provider: string) => {
    if (!appId) return
    const signal = lifetime.current?.signal
    mark(provider, "connecting")
    try {
      const response = await fetch(`/bridge/apps/${appId}/integrations/${encodeURIComponent(provider)}/connect`, {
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
      // A cancelled flow still reloads: the account may have been created before
      // the popup was closed.
      await load()
    } catch (error) {
      if (signal?.aborted) return
      console.warn("Integration connect failed", error)
      setState({ status: "error", message: "The connection flow could not be started." })
    } finally {
      mark(provider)
    }
  }

  /** Approve this app for one account; the same call moves an existing approval. */
  const approve = async (provider: string, connectionId: string) => {
    if (!appId) return
    const signal = lifetime.current?.signal
    mark(provider, "approving")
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
      console.warn("Integration approval failed", error)
      setState({ status: "error", message: "The approval could not be saved." })
    } finally {
      mark(provider)
    }
  }

  const revoke = async (provider: string) => {
    if (!appId) return
    const signal = lifetime.current?.signal
    mark(provider, "revoking")
    setConfirming(undefined)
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
      console.warn("Integration revoke failed", error)
      setState({ status: "error", message: "The approval could not be revoked." })
    } finally {
      mark(provider)
    }
  }

  if (!appId) {
    return (
      <IntegrationsCard>
        <Empty className="py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Plug />
            </EmptyMedia>
            <EmptyDescription>Open an app to manage its integrations.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </IntegrationsCard>
    )
  }

  if (state.status === "loading") {
    return (
      <IntegrationsCard>
        <div className="flex flex-col">
          {[0, 1, 2].map((index) => (
            <div key={index} className="flex items-center gap-3 py-2.5">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Skeleton className="h-3.5 w-1/3" />
                <Skeleton className="h-3 w-1/4" />
              </div>
              <Skeleton className="h-7 w-20" />
            </div>
          ))}
        </div>
      </IntegrationsCard>
    )
  }

  if (state.status === "error") {
    return (
      <IntegrationsCard>
        <Empty className="py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TriangleAlert />
            </EmptyMedia>
            <EmptyTitle>Integrations unavailable</EmptyTitle>
            <EmptyDescription>{state.message}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </IntegrationsCard>
    )
  }

  if (!state.integrations.length) {
    return (
      <IntegrationsCard>
        <Empty className="py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Plug />
            </EmptyMedia>
            <EmptyTitle>No integrations yet</EmptyTitle>
            <EmptyDescription>
              This app has not asked to use any integrations. When it does, they appear here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </IntegrationsCard>
    )
  }

  return (
    <IntegrationsCard stale={state.stale}>
      <div className="flex flex-col">
        {state.integrations.map((integration, index) => (
          <React.Fragment key={integration.provider}>
            {index > 0 && <Separator />}
            <IntegrationRow
              integration={integration}
              pending={pending[integration.provider]}
              confirming={confirming === integration.provider}
              onConnect={() => void connect(integration.provider)}
              onApprove={(connectionId) => void approve(integration.provider, connectionId)}
              onConfirmRevoke={() => setConfirming(integration.provider)}
              onCancelRevoke={() => setConfirming(undefined)}
              onRevoke={() => void revoke(integration.provider)}
            />
          </React.Fragment>
        ))}
      </div>
    </IntegrationsCard>
  )
}

function IntegrationsCard({ children, stale = false }: { children: React.ReactNode; stale?: boolean }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Integrations</CardTitle>
        <CardDescription>
          {stale
            ? "Live connection status is unavailable, so this may be out of date."
            : "Services this app uses. Connect an account, then approve this app to use it."}
        </CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

function IntegrationRow({
  integration,
  pending,
  confirming,
  onConnect,
  onApprove,
  onConfirmRevoke,
  onCancelRevoke,
  onRevoke,
}: {
  integration: AppIntegration
  pending?: Pending
  confirming: boolean
  onConnect: () => void
  onApprove: (connectionId: string) => void
  onConfirmRevoke: () => void
  onCancelRevoke: () => void
  onRevoke: () => void
}) {
  const busy = Boolean(pending)
  const { connections, status } = integration

  return (
    <div className="flex flex-col gap-2 py-2.5">
      <div className="flex items-center gap-3">
        {/* `min-w-0` lets the truncation below actually take effect. */}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold" title={integration.name}>
              {integration.name}
            </span>
            <StatusBadge status={status} />
            {!integration.available && <span className="text-xs text-muted-foreground">Unavailable</span>}
          </span>
          <span className="truncate text-xs text-muted-foreground">{integrationMeta(integration)}</span>
        </span>

        {pending ? (
          <span className="text-xs text-muted-foreground">
            {pending === "connecting" ? "Connecting…" : pending === "approving" ? "Approving…" : "Revoking…"}
          </span>
        ) : status === "not_connected" ? (
          <Button size="sm" variant="secondary" onClick={onConnect} disabled={!integration.available}>
            Connect
          </Button>
        ) : connections.length === 1 ? (
          status === "approved" ? null : (
            <Button size="sm" onClick={() => onApprove(connections[0].connection_id)}>
              {status === "revoked" ? "Approve again" : "Approve"}
            </Button>
          )
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button size="sm" variant={status === "approved" ? "secondary" : "default"}>
                  {status === "approved" ? "Change account" : status === "revoked" ? "Approve again" : "Approve"}
                </Button>
              }
            />
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Use account</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={integration.approved_connection_id ?? ""}>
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

        {status !== "not_connected" && !busy && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button size="icon-sm" variant="ghost" aria-label={`More ${integration.name} options`}>
                  <MoreHorizontal />
                </Button>
              }
            />
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onConnect}>Connect another account</DropdownMenuItem>
              {status === "approved" && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={onConfirmRevoke}>
                    Revoke access
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {/* Inline rather than a modal: the dock panel is itself a popover, and
          there is no dialog primitive in this app's component set. */}
      {confirming && (
        <div className="flex items-center gap-2 rounded-md bg-muted/50 p-2">
          <span className="flex-1 text-xs text-muted-foreground">
            Revoke {integration.name} access? The app can ask for it again.
          </span>
          <Button size="xs" variant="ghost" onClick={onCancelRevoke}>
            Cancel
          </Button>
          <Button size="xs" variant="destructive" onClick={onRevoke}>
            Revoke
          </Button>
        </div>
      )}
    </div>
  )
}
