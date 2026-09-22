"use client"

import * as React from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { LayoutGrid, TriangleAlert } from "lucide-react"

import { cn } from "@/lib/utils"
import { AppTileArt } from "@/components/sandbox/app-tile"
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
const GRID = "grid grid-cols-1 gap-x-2 gap-y-1 sm:grid-cols-2"

/** `6 Jul 2026`. Built once; this runs for every tile. */
const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
})

function formatCreated(iso: string) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? "" : DATE_FORMAT.format(date)
}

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
        description=""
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
              <div key={index} className="flex items-center gap-3 p-2">
                <Skeleton className="size-12 shrink-0 rounded-2xl" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <Skeleton className="h-3.5 w-3/4" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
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
  // The dock lives inside an app, so one of these tiles is the current app.
  const params = useParams<{ appId?: string }>()
  const current = params?.appId === app.id

  // An unpublished app has no `liveUrl`, so there is nothing to open yet.
  const openable = app.published && !current
  // The created date is the row's subtitle. A tile that cannot be opened says
  // why first, so a draft still reads as a draft.
  const state = current ? "Open" : app.published ? "" : "Draft"
  const created = formatCreated(app.createdAt)
  const meta = [state, created].filter(Boolean).join(" · ")

  const face = (
    <>
      <AppTileArt
        className={cn(
          "size-12 shrink-0 rounded-2xl transition-transform",
          openable && "group-hover:-translate-y-0.5",
          current && "ring-2 ring-foreground"
        )}
      />
      {/* `min-w-0` lets the truncation below actually take effect: without it
          this column takes its width from the unwrapped name and overflows. */}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-semibold" title={app.name}>
          {app.name}
        </span>
        <span className="truncate text-xs text-muted-foreground">{meta}</span>
      </span>
    </>
  )

  // Drafts and the app you are already in have nowhere to go, so they render as
  // plain tiles rather than a link that looks clickable but is not.
  if (!openable) {
    return (
      <div
        aria-current={current ? "true" : undefined}
        className="group flex cursor-default items-center gap-3 rounded-xl p-2 text-left"
      >
        {face}
      </div>
    )
  }

  return (
    <Link
      href={`/apps/${app.id}`}
      title={`Open ${app.name}`}
      className="group flex cursor-pointer items-center gap-3 rounded-xl p-2 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
    >
      {face}
    </Link>
  )
}
