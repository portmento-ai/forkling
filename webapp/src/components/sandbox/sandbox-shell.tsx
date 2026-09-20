import { SandboxFrame } from "@/components/sandbox/sandbox-frame"
import type { SandboxPermission } from "@/lib/sandbox"
import type { Ref } from "react"

/**
 * Full-bleed stage: the sandboxed frame fills the window and `children` render
 * over it as the overlay layer.
 *
 * The overlay wrapper is `pointer-events-none` so clicks fall through to the
 * frame by default — put `pointer-events-auto` on each control that should
 * actually be interactive.
 */
export function SandboxShell({
  src,
  permissions,
  children,
  onFrameLoad,
  frameRef,
}: {
  src: string
  permissions?: readonly SandboxPermission[]
  children?: React.ReactNode
  onFrameLoad?: React.ReactEventHandler<HTMLIFrameElement>
  frameRef?: Ref<HTMLIFrameElement>
}) {
  return (
    <div className="fixed inset-0 overflow-hidden">
      <SandboxFrame
        ref={frameRef}
        src={src}
        permissions={permissions}
        className="absolute inset-0"
        onLoad={onFrameLoad}
      />
      <div className="pointer-events-none absolute inset-0 z-10">
        {children}
      </div>
    </div>
  )
}
