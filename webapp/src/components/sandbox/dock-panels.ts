import {
  Activity,
  Code,
  Database,
  History,
  LayoutGrid,
  Link2,
  Plug,
  SquareArrowOutUpRight,
  User,
  UserRound,
  type LucideIcon,
} from "lucide-react"

/**
 * Content for the dock panels. The Account panel's Profile and Apps tabs and the
 * Data and Integrations panels are wired to real components (see `content` and
 * `dynamic`); the History and Share panels are still mock data with no field
 * bound to a backend.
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
  content?: "profile" | "apps" | "integrations" | "database-overview" | "share"
}

export type PanelSection = {
  id: string
  label: string
  tabs: PanelTab[]
  /**
   * Fills the section from the app's live database schema instead of `tabs`,
   * which stays empty. `dock-panel` fetches the schema and renders one rail item
   * per table; this module has no way to know what they are.
   */
  dynamic?: "tables"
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
    title: "Database",
    sections: [
      {
        id: "database",
        label: "Database",
        tabs: [
          {
            id: "overview",
            label: "Overview",
            icon: Database,
            content: "database-overview",
            groups: [],
          },
        ],
      },
      // No tabs of its own: the rail items are this app's tables, which only the
      // server knows. See `dynamic` above.
      {
        id: "tables",
        label: "Tables",
        tabs: [],
        dynamic: "tables",
      },
    ],
  },
  {
    id: "integrations",
    label: "Integrations",
    icon: Plug,
    title: "Integrations",
    sections: [
      {
        id: "integrations",
        label: "Integrations",
        tabs: [
          {
            id: "used",
            label: "This app",
            icon: Plug,
            groups: [],
            content: "integrations",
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
            content: "share",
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
