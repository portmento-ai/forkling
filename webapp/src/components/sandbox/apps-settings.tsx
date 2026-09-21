"use client"

import * as React from "react"
import { useParams, useRouter } from "next/navigation"
import { LayoutGrid, TriangleAlert } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

/** The row shape served by `/api/account/apps`. Mirrors `UserApp` on the server
 * side, restated here so this client module does not reach into `lib/server`. */
type UserApp = {
  id: string
  name: string
  owned: boolean
  collaborative: boolean
  published: boolean
  createdAt: string
}

type State =
  | { status: "loading" }
  | { status: "ready"; apps: UserApp[] }
  | { status: "error"; message: string }

/** Sizes every tile grid, so the two sections stay on the same rhythm. */
const GRID = "grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-x-4 gap-y-5"

/**
 * The Account panel's Apps tab: what the user owns, and what has been shared
 * with them, as a grid of app tiles. Selecting one opens it.
 */
export function AppsSettings() {
  const [state, setState] = React.useState<State>({ status: "loading" })

  React.useEffect(() => {
    const controller = new AbortController()
    fetch("/api/account/apps", { signal: controller.signal })
      .then(async (response) => {
        const body = (await response.json().catch(() => undefined)) as
          | { apps?: UserApp[]; error?: string }
          | undefined
        if (!response.ok || !body?.apps) {
          setState({ status: "error", message: body?.error ?? "Your apps could not be loaded." })
          return
        }
        setState({ status: "ready", apps: body.apps })
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        console.warn("App list failed", error)
        setState({ status: "error", message: "Your apps could not be loaded." })
      })
    return () => controller.abort()
  }, [])

  if (state.status === "loading") {
    return (
      <>
        <AppSection title="Your apps" description="Apps you own." loading />
        <AppSection title="Shared with you" description="Apps others have given you access to." loading />
      </>
    )
  }

  if (state.status === "error") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Apps</CardTitle>
        </CardHeader>
        <CardContent>
          <Empty className="py-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TriangleAlert />
              </EmptyMedia>
              <EmptyTitle>Apps unavailable</EmptyTitle>
              <EmptyDescription>{state.message}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      </Card>
    )
  }

  const owned = state.apps.filter((app) => app.owned)
  const shared = state.apps.filter((app) => !app.owned)

  return (
    <>
      <AppSection
        title="Your apps"
        description="Apps you own."
        apps={owned}
        empty="You have not created any apps yet."
      />
      <AppSection
        title="Shared with you"
        description="Apps others have given you access to."
        apps={shared}
        empty="Nothing has been shared with you yet."
      />
    </>
  )
}

function AppSection({
  title,
  description,
  apps,
  empty,
  loading = false,
}: {
  title: string
  description: string
  apps?: UserApp[]
  empty?: string
  loading?: boolean
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className={GRID}>
            {[0, 1, 2, 3].map((index) => (
              <div key={index} className="flex flex-col gap-2">
                <Skeleton className="aspect-square w-full rounded-2xl" />
                <Skeleton className="h-3 w-3/4" />
              </div>
            ))}
          </div>
        ) : apps && apps.length > 0 ? (
          <div className={GRID}>
            {apps.map((app) => (
              <AppTile key={app.id} app={app} />
            ))}
          </div>
        ) : (
          <Empty className="py-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <LayoutGrid />
              </EmptyMedia>
              <EmptyDescription>{empty}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </CardContent>
    </Card>
  )
}

function AppTile({ app }: { app: UserApp }) {
  const router = useRouter()
  // The dock lives inside an app, so one of these tiles is the current app.
  const params = useParams<{ appId?: string }>()
  const current = params?.appId === app.id

  // An unpublished app has no `liveUrl`, so `/apps/<id>` would 404.
  const openable = app.published && !current
  const meta = current
    ? "Open"
    : !app.published
      ? "Draft"
      : app.collaborative
        ? "Collaborative"
        : "Personal"

  return (
    <button
      type="button"
      disabled={!openable}
      aria-current={current ? "true" : undefined}
      onClick={() => router.push(`/apps/${app.id}`)}
      className="group flex flex-col gap-2 text-left outline-none disabled:cursor-default"
    >
      {/* Placeholder artwork until apps carry their own icon. */}
      <div
        className={cn(
          "aspect-square w-full rounded-2xl bg-foreground ring-1 ring-foreground/10 transition-transform",
          openable && "group-hover:-translate-y-0.5 group-focus-visible:ring-2 group-focus-visible:ring-ring",
          !app.published && "opacity-40",
          current && "ring-2 ring-foreground"
        )}
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-xs font-medium">{app.name}</span>
        <span className="truncate text-[10px] text-muted-foreground">{meta}</span>
      </span>
    </button>
  )
}
