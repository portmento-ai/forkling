import {
  DEFAULT_PERMISSIONS,
  serializePermissions,
  type SandboxPermission,
} from "@/lib/sandbox"
import { cn } from "@/lib/utils"

export function SandboxFrame({
  src,
  permissions = DEFAULT_PERMISSIONS,
  title = "Sandboxed content",
  className,
  ...props
}: Omit<React.ComponentProps<"iframe">, "sandbox"> & {
  permissions?: readonly SandboxPermission[]
}) {
  return (
    <iframe
      src={src}
      title={title}
      sandbox={serializePermissions(permissions)}
      referrerPolicy="no-referrer"
      className={cn("h-full w-full border-0 bg-background", className)}
      {...props}
    />
  )
}
