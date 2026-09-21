import {
  Activity,
  Boxes,
  Code,
  Database,
  History,
  LayoutGrid,
  Link2,
  Plug,
  Snowflake,
  SquareArrowOutUpRight,
  Table,
  TerminalSquare,
  User,
  UserRound,
  type LucideIcon,
} from "lucide-react"

/**
 * Content for the dock panels. The Account panel's Profile tab is wired to a
 * real component (see `content`); everything below it is still mock data with
 * no field bound to a backend.
 */

export type PanelField = {
  id: string
  label: string
  description?: string
  kind: "text" | "email" | "password" | "readonly" | "switch"
  value?: string
  placeholder?: string
  checked?: boolean
}

export type PanelRow = {
  id: string
  title: string
  meta: string
  badge?: string
}

export type PanelGroup =
  | {
      kind: "fields"
      title: string
      description?: string
      fields: PanelField[]
      action?: string
    }
  | {
      kind: "rows"
      title: string
      description?: string
      rows: PanelRow[]
    }
  | {
      kind: "danger"
      title: string
      description: string
      confirm: string
      placeholder: string
      action: string
    }

export type PanelTab = {
  id: string
  label: string
  icon: LucideIcon
  groups: PanelGroup[]
  /**
   * Opts the tab out of the `groups` renderer and into a real, wired component.
   * Kept as a key rather than a component reference so this stays a data module.
   */
  content?: "profile" | "apps"
}

export type PanelSection = {
  id: string
  label: string
  tabs: PanelTab[]
}

export type DockPanel = {
  id: string
  label: string
  icon: LucideIcon
  title: string
  sections: PanelSection[]
}

/**
 * What a dock trigger asks the popover to show. `tabId` opens the panel on a
 * specific tab instead of its first one; the app tile uses it to land on Apps.
 */
export type DockTarget = { panelId: string; tabId?: string }

