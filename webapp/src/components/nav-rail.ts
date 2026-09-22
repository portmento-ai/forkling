import { cn } from "@/lib/utils"

/**
 * The vertical navigation rail, shared by the dock's panel sub-menu
 * (`sandbox/dock-panel.tsx`) and the account area's side menu
 * (`account/account-sidebar.tsx`).
 *
 * The two rails cannot share a component: the dock's items are Base UI
 * `TabsTrigger`s that swap panels in place, while the account's items are links
 * that navigate between routes. They share these class strings instead, so the
 * look is defined once and neither copy can drift.
 *
 * `RAIL_ITEM` is a complete standalone look rather than a set of overrides, so a
 * plain `<a>` needs nothing else. On a `TabsTrigger` it simply supersedes the
 * conflicting parts of `tabsListVariants` (height, flex, radius, padding,
 * alignment) exactly as the dock's inline overrides used to.
 */
export const RAIL = cn(
  "flex h-full w-56 shrink-0 flex-col items-stretch justify-start gap-0 overflow-y-auto",
  "border-r border-border bg-transparent p-3"
)

/** Groups items under a heading. Pair with `pt-1` first, `pt-4` thereafter. */
export const RAIL_LABEL =
  "px-2 pb-1 text-[10px] font-medium tracking-wider text-muted-foreground uppercase"

export const RAIL_ITEM = cn(
  "relative flex h-8 w-full flex-none items-center justify-start gap-2 rounded-md",
  "border border-transparent px-2 text-xs font-medium whitespace-nowrap transition-all",
  "text-foreground/60 hover:text-foreground dark:text-muted-foreground dark:hover:text-foreground",
  "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring",
  "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  // The active marker is a bar on the rail's border side. Driven by
  // `data-active` for tabs and `aria-current` for links, so one string covers
  // both without either consumer restating it.
  "after:absolute after:inset-y-0 after:-right-1 after:w-0.5 after:bg-foreground after:opacity-0 after:transition-opacity",
  "data-active:text-foreground data-active:after:opacity-100 dark:data-active:text-foreground",
  "aria-[current=page]:text-foreground aria-[current=page]:after:opacity-100 dark:aria-[current=page]:text-foreground"
)
