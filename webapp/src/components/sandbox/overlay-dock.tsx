"use client";

import * as React from "react";
import Image from "next/image";

import { AppTileArt } from "@/components/sandbox/app-tile";
import { DockPanel } from "@/components/sandbox/dock-panel";
import {
  DEFAULT_DOCK_ANIMATION,
  dockAnimationStyle,
  type DockAnimation,
} from "@/components/sandbox/dock-animation";
import {
  DOCK_PANELS,
  DOCK_PANEL_MAP,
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

/** Shared by the dock and the panel so both read as one surface. */
const SURFACE =
  "bg-background/70 shadow-xl ring-1 ring-foreground/10 backdrop-blur-xl";

/** Timing is supplied as custom properties so it stays tunable at runtime. */
const EASE = "ease-[var(--dock-ease)]";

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

export function OverlayDock({
  label = "My App",
  animation = DEFAULT_DOCK_ANIMATION,
  forceExpanded = false,
}: {
  label?: string;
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
        className={`group/dock pointer-events-auto absolute right-4 bottom-4 flex items-center rounded-md px-3 py-2 ${SURFACE}`}
      >
        {/* 0fr -> 1fr sizes to the content with no hardcoded width. Opening is
            slower than closing: a leisurely retreat reads as lag, an unhurried
            arrival reads as considered. The row grows leftward, because the
            container is pinned right and the mark below is its last child. */}
        <div
          className={`grid grid-cols-[0fr] transition-[grid-template-columns] duration-[var(--dock-close-duration)] ${EASE} will-change-[grid-template-columns] group-data-[expanded=true]/dock:grid-cols-[1fr] group-data-[expanded=true]/dock:duration-[var(--dock-open-duration)] motion-reduce:transition-none`}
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
                        payload={{ panelId: "account", tabId: "apps" }}
                        tabIndex={expanded ? undefined : -1}
                        render={
                          <Button
                            variant="ghost"
                            size="icon-lg"
                            aria-label="Your apps"
                            className="rounded-xl data-[popup-open]:bg-foreground/10"
                          />
                        }
                      />
                    }
                  >
                    <AppTileArt className="size-7 rounded-md" />
                  </TooltipTrigger>
                  <TooltipContent side="top">Your apps</TooltipContent>
                </Tooltip>
              </DockReveal>

              <DockReveal index={1}>
                <span className="px-2 text-sm font-medium">{label}</span>
              </DockReveal>

              <DockReveal index={2}>
                <Separator orientation="vertical" className="mx-1 h-6" />
              </DockReveal>

              {DOCK_PANELS.map((panel, index) => (
                <DockReveal key={panel.id} index={index + 3}>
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
                              className="rounded-xl data-[popup-open]:bg-foreground/10"
                            />
                          }
                        />
                      }
                    >
                      <panel.icon className="size-5" />
                    </TooltipTrigger>
                    <TooltipContent side="top">{panel.label}</TooltipContent>
                  </Tooltip>
                </DockReveal>
              ))}
            </div>
          </div>
        </div>

        {/* The mark. Last child, so it is what remains when the track above
            collapses to nothing — and the anchor the row opens out from. The
            artwork carries its own plate and corner radius, so it needs no
            theming and no clipping. */}
        <Image
          src="/WB_Logo_01.svg"
          alt=""
          aria-hidden
          width={40}
          height={40}
          unoptimized
          className="size-10 shrink-0 round"
        />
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
              className={`flex h-[min(34rem,calc(100vh-9rem))] w-[min(52rem,calc(100vw-2rem))] flex-col gap-0 overflow-hidden rounded-2xl p-0 ${SURFACE}`}
            >
              {panel ? (
                <DockPanel panel={panel} initialTab={payload?.tabId} />
              ) : null}
            </PopoverContent>
          );
        }}
      </Popover>
    </>
  );
}
