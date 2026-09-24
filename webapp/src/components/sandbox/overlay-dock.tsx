"use client";

import * as React from "react";
import Image from "next/image";

import { AppTileArt } from "@/components/sandbox/app-tile";
import { Pencil } from "lucide-react";
import { ForkAppPanel } from "@/components/sandbox/fork-app-panel";
import { DockPanel } from "@/components/sandbox/dock-panel";
import {
  DEFAULT_DOCK_ANIMATION,
  dockAnimationStyle,
  type DockAnimation,
} from "@/components/sandbox/dock-animation";
import {
  DOCK_PANELS,
  DOCK_PANEL_MAP,
  type DockPanel as DockPanelData,
  type DockTarget,
} from "@/components/sandbox/dock-panels";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  createPopoverHandle,
} from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

/**
 * The panel stays opaque enough to read forms over any app, but borrows the
 * dock's glass rim so the two still read as one family.
 */
const PANEL_SURFACE = "bg-background/70 glass-rim backdrop-blur-xl";

/** Black-on-glass states for the controls in the dock. */
const GLASS_BUTTON =
  "rounded-full text-black hover:bg-black/10 hover:text-black data-[popup-open]:bg-black/15";

/** Timing is supplied as custom properties so it stays tunable at runtime. */
const EASE = "ease-[var(--dock-ease)]";

/**
 * Shared timing for everything that grows with the dock, so the resting circle
 * swells and unrolls into the bar as one motion rather than parts arriving at
 * different speeds. Pair with a `transition-[...]` naming the properties.
 */
const GROW = `duration-[var(--dock-close-duration)] ${EASE} group-data-[expanded=true]/dock:duration-[var(--dock-open-duration)] motion-reduce:transition-none`;

/**
 * Staggers one control into view behind the opening track, so the row assembles
 * left to right instead of being revealed as a finished block by the clip edge.
 *
 * The delay is applied only in the expanded direction, so closing collapses
 * everything at once rather than unwinding in reverse.
 */
function DockReveal({
  index,
  children,
}: {
  index: number;
  children: React.ReactNode;
}) {
  return (
    <span
      style={{ "--reveal-index": index } as React.CSSProperties}
      className={`inline-flex -translate-x-[var(--dock-shift)] items-center opacity-0 transition-[opacity,transform] duration-[var(--dock-reveal-duration)] ${EASE} group-data-[expanded=true]/dock:translate-x-0 group-data-[expanded=true]/dock:opacity-100 group-data-[expanded=true]/dock:[transition-delay:calc(var(--dock-stagger)*var(--reveal-index))] motion-reduce:transition-none`}
    >
      {children}
    </span>
  );
}

type DockHandle = ReturnType<typeof createPopoverHandle<DockTarget>>

/** One panel trigger. Shared by the tool group and the account button. */
function PanelTrigger({
  panel,
  handle,
  expanded,
}: {
  panel: DockPanelData
  handle: DockHandle
  expanded: boolean
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <PopoverTrigger<DockTarget>
            handle={handle}
            payload={{ panelId: panel.id }}
            tabIndex={expanded ? undefined : -1}
            render={
              <Button
                variant="ghost"
                size="icon-lg"
                aria-label={panel.label}
                className={GLASS_BUTTON}
              />
            }
          />
        }
      >
        <panel.icon className="size-5" />
      </TooltipTrigger>
      <TooltipContent side="top">{panel.label}</TooltipContent>
    </Tooltip>
  )
}

/** The account panel sits apart from the tools, so it is fenced off by name. */
const ACCOUNT_PANEL = "account"

