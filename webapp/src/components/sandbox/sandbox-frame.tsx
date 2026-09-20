import { forwardRef, type ComponentProps } from "react"

import {
  DEFAULT_PERMISSIONS,
  serializePermissions,
  type SandboxPermission,
} from "@/lib/sandbox"
import { cn } from "@/lib/utils"

type SandboxFrameProps = Omit<ComponentProps<"iframe">, "sandbox"> & {
  permissions?: readonly SandboxPermission[]
}

export const SandboxFrame = forwardRef<HTMLIFrameElement, SandboxFrameProps>(function SandboxFrame({
  src,
  permissions = DEFAULT_PERMISSIONS,
  title = "Sandboxed content",
  className,
  ...props
}, ref) {
  return (
    <iframe
      ref={ref}
      src={src}
      title={title}
      sandbox={serializePermissions(permissions)}
      referrerPolicy="no-referrer"
      className={cn("h-full w-full border-0 bg-background", className)}
      {...props}
    />
  )
})
