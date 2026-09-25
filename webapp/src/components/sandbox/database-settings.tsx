"use client"

import * as React from "react"
import { useAuth } from "@clerk/nextjs"
import { useParams } from "next/navigation"
import { databaseBridgeFetch } from "@/lib/database-bridge"
import { Database, Lock, TriangleAlert } from "lucide-react"

import type { AppDatabaseDialect, SchemaTable } from "@/lib/database-schema"
import type { AppSchemaState } from "@/lib/use-app-schema"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

/** Enough to show the shape of the data; matches the rows endpoint's limit. */
const PREVIEW_ROWS = 5

const DIALECT: Record<AppDatabaseDialect, { name: string; scope: string }> = {
  sqlite: { name: "SQLite", scope: "Private to you — nobody else can read these tables." },
  postgres: { name: "PostgreSQL", scope: "Shared with everyone using this app." },
}

/** The line shown wherever rows are withheld, so it reads the same each time. */
const ROWS_WITHHELD = "Only the app owner can preview rows on a shared app."

/**
 * The Database panel's landing tab: what kind of database this app has and how
 * much is in it. Also carries the panel's loading, error and empty states, so
 * the rail beside it can stay quiet.
 */
export function DatabaseOverview({ state }: { state: AppSchemaState }) {
  if (state.status === "unavailable") {
    return (
      <OverviewCard>
        <Empty className="py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Database />
            </EmptyMedia>
            <EmptyDescription>Open an app to browse its database.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </OverviewCard>
    )
  }

  if (state.status === "loading") {
    return (
      <OverviewCard>
        <div className="flex flex-col gap-3">
          <Skeleton className="h-3.5 w-2/5" />
          <Skeleton className="h-3.5 w-1/4" />
        </div>
      </OverviewCard>
    )
  }

  if (state.status === "error") {
    return (
      <OverviewCard>
        <Empty className="py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TriangleAlert />
            </EmptyMedia>
            <EmptyTitle>Database unavailable</EmptyTitle>
            <EmptyDescription>{state.message}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </OverviewCard>
    )
  }

  const { tables, dialect, canPreviewRows } = state.schema
  const engine = DIALECT[dialect]

  return (
    <OverviewCard>
      <div className="flex flex-col">
        <Detail label="Engine" value={engine.name} note={engine.scope} />
        <Separator />
        <Detail
          label="Tables"
          value={tables.length === 1 ? "1 table" : `${tables.length} tables`}
          note={tables.length ? "Pick one from the list to see its columns." : "Nothing here yet — this app has not created any."}
        />
        {!canPreviewRows && (
          <>
            <Separator />
            <Detail label="Rows" value="Hidden" note={ROWS_WITHHELD} />
          </>
        )}
      </div>
    </OverviewCard>
  )
}

