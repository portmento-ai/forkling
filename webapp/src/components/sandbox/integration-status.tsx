"use client"

import { Badge } from "@/components/ui/badge"

/** The row shapes served by the integration endpoints. Mirrored from
 * `lib/server/integrations`, restated here so these client modules do not reach
 * into `lib/server`. */
export type IntegrationAccount = { connection_id: string; name: string }

export type IntegrationStatus = "not_connected" | "connected" | "approved" | "revoked"

export type AppIntegration = {
  provider: string
  name: string
  available: boolean
  status: IntegrationStatus
  last_requested_at?: string
  status_changed_at?: string
  approved_connection_id?: string
  approved_connection_name?: string
  connections: IntegrationAccount[]
}

export type AccountIntegrationApp = {
  app_id: string
  app_name: string
  status: IntegrationStatus
  approved_connection_id?: string
  approved_connection_name?: string
}

export type AccountIntegration = {
  provider: string
  name: string
  available: boolean
  connections: IntegrationAccount[]
  apps: AccountIntegrationApp[]
}

/** `6 Jul 2026`. Built once; this runs for every row. */
const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
})

export function formatDate(iso: string | undefined) {
  if (!iso) return ""
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? "" : DATE_FORMAT.format(date)
}

const STATUS: Record<IntegrationStatus, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  approved: { label: "Approved", variant: "default" },
  connected: { label: "Not approved", variant: "secondary" },
  not_connected: { label: "Not connected", variant: "outline" },
  revoked: { label: "Revoked", variant: "destructive" },
}

export function statusLabel(status: IntegrationStatus) {
  return STATUS[status].label
}

export function StatusBadge({ status }: { status: IntegrationStatus }) {
  const { label, variant } = STATUS[status]
  return <Badge variant={variant}>{label}</Badge>
}

/**
 * The line under an integration's name. An app that has asked recently reads as
 * in use; an approval reads as a decision the user made and can change.
 */
export function integrationMeta(integration: AppIntegration) {
  if (integration.status === "approved" && integration.approved_connection_name) {
    return `Using ${integration.approved_connection_name}`
  }
  if (integration.status === "revoked") {
    const on = formatDate(integration.status_changed_at)
    return on ? `Revoked ${on}` : "Revoked"
  }
  const requested = formatDate(integration.last_requested_at)
  return requested ? `Requested ${requested}` : "Used by this app"
}
