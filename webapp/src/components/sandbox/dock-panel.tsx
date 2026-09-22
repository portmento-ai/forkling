"use client"

import * as React from "react"
import { Table as TableIcon, X } from "lucide-react"

import {
  allTabs,
  firstTabId,
  type DockPanel,
  type PanelField,
  type PanelGroup,
  type PanelTab,
} from "@/components/sandbox/dock-panels"
import { RAIL, RAIL_ITEM, RAIL_LABEL } from "@/components/nav-rail"
import { AppsSettings } from "@/components/sandbox/apps-settings"
import {
  DatabaseOverview,
  DatabaseTable,
} from "@/components/sandbox/database-settings"
import { IntegrationsSettings } from "@/components/sandbox/integrations-settings"
import { ProfileSettings } from "@/components/sandbox/profile-settings"
import { ShareSettings } from "@/components/sandbox/share-settings"
import { useAppSchema, type AppSchemaState } from "@/lib/use-app-schema"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { PopoverClose } from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

/**
 * Namespaced so a table called `overview` cannot collide with a static tab.
 */
function tableTabId(name: string) {
  return `table:${name}`
}

/**
 * One dock panel: a vertical `Tabs` rail on the left for the sub-menu, the
 * selected tab's content on the right. A tab with `content` set renders a real,
 * wired component; the rest are still placeholders with uncontrolled inputs.
 *
 * A section marked `dynamic` has no tabs of its own — its rail items come from
 * the app's live database schema, fetched here because the rail and the content
 * both need it.
 */
export function DockPanel({
  panel,
  initialTab,
  appId,
  appName,
}: {
  panel: DockPanel
  /** Opens on this tab instead of the panel's first one. */
  initialTab?: string
  appId?: string
  appName?: string
}) {
  const [tab, setTab] = React.useState(() => initialTab ?? firstTabId(panel))
  const schema = useAppSchema(
    panel.sections.some((section) => section.dynamic === "tables")
  )
  const tables = schema.status === "ready" ? schema.schema.tables : []

  // A different trigger opened the panel: reset to the tab it asked for. Keyed
  // on the target rather than the panel id, so the same panel reopened at a
  // different tab still resets.
  const target = `${panel.id}:${initialTab ?? ""}`
  const [syncedTarget, setSyncedTarget] = React.useState(target)
  if (target !== syncedTarget) {
    setSyncedTarget(target)
    setTab(initialTab ?? firstTabId(panel))
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 px-5 py-4">
        <panel.icon className="size-6 shrink-0" strokeWidth={1.75} />
        <h2 className="font-heading text-lg font-medium">{panel.title}</h2>
        <PopoverClose
          aria-label="Close panel"
          render={
            <Button variant="ghost" size="icon-sm" className="ml-auto rounded-full" />
          }
        >
          <X />
        </PopoverClose>
      </header>

      <Separator />

      <Tabs
        orientation="vertical"
        value={tab}
        onValueChange={(value) => setTab(value as string)}
        className="min-h-0 flex-1 gap-0"
      >
        {/* `h-full` must stay variant-prefixed here: `tabsListVariants` sets
            `group-data-vertical/tabs:h-fit`, which outranks an unprefixed
            `h-full` on specificity and would shrink the rail to its items. */}
        <TabsList
          variant="line"
          className={cn(RAIL, "group-data-vertical/tabs:h-full")}
        >
          {panel.sections.map((section, index) => (
            <React.Fragment key={section.id}>
              {/* Not focusable, so it sits between tabs without joining the
                  list's roving focus order. */}
              <div
                aria-hidden
                className={cn(RAIL_LABEL, index === 0 ? "pt-1" : "pt-4")}
              >
                {section.label}
              </div>
              {section.tabs.map((item) => (
                <TabsTrigger
                  key={item.id}
                  value={item.id}
                  className={RAIL_ITEM}
                >
                  <item.icon />
                  {item.label}
                </TabsTrigger>
              ))}
              {section.dynamic === "tables" && (
                <TableRailItems state={schema} />
              )}
            </React.Fragment>
          ))}
        </TabsList>

        {allTabs(panel).map((item) => (
          // `min-w-0` lets the panel shrink to the rail's leftovers. Without it
          // a flex item's automatic minimum size is its content's min-content
          // width, so one wide table would push every card out with it.
          <TabsContent
            key={item.id}
            value={item.id}
            className="h-full min-h-0 min-w-0"
          >
            <ScrollArea className="h-full">
              <div className="flex flex-col gap-4 p-5">
                {item.content ? (
                  <TabContent content={item.content} schema={schema} appId={appId} appName={appName} />
                ) : (
                  item.groups.map((group, index) => (
                    <PanelGroupCard key={index} group={group} />
                  ))
                )}
              </div>
            </ScrollArea>
          </TabsContent>
        ))}

        {/* Base UI leaves an unselected panel unmounted, so a table only fetches
            its rows once the user picks it. */}
        {tables.map((table) => (
          <TabsContent
            key={table.name}
            value={tableTabId(table.name)}
            className="h-full min-h-0 min-w-0"
          >
            <ScrollArea className="h-full">
              <div className="flex flex-col gap-4 p-5">
                <DatabaseTable
                  table={table}
                  canPreviewRows={
                    schema.status === "ready" && schema.schema.canPreviewRows
                  }
                />
              </div>
            </ScrollArea>
          </TabsContent>
        ))}
      </Tabs>
    </div>
  )
}