function OverviewCard({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Overview</CardTitle>
        <CardDescription>The database this app reads and writes.</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

function Detail({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2.5">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-xs font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{note}</span>
      </span>
      <span className="shrink-0 text-xs">{value}</span>
    </div>
  )
}

/**
 * One table: its columns, and a glimpse of what is in it.
 *
 * The columns arrive with the schema, so structure renders immediately; the
 * rows are fetched on mount, which only happens when this tab is selected
 * because Base UI leaves unselected panels unmounted.
 */
export function DatabaseTable({
  table,
  canPreviewRows,
}: {
  table: SchemaTable
  canPreviewRows: boolean
}) {
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="font-mono">{table.name}</CardTitle>
          <CardDescription>
            {table.columns.length === 1 ? "1 column" : `${table.columns.length} columns`}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col">
          {table.columns.map((column, index) => (
            <React.Fragment key={column.name}>
              {index > 0 && <Separator />}
              <div className="flex items-center justify-between gap-3 py-2.5">
                <span className="truncate font-mono text-xs" title={column.name}>
                  {column.name}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {column.primaryKey && <Badge variant="secondary">Primary key</Badge>}
                  {column.notNull && !column.primaryKey && <Badge variant="outline">Required</Badge>}
                  <span className="font-mono text-xs text-muted-foreground">
                    {column.type || "—"}
                  </span>
                </span>
              </div>
            </React.Fragment>
          ))}
        </CardContent>
      </Card>

      <RowPreview table={table} canPreviewRows={canPreviewRows} />
    </>
  )
}

type RowState =
  | { status: "loading" }
  | { status: "ready"; rows: Record<string, unknown>[] }
  | { status: "error"; message: string }

function RowPreview({ table, canPreviewRows }: { table: SchemaTable; canPreviewRows: boolean }) {
  const { getToken } = useAuth()
  const params = useParams<{ appId?: string }>()
  const appId = params?.appId
  const [state, setState] = React.useState<RowState>({ status: "loading" })

  // Back to loading when the table changes. Done in render rather than an
  // effect so one table's rows never paint under another's heading.
  const [syncedTable, setSyncedTable] = React.useState(table.name)
  if (table.name !== syncedTable) {
    setSyncedTable(table.name)
    setState({ status: "loading" })
  }

  React.useEffect(() => {
    if (!appId || !canPreviewRows) return
    const controller = new AbortController()
    databaseBridgeFetch(getToken, appId, `rows?table=${encodeURIComponent(table.name)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => undefined)) as
          | { rows?: Record<string, unknown>[]; error?: string; detail?: string }
          | undefined
        if (!response.ok || !body?.rows) {
          setState({ status: "error", message: body?.error ?? body?.detail ?? "These rows could not be read." })
          return
        }
        setState({ status: "ready", rows: body.rows })
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        console.warn("Database rows failed", error)
        setState({ status: "error", message: "These rows could not be read." })
      })
    return () => controller.abort()
  }, [appId, canPreviewRows, getToken, table.name])

  if (!canPreviewRows) {
    return (
      <RowCard>
        <Empty className="py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Lock />
            </EmptyMedia>
            <EmptyDescription>{ROWS_WITHHELD}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </RowCard>
    )
  }

  if (state.status === "loading") {
    return (
      <RowCard>
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-4 w-full" />
          ))}
        </div>
      </RowCard>
    )
  }

  if (state.status === "error") {
    return (
      <RowCard>
        <Empty className="py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TriangleAlert />
            </EmptyMedia>
            <EmptyDescription>{state.message}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </RowCard>
    )
  }

  if (!state.rows.length) {
    return (
      <RowCard>
        <Empty className="py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Database />
            </EmptyMedia>
            <EmptyDescription>This table is empty.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </RowCard>
    )
  }

  return (
    <RowCard>
      {/* Columns come from the schema rather than the first row's keys, so the
          order matches the card above and a null-heavy row cannot drop one. */}
      <Table>
        <TableHeader>
          <TableRow>
            {table.columns.map((column) => (
              <TableHead key={column.name} className={cn(CELL, "h-8 font-medium")}>
                {column.name}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {state.rows.map((row, index) => (
            <TableRow key={index}>
              {table.columns.map((column) => (
                <Cell key={column.name} value={row[column.name]} />
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </RowCard>
  )
}

/**
 * Narrow gutters and a capped width, so a table of a dozen short columns fits
 * the panel outright instead of scrolling for no reason.
 */
const CELL = "px-2 py-1.5 font-mono"

/**
 * The scrollbar for a table too wide to fit. macOS hides overlay scrollbars
 * until you scroll, which reads as a table that is simply cut off — so this
 * asks for a slim, always-drawn one. The container belongs to the `Table`
 * primitive, hence the slot selector.
 */
const TABLE_SCROLL = cn(
  "[&_[data-slot=table-container]]:[scrollbar-width:thin]",
  "[&_[data-slot=table-container]]:[scrollbar-color:var(--color-border)_transparent]",
  "[&_[data-slot=table-container]::-webkit-scrollbar]:h-1.5",
  "[&_[data-slot=table-container]::-webkit-scrollbar-track]:bg-transparent",
  "[&_[data-slot=table-container]::-webkit-scrollbar-thumb]:rounded-full",
  "[&_[data-slot=table-container]::-webkit-scrollbar-thumb]:bg-border"
)

function RowCard({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Rows</CardTitle>
        <CardDescription>The first {PREVIEW_ROWS} rows, as stored.</CardDescription>
      </CardHeader>
      {/* `Table` brings its own `overflow-x-auto` wrapper, so a wide table
          scrolls inside the card's padding rather than blowing the panel out. */}
      <CardContent className={TABLE_SCROLL}>{children}</CardContent>
    </Card>
  )
}

/** A value as text: `null` reads as null, anything structured as its JSON. */
function Cell({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return <TableCell className={cn(CELL, "text-muted-foreground italic")}>null</TableCell>
  }
  const text =
    typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : JSON.stringify(value)
  return (
    <TableCell className={cn(CELL, "max-w-32 truncate")} title={text}>
      {text}
    </TableCell>
  )
}