export const DOCK_PANELS: readonly DockPanel[] = [
  {
    id: "account",
    label: "Account",
    icon: User,
    title: "Account",
    sections: [
      {
        id: "account",
        label: "Account settings",
        tabs: [
          {
            id: "profile",
            label: "Profile",
            icon: UserRound,
            content: "profile",
            groups: [],
          },
          {
            id: "apps",
            label: "Apps",
            icon: LayoutGrid,
            content: "apps",
            groups: [],
          },
        ],
      },
    ],
  },
  {
    id: "data",
    label: "Data",
    icon: Database,
    title: "Database: Local",
    sections: [
      {
        id: "database",
        label: "Database",
        tabs: [
          {
            id: "connection",
            label: "Connection",
            icon: Database,
            groups: [
              {
                kind: "fields",
                title: "Connection",
                description: "Where this workspace reads and writes.",
                fields: [
                  {
                    id: "db-host",
                    label: "Host",
                    kind: "readonly",
                    value: "127.0.0.1:5432",
                  },
                  {
                    id: "db-name",
                    label: "Database",
                    kind: "readonly",
                    value: "personalassistant",
                  },
                  {
                    id: "db-ssl",
                    label: "Require SSL",
                    kind: "switch",
                    checked: true,
                  },
                ],
                action: "Test connection",
              },
            ],
          },
          {
            id: "tables",
            label: "Tables",
            icon: Table,
            groups: [
              {
                kind: "rows",
                title: "Tables",
                description: "16 tables in the public schema.",
                rows: [
                  { id: "t1", title: "agent_file", meta: "301 rows" },
                  { id: "t2", title: "chat_session", meta: "87 rows" },
                  { id: "t3", title: "heartbeat_run", meta: "794 rows" },
                  { id: "t4", title: "messages", meta: "991 rows" },
                  { id: "t5", title: "skill", meta: "326 rows" },
                  { id: "t6", title: "users", meta: "65 rows" },
                ],
              },
            ],
          },
          {
            id: "queries",
            label: "Queries",
            icon: TerminalSquare,
            groups: [
              {
                kind: "rows",
                title: "Recent queries",
                rows: [
                  {
                    id: "q1",
                    title: "select * from messages order by id desc",
                    meta: "12ms",
                    badge: "OK",
                  },
                  {
                    id: "q2",
                    title: "select count(*) from agent_file",
                    meta: "4ms",
                    badge: "OK",
                  },
                  {
                    id: "q3",
                    title: "update users set plan = 'team'",
                    meta: "Failed — permission denied",
                    badge: "Error",
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: "integrations",
    label: "Integrations",
    icon: Snowflake,
    title: "Integrations",
    sections: [
      {
        id: "integrations",
        label: "Integrations",
        tabs: [
          {
            id: "connected",
            label: "Connected",
            icon: Plug,
            groups: [
              {
                kind: "rows",
                title: "Connected services",
                rows: [
                  { id: "i1", title: "Snowflake", meta: "Synced 4m ago", badge: "Active" },
                  { id: "i2", title: "Linear", meta: "Synced 1h ago", badge: "Active" },
                  { id: "i3", title: "Slack", meta: "Token expired", badge: "Error" },
                ],
              },
            ],
          },
          {
            id: "available",
            label: "Available",
            icon: Boxes,
            groups: [
              {
                kind: "rows",
                title: "Available",
                description: "Connect a service to sync it into this workspace.",
                rows: [
                  { id: "a1", title: "GitHub", meta: "Repositories and pull requests" },
                  { id: "a2", title: "Notion", meta: "Pages and databases" },
                  { id: "a3", title: "Stripe", meta: "Customers and invoices" },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: "history",
    label: "History",
    icon: History,
    title: "History",
    sections: [
      {
        id: "history",
        label: "History",
        tabs: [
          {
            id: "versions",
            label: "Versions",
            icon: History,
            groups: [
              {
                kind: "rows",
                title: "Versions",
                description: "Restore any earlier state of this workspace.",
                rows: [
                  { id: "v1", title: "Current", meta: "Edited 2m ago", badge: "Live" },
                  { id: "v2", title: "Draft to legal", meta: "Yesterday, 4:12pm" },
                  { id: "v3", title: "Pre-migration", meta: "3 Sep, 9:40am" },
                ],
              },
            ],
          },
          {
            id: "activity",
            label: "Activity",
            icon: Activity,
            groups: [
              {
                kind: "rows",
                title: "Activity",
                rows: [
                  { id: "e1", title: "morgan deployed to production", meta: "2m ago" },
                  { id: "e2", title: "dev updated 4 records", meta: "18m ago" },
                  { id: "e3", title: "Scheduled backup completed", meta: "1h ago" },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: "share",
    label: "Share",
    icon: SquareArrowOutUpRight,
    title: "Share",
    sections: [
      {
        id: "share",
        label: "Share",
        tabs: [
          {
            id: "link",
            label: "Link",
            icon: Link2,
            groups: [
              {
                kind: "fields",
                title: "Public link",
                description: "Anyone with the link can view this workspace.",
                fields: [
                  {
                    id: "share-url",
                    label: "URL",
                    kind: "readonly",
                    value: "https://portmento.ai/s/9f2ac41",
                  },
                  {
                    id: "share-public",
                    label: "Link sharing",
                    kind: "switch",
                    checked: true,
                  },
                  {
                    id: "share-password",
                    label: "Password",
                    kind: "password",
                    description: "Optional. Leave blank for no password.",
                    placeholder: "••••••••",
                  },
                ],
                action: "Copy link",
              },
            ],
          },
          {
            id: "embed",
            label: "Embed",
            icon: Code,
            groups: [
              {
                kind: "fields",
                title: "Embed",
                description: "Drop this into any page to embed the workspace.",
                fields: [
                  {
                    id: "embed-code",
                    label: "Snippet",
                    kind: "readonly",
                    value: '<iframe src="https://portmento.ai/s/9f2ac41">',
                  },
                  {
                    id: "embed-chrome",
                    label: "Show toolbar",
                    kind: "switch",
                    checked: true,
                  },
                ],
                action: "Copy snippet",
              },
            ],
          },
        ],
      },
    ],
  },
]

export const DOCK_PANEL_MAP = new Map(
  DOCK_PANELS.map((panel) => [panel.id, panel])
)

/** First tab of the first section — the default selection for a panel. */
export function firstTabId(panel: DockPanel): string {
  return panel.sections[0]?.tabs[0]?.id ?? ""
}

export function allTabs(panel: DockPanel): PanelTab[] {
  return panel.sections.flatMap((section) => section.tabs)
}
