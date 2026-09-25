"use client"

import * as React from "react"
import { useParams } from "next/navigation"
import { useAuth } from "@clerk/nextjs"

import type { AppSchema } from "@/lib/database-schema"
import { databaseBridgeFetch } from "@/lib/database-bridge"

export type AppSchemaState =
  /** Nothing to load: either no app in the route, or the caller did not ask. */
  | { status: "unavailable" }
  | { status: "loading" }
  | { status: "ready"; schema: AppSchema }
  | { status: "error"; message: string }

/**
 * The app's table list, shared by the Database panel's rail and its content.
 *
 * The rail is built in `dock-panel`, which renders whichever panel the dock
 * opened — so `enabled` keeps opening Account or Integrations from firing a
 * schema request for a panel that will never show it.
 */
export function useAppSchema(enabled: boolean): AppSchemaState {
  const { getToken } = useAuth()
  // The dock only mounts inside `/apps/[appId]`, so the route carries the app.
  const params = useParams<{ appId?: string }>()
  const appId = params?.appId
  const active = enabled && Boolean(appId)

  const initial = (): AppSchemaState =>
    active ? { status: "loading" } : { status: "unavailable" }
  const [state, setState] = React.useState<AppSchemaState>(initial)

  // Back to loading when the request itself changes. Done in render rather than
  // an effect so a previous app's tables never paint under a new one.
  const request = active ? appId : ""
  const [syncedRequest, setSyncedRequest] = React.useState(request)
  if (request !== syncedRequest) {
    setSyncedRequest(request)
    setState(initial())
  }

  React.useEffect(() => {
    if (!active || !appId) return
    const controller = new AbortController()
    databaseBridgeFetch(getToken, appId, "schema", { signal: controller.signal })
      .then(async (response) => {
        const body = (await response.json().catch(() => undefined)) as
          | (Partial<AppSchema> & { error?: string; detail?: string })
          | undefined
        if (!response.ok || !body?.tables || !body.dialect) {
          setState({ status: "error", message: body?.error ?? body?.detail ?? "The database could not be read." })
          return
        }
        setState({
          status: "ready",
          schema: {
            tables: body.tables,
            dialect: body.dialect,
            canPreviewRows: Boolean(body.canPreviewRows),
          },
        })
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        console.warn("Database schema failed", error)
        setState({ status: "error", message: "The database could not be read." })
      })
    return () => controller.abort()
  }, [active, appId, getToken])

  return state
}
