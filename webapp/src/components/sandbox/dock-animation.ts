import * as React from "react"

/**
 * Tuning for the dock's expand/collapse motion.
 *
 * Every value is delivered to the CSS as a custom property, so the Tailwind
 * classes stay static (`duration-[var(--dock-open-duration)]`) and Tailwind can
 * still extract them at build time. Nothing here generates class names at
 * runtime.
 */
export type DockAnimation = {
  /** Track expansion, in ms. */
  openDuration: number
  /** Track collapse, in ms. Usually shorter — a slow close reads as lag. */
  closeDuration: number
  /** How long the dock stays open after the pointer leaves, in ms. */
  closeDelay: number
  /** CSS timing function applied to the track and its contents. */
  ease: string
  /** Delay added per control as the row builds. `0` disables the stagger. */
  stagger: number
  /** How far each control slides in from, in px. */
  shift: number
  /** Fade/slide duration for a single control, in ms. */
  revealDuration: number
}

export const DEFAULT_DOCK_ANIMATION: DockAnimation = {
  openDuration: 1000,
  closeDuration: 700,
  closeDelay: 300,
  ease: "cubic-bezier(0.32, 0.72, 0, 1)",
  stagger: 75,
  shift: 4,
  revealDuration: 230,
}

export const EASING_PRESETS = [
  { id: "settle", label: "Settle", value: "cubic-bezier(0.32, 0.72, 0, 1)" },
  { id: "ease-out", label: "Ease out", value: "cubic-bezier(0, 0, 0.2, 1)" },
  { id: "ease-in-out", label: "Ease in out", value: "cubic-bezier(0.4, 0, 0.2, 1)" },
  { id: "spring", label: "Overshoot", value: "cubic-bezier(0.34, 1.56, 0.64, 1)" },
  { id: "linear", label: "Linear", value: "linear" },
] as const

/** Custom properties the dock reads. Spread onto the dock's root element. */
export function dockAnimationStyle(
  animation: DockAnimation
): React.CSSProperties {
  return {
    "--dock-open-duration": `${animation.openDuration}ms`,
    "--dock-close-duration": `${animation.closeDuration}ms`,
    "--dock-ease": animation.ease,
    "--dock-stagger": `${animation.stagger}ms`,
    "--dock-shift": `${animation.shift}px`,
    "--dock-reveal-duration": `${animation.revealDuration}ms`,
  } as React.CSSProperties
}