/** The rail items for a `dynamic: "tables"` section, and its waiting states. */
function TableRailItems({ state }: { state: AppSchemaState }) {
  if (state.status === "loading") {
    return (
      <>
        {[0, 1, 2].map((index) => (
          <div key={index} aria-hidden className="flex h-8 items-center px-2">
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </>
    )
  }

  if (state.status !== "ready") {
    return <RailNote>Unavailable</RailNote>
  }

  if (!state.schema.tables.length) {
    return <RailNote>No tables yet</RailNote>
  }

  return (
    <>
      {state.schema.tables.map((table) => (
        <TabsTrigger
          key={table.name}
          value={tableTabId(table.name)}
          className={cn(RAIL_ITEM, "font-mono")}
        >
          <TableIcon />
          {/* `min-w-0` lets the truncation take effect inside the flex row;
              a long table name would otherwise push past the rail. */}
          <span className="min-w-0 truncate">{table.name}</span>
        </TabsTrigger>
      ))}
    </>
  )
}

/**
 * A stand-in where rail items would be. `aria-hidden`, like the section labels
 * above it, so nothing that is not a tab joins the tab list — the Overview tab
 * states the same thing in prose.
 */
function RailNote({ children }: { children: React.ReactNode }) {
  return (
    <p aria-hidden className="flex h-8 items-center px-2 text-xs text-muted-foreground">
      {children}
    </p>
  )
}

/** A tab that opted out of the placeholder `groups` renderer. */
function TabContent({
  content,
  schema,
  appId,
  appName,
}: {
  content: NonNullable<PanelTab["content"]>
  schema: AppSchemaState
  appId?: string
  appName?: string
}) {
  switch (content) {
    case "profile":
      return <ProfileSettings />
    case "apps":
      return <AppsSettings />
    case "integrations":
      return <IntegrationsSettings />
    case "database-overview":
      return <DatabaseOverview state={schema} />
    case "share":
      return appId && appName ? <ShareSettings appId={appId} appName={appName} /> : null
  }
}

function PanelGroupCard({ group }: { group: PanelGroup }) {
  if (group.kind === "rows") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{group.title}</CardTitle>
          {group.description ? (
            <CardDescription>{group.description}</CardDescription>
          ) : null}
        </CardHeader>
        <CardContent className="flex flex-col">
          {group.rows.map((row, index) => (
            <React.Fragment key={row.id}>
              {index > 0 ? <Separator /> : null}
              <div className="flex items-center justify-between gap-3 py-2.5">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate font-mono text-xs">
                    {row.title}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {row.meta}
                  </span>
                </div>
                {row.badge ? (
                  <Badge
                    variant={row.badge === "Error" ? "destructive" : "secondary"}
                    className="shrink-0"
                  >
                    {row.badge}
                  </Badge>
                ) : null}
              </div>
            </React.Fragment>
          ))}
        </CardContent>
      </Card>
    )
  }

  if (group.kind === "danger") {
    return (
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="text-destructive">{group.title}</CardTitle>
          <CardDescription>{group.description}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">
            To confirm, type your email address:{" "}
            <span className="font-medium text-foreground">{group.confirm}</span>
          </p>
          <Input
            type="email"
            placeholder={group.placeholder}
            aria-label="Confirm email address"
          />
        </CardContent>
        <CardFooter>
          <Button variant="destructive">{group.action}</Button>
        </CardFooter>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{group.title}</CardTitle>
        {group.description ? (
          <CardDescription>{group.description}</CardDescription>
        ) : null}
      </CardHeader>
      <CardContent>
        <FieldGroup>
          {group.fields.map((field) => (
            <PanelFieldRow key={field.id} field={field} />
          ))}
        </FieldGroup>
      </CardContent>
      {group.action ? (
        <CardFooter>
          <Button variant="secondary">{group.action}</Button>
        </CardFooter>
      ) : null}
    </Card>
  )
}

function PanelFieldRow({ field }: { field: PanelField }) {
  if (field.kind === "switch") {
    return (
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor={field.id}>{field.label}</FieldLabel>
          {field.description ? (
            <FieldDescription>{field.description}</FieldDescription>
          ) : null}
        </FieldContent>
        <Switch id={field.id} defaultChecked={field.checked} />
      </Field>
    )
  }

  if (field.kind === "readonly") {
    return (
      <Field>
        <FieldLabel htmlFor={field.id}>{field.label}</FieldLabel>
        <Input
          id={field.id}
          readOnly
          defaultValue={field.value}
          className="font-mono text-muted-foreground"
        />
        {field.description ? (
          <FieldDescription>{field.description}</FieldDescription>
        ) : null}
      </Field>
    )
  }

  return (
    <Field>
      <FieldLabel htmlFor={field.id}>{field.label}</FieldLabel>
      <Input
        id={field.id}
        type={field.kind}
        defaultValue={field.value}
        placeholder={field.placeholder}
      />
      {field.description ? (
        <FieldDescription>{field.description}</FieldDescription>
      ) : null}
    </Field>
  )
}
