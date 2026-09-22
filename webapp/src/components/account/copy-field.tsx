"use client"

import * as React from "react"
import { Check, Copy } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

type Status = "idle" | "copied" | "error"

/** How long the confirmation stays up before the button returns to its resting state. */
const RESET_MS = 2000

/**
 * A labelled value the user is meant to paste somewhere else — the MCP server
 * URL and connector name on the Start here page. The value itself is clickable,
 * not just the button, since that is where the eye goes first.
 *
 * `navigator.clipboard` is undefined on insecure origins that are not
 * localhost, so the failure path selects the text and tells the user to press
 * the shortcut rather than doing nothing.
 */
export function CopyField({
  label,
  value,
  description,
}: {
  label: string
  value: string
  description?: string
}) {
  const [status, setStatus] = React.useState<Status>("idle")
  const inputRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (status === "idle") return
    const timer = window.setTimeout(() => setStatus("idle"), RESET_MS)
    return () => window.clearTimeout(timer)
  }, [status])

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setStatus("copied")
    } catch (error) {
      console.warn("Clipboard write failed", error)
      inputRef.current?.select()
      setStatus("error")
    }
  }

  const copied = status === "copied"

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium">{label}</span>
        {status === "error" ? (
          <span className="text-xs text-muted-foreground">Press ⌘C to copy</span>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        <Input
          ref={inputRef}
          readOnly
          value={value}
          onClick={copy}
          aria-label={`${label}, click to copy`}
          className={cn("cursor-pointer font-mono text-muted-foreground")}
        />
        <Button
          variant="secondary"
          size="sm"
          onClick={copy}
          aria-label={`Copy ${label.toLowerCase()}`}
        >
          {copied ? <Check /> : <Copy />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {description ? (
        <p className="text-xs text-muted-foreground">{description}</p>
      ) : null}
      <span aria-live="polite" className="sr-only">
        {copied ? `${label} copied to clipboard` : ""}
      </span>
    </div>
  )
}
