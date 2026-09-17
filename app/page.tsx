import { DEFAULT_SANDBOX_URL, normalizeUrl } from "@/lib/sandbox"
import { OverlayDock } from "@/components/sandbox/overlay-dock"
import { SandboxShell } from "@/components/sandbox/sandbox-shell"

/** `/?url=example.com` loads a site; anything else falls back to the default. */
export default async function Page({ searchParams }: PageProps<"/">) {
  const { url } = await searchParams
  const requested = Array.isArray(url) ? url[0] : url
  const src = (requested && normalizeUrl(requested)) || DEFAULT_SANDBOX_URL

  return (
    <SandboxShell src={src}>
      <OverlayDock />
    </SandboxShell>
  )
}
