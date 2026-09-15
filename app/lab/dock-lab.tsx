"use client"

import * as React from "react"
import { RotateCcw } from "lucide-react"

import {
  DEFAULT_DOCK_ANIMATION,
  EASING_PRESETS,
  type DockAnimation,
} from "@/components/sandbox/dock-animation"
import { OverlayDock } from "@/components/sandbox/overlay-dock"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"

type NumericKey = Exclude<keyof DockAnimation, "ease">

const SLIDERS: readonly {
  key: NumericKey
  label: string
  description: string
  min: number
  max: number
  step: number
  unit: string
}[] = [
  {
    key: "openDuration",
    label: "Open duration",
    description: "How long the track takes to expand.",
    min: 0,
    max: 1200,
    step: 10,
    unit: "ms",
  },
  {
    key: "closeDuration",
    label: "Close duration",
    description: "How long it takes to collapse. Shorter usually feels better.",
    min: 0,
    max: 1200,
    step: 10,
    unit: "ms",
  },
  {
    key: "stagger",
    label: "Stagger",
    description: "Delay added per control. Zero reveals them all together.",
    min: 0,
    max: 150,
    step: 5,
    unit: "ms",
  },
  {
    key: "revealDuration",
    label: "Reveal duration",
    description: "Fade and slide time for a single control.",
    min: 0,
    max: 800,
    step: 10,
    unit: "ms",
  },
  {
    key: "shift",
    label: "Slide distance",
    description: "How far each control travels as it appears.",
    min: 0,
    max: 32,
    step: 1,
    unit: "px",
  },
]

export function DockLab() {
  const [animation, setAnimation] = React.useState<DockAnimation>(
    DEFAULT_DOCK_ANIMATION
  )
  const [staggerOn, setStaggerOn] = React.useState(true)
  const [forceExpanded, setForceExpanded] = React.useState(false)

  // The switch parks the stagger at 0 without losing what you dialled in.
  const effective: DockAnimation = {
    ...animation,
    stagger: staggerOn ? animation.stagger : 0,
  }

  function set<K extends keyof DockAnimation>(key: K, value: DockAnimation[K]) {
    setAnimation((current) => ({ ...current, [key]: value }))
  }

  function reset() {
    setAnimation(DEFAULT_DOCK_ANIMATION)
    setStaggerOn(true)
  }

  const isDefault =
    JSON.stringify(effective) === JSON.stringify(DEFAULT_DOCK_ANIMATION)

  return (
    // The root layout pins the body for the sandbox, so this page brings its
    // own scroll container.
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-10 pb-40">
        <header className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <h1 className="font-heading text-xl font-medium">Dock motion</h1>
            {isDefault ? (
              <Badge variant="outline">defaults</Badge>
            ) : (
              <Badge variant="secondary">modified</Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            The dock is live in the bottom-right corner. Hover it to play the
            animation, or pin it open to inspect a state.
          </p>
        </header>

        <Card>
          <CardHeader>
            <CardTitle>Playback</CardTitle>
            <CardDescription>
              Pinning ignores hover, so the row stays put while you read it.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <Label htmlFor="pin">Pin open</Label>
                <p className="text-xs text-muted-foreground">
                  Hold the dock in its expanded state.
                </p>
              </div>
              <Switch
                id="pin"
                checked={forceExpanded}
                onCheckedChange={setForceExpanded}
              />
            </div>

            <Separator />

            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <Label htmlFor="stagger-on">Stagger the controls</Label>
                <p className="text-xs text-muted-foreground">
                  Off reveals the whole row at once, for comparison.
                </p>
              </div>
              <Switch
                id="stagger-on"
                checked={staggerOn}
                onCheckedChange={setStaggerOn}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Timing</CardTitle>
            <CardDescription>
              Values apply immediately — the next hover uses them.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <Label htmlFor="ease">Easing curve</Label>
              <Select
                value={animation.ease}
                onValueChange={(value) => set("ease", value as string)}
              >
                <SelectTrigger id="ease" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EASING_PRESETS.map((preset) => (
                    <SelectItem key={preset.id} value={preset.value}>
                      {preset.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="font-mono text-xs text-muted-foreground">
                {animation.ease}
              </p>
            </div>

            {SLIDERS.map((control) => (
              <div key={control.key} className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-4">
                  <Label htmlFor={control.key}>{control.label}</Label>
                  <span className="font-mono text-xs text-muted-foreground">
                    {animation[control.key]}
                    {control.unit}
                  </span>
                </div>
                <Slider
                  id={control.key}
                  min={control.min}
                  max={control.max}
                  step={control.step}
                  disabled={control.key === "stagger" && !staggerOn}
                  value={animation[control.key]}
                  onValueChange={(value) =>
                    set(control.key, Array.isArray(value) ? value[0] : value)
                  }
                />
                <p className="text-xs text-muted-foreground">
                  {control.description}
                </p>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Current values</CardTitle>
            <CardDescription>
              Paste over{" "}
              <code className="font-mono">DEFAULT_DOCK_ANIMATION</code> in{" "}
              <code className="font-mono">dock-animation.ts</code> to keep them.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <pre className="overflow-x-auto bg-muted p-3 font-mono text-xs">
              {JSON.stringify(effective, null, 2)}
            </pre>
            <div>
              <Button variant="outline" onClick={reset} disabled={isDefault}>
                <RotateCcw />
                Reset to defaults
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Mirrors SandboxShell's overlay layer: transparent to clicks, with the
          dock opting itself back in. */}
      <div className="pointer-events-none fixed inset-0 z-10">
        <OverlayDock animation={effective} forceExpanded={forceExpanded} />
      </div>
    </div>
  )
}