export function OverlayDock({
  label = "My App",
  appId,
  canShare = false,
  animation = DEFAULT_DOCK_ANIMATION,
  forceExpanded = false,
}: {
  label?: string;
  appId?: string;
  canShare?: boolean;
  animation?: DockAnimation;
  /** Pins the dock open, for inspecting a state without holding the pointer. */
  forceExpanded?: boolean;
}) {
  // One handle wires every trigger to a single shared popup.
  // Deliberately no `Popover.Viewport`: it absolutely positions the popup so it
  // can size itself to each content, which collapses the positioner to 0x0 and
  // breaks `align` and collision avoidance. Every panel here is one fixed size,
  // so there is no size transition to animate anyway.
  const [handle] = React.useState(() => createPopoverHandle<DockTarget>());
  // The panel anchors to the dock, not to whichever icon was clicked, so it
  // stays put instead of jumping between triggers.
  const dockRef = React.useRef<HTMLDivElement>(null);

  // The tools sit in the middle of the row; account is pulled out to the right,
  // next to the mark.
  const tools = DOCK_PANELS.filter((panel) => panel.id !== ACCOUNT_PANEL && (canShare || panel.id !== "share"))
  const account = DOCK_PANEL_MAP.get(ACCOUNT_PANEL)

  const [hovered, setHovered] = React.useState(false);
  const [panelOpen, setPanelOpen] = React.useState(false);

  // Stay open while a panel is up, otherwise moving the pointer toward the
  // panel would collapse the dock out from under it.
  const expanded = forceExpanded || hovered || panelOpen;

  // Clicking the sandboxed site has to close the panel, and the popover cannot
  // see it happen: a pointer event inside a cross-origin frame never reaches
  // this document. What we do get is focus leaving the page, with the frame as
  // the new `activeElement` — so that is what we watch.
  React.useEffect(() => {
    if (!panelOpen) return;

    function onWindowBlur() {
      // Defer: `activeElement` and `visibilityState` are not settled yet.
      window.setTimeout(() => {
        // A tab or app switch also blurs the window; only a focus move into a
        // frame within this still-visible page means the user clicked the site.
        if (document.visibilityState !== "visible") return;
        if (document.activeElement?.tagName === "IFRAME") {
          handle.close();
        }
      }, 0);
    }

    window.addEventListener("blur", onWindowBlur);
    return () => window.removeEventListener("blur", onWindowBlur);
  }, [panelOpen, handle]);

  // Hold the dock open for a beat after the pointer leaves, so clipping a
  // corner on the way past doesn't collapse it. Re-entering cancels the
  // pending close.
  const closeTimer = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  function onPointerEnter() {
    window.clearTimeout(closeTimer.current);
    setHovered(true);
  }

  function onPointerLeave() {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      setHovered(false);
    }, animation.closeDelay);
  }

  return (
    <>
      <div
        ref={dockRef}
        style={dockAnimationStyle(animation)}
        data-expanded={expanded}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        className={`group/dock glass pointer-events-auto absolute right-4 bottom-4 flex items-center rounded-full outline-0 p-0 transition-[padding] data-[expanded=true]:p-1.5 ${GROW} data-[expanded=true]:duration-[var(--dock-open-duration)]`}
      >
        {/* 0fr -> 1fr sizes to the content with no hardcoded size. Opening is
            slower than closing: a leisurely retreat reads as lag, an unhurried
            arrival reads as considered. The row grows leftward, because the
            container is pinned right and the mark below is its last child.
            Rows collapse too, so the hidden controls — taller than the resting
            mark — don't stretch the circle into an oval. */}
        <div
          className={`grid grid-cols-[0fr] grid-rows-[0fr] transition-[grid-template-columns,grid-template-rows] will-change-[grid-template-columns,grid-template-rows] group-data-[expanded=true]/dock:grid-cols-[1fr] group-data-[expanded=true]/dock:grid-rows-[1fr] ${GROW}`}
        >
          <div className="overflow-hidden">
            <div
              role="toolbar"
              aria-label="App controls"
              aria-hidden={!expanded}
              className="flex items-center gap-1 whitespace-nowrap pr-2"
            >
              <DockReveal index={0}>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <PopoverTrigger<DockTarget>
                        handle={handle}
                        payload={{ panelId: ACCOUNT_PANEL, tabId: "apps" }}
                        tabIndex={expanded ? undefined : -1}
                        render={
                          <Button
                            variant="ghost"
                            className={`h-9 gap-3 px-1.5 pr-3 ${GLASS_BUTTON}`}
                          />
                        }
                      />
                    }
                  >
                    <AppTileArt className="size-7 rounded-full" />
                    <span className="text-sm font-medium">{label}</span>
                  </TooltipTrigger>
                  <TooltipContent side="top">Your apps</TooltipContent>
                </Tooltip>
              </DockReveal>

              {tools.map((panel, index) => (
                <DockReveal key={panel.id} index={index + 1}>
                  <PanelTrigger
                    panel={panel}
                    handle={handle}
                    expanded={expanded}
                  />
                </DockReveal>
              ))}

              {!canShare && appId ? <DockReveal index={tools.length + 1}>
                <Tooltip>
                  <TooltipTrigger
                    render={<PopoverTrigger<DockTarget> handle={handle} payload={{ panelId: "fork" }} render={<Button variant="ghost" size="icon" aria-label="Edit app" className={GLASS_BUTTON} />} />}
                  >
                    <Pencil className="size-4" />
                  </TooltipTrigger>
                  <TooltipContent side="top">Edit app</TooltipContent>
                </Tooltip>
              </DockReveal> : null}

              <DockReveal index={tools.length + 1}>
                <Separator orientation="vertical" className="mx-1 h-6 bg-black/20" />
              </DockReveal>

              {account ? (
                <DockReveal index={tools.length + 2}>
                  <PanelTrigger
                    panel={account}
                    handle={handle}
                    expanded={expanded}
                  />
                </DockReveal>
              ) : null}
            </div>
          </div>
        </div>

        {/* The mark. Last child, so it is what remains when the track above
            collapses to nothing — and the anchor the row opens out from. At
            rest it is the whole dock, a small glass circle; opening, it swells
            to its full size as the padding and the row arrive. The glyph is
            white at rest and inverts to black alongside the controls. */}
        <span
          className={`grid size-8 shrink-0 place-items-center transition-[width,height] group-data-[expanded=true]/dock:size-10 ${GROW}`}
        >
          <Image
            src="/white-icons/F.svg"
            alt=""
            aria-hidden
            width={66}
            height={81}
            unoptimized
            className={`h-4 w-auto scale-75 transition-[scale,filter] group-data-[expanded=true]/dock:scale-100 group-data-[expanded=true]/dock:invert ${GROW}`}
          />
        </span>
      </div>

      <Popover<DockTarget> handle={handle} onOpenChange={setPanelOpen}>
        {({ payload }) => {
          const panel = payload
            ? DOCK_PANEL_MAP.get(payload.panelId)
            : undefined;

          return (
            <PopoverContent
              anchor={dockRef}
              side="top"
              align="end"
              sideOffset={12}
              collisionPadding={16}
              className={`flex h-[min(34rem,calc(100vh-9rem))] w-[min(52rem,calc(100vw-2rem))] flex-col gap-0 overflow-hidden rounded-2xl p-0 ${PANEL_SURFACE}`}
            >
              {payload?.panelId === "fork" && appId ? <ForkAppPanel appId={appId} appName={label} /> : panel ? (
                <DockPanel panel={panel} initialTab={payload?.tabId} appId={appId} appName={label} />
              ) : null}
            </PopoverContent>
          );
        }}
      </Popover>
    </>
  );
}
