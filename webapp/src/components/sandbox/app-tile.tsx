import { cn } from "@/lib/utils"

/**
 * The artwork for one app, shared by the Apps grid and the dock so both pick up
 * real icons in one edit. Placeholder until apps carry their own icon.
 *
 * Size, radius and state treatment stay with the caller: the grid sizes tiles
 * from its own columns, the dock pins one to the control row's height.
 */
export function AppTileArt({ className }: { className?: string }) {
  return (
    <span
      className={cn("block bg-foreground ring-1 ring-foreground/10", className)}
    />
  )
}
