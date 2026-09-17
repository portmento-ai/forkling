/**
 * Primitives for the sandboxed frame: which `sandbox` tokens exist, which are
 * granted by default, and how raw input becomes a URL we are willing to load.
 */

export const SANDBOX_PERMISSIONS = [
  "allow-scripts",
  "allow-forms",
  "allow-modals",
  "allow-popups",
  "allow-popups-to-escape-sandbox",
  "allow-same-origin",
  "allow-downloads",
  "allow-pointer-lock",
  "allow-presentation",
  "allow-top-navigation-by-user-activation",
] as const

export type SandboxPermission = (typeof SANDBOX_PERMISSIONS)[number]

/**
 * `allow-same-origin` is required in practice: without it the frame gets an
 * *opaque* origin, where reading cookies, `localStorage` or `sessionStorage`
 * throws a SecurityError. Most modern sites touch storage while booting, so
 * they crash and render nothing.
 */
export const DEFAULT_PERMISSIONS: readonly SandboxPermission[] = [
  "allow-scripts",
  "allow-same-origin",
  "allow-forms",
  "allow-modals",
  "allow-popups",
]

/**
 * `allow-scripts` plus `allow-same-origin` is only dangerous when the framed
 * document is **same-origin with this app** — then it can reach into this
 * document and strip its own sandbox attribute. For a cross-origin target the
 * pair is normal and safe: it restores that site's own origin, and ordinary
 * cross-origin isolation still keeps it away from us.
 */
export function sandboxEscapeRisk(
  src: string,
  permissions: readonly SandboxPermission[]
): boolean {
  if (
    !permissions.includes("allow-scripts") ||
    !permissions.includes("allow-same-origin")
  ) {
    return false
  }

  if (typeof window === "undefined") return false

  try {
    return new URL(src, window.location.href).origin === window.location.origin
  } catch {
    return false
  }
}

/** Serialize in declared order so the attribute value stays stable. */
export function serializePermissions(
  permissions: readonly SandboxPermission[]
): string {
  return SANDBOX_PERMISSIONS.filter((token) =>
    permissions.includes(token)
  ).join(" ")
}

/**
 * Candidate sites for the frame, and whether they permit being framed.
 *
 * A site that sends `X-Frame-Options` or a `frame-ancestors` CSP cannot be
 * embedded by us at all — the browser renders an empty frame with no event we
 * can catch. Check a new target with:
 *
 *   curl -sSL -o /dev/null -D - <url> | grep -iE 'x-frame-options|content-security-policy'
 *
 * Use GET, not HEAD — servers often answer the two differently.
 */
export const SANDBOX_TARGETS = {
  /** No framing headers, and server-rendered, so it paints without JS. */
  bikepacking: "https://bikepacking.com/bikes/rider-and-rig-karl-kroll/",
  /** No framing headers, but a JS-only shell — blank without allow-scripts. */
  usOpen: "https://www.usopen.org/",
  /** Sends `frame-ancestors 'self'` — will render blank whatever we do. */
  canyon: "https://www.canyon.com/en-au/",
} as const

/** Site loaded when no `?url=` is supplied. */
export const DEFAULT_SANDBOX_URL: string = SANDBOX_TARGETS.bikepacking

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"])

/**
 * Turn whatever was passed in into an absolute http(s) URL, or `null` when it
 * is unusable. Schemes such as `javascript:` and `data:` are rejected: they
 * would execute against this document rather than inside the frame.
 */
export function normalizeUrl(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null

  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`

  try {
    const url = new URL(candidate)
    if (!ALLOWED_PROTOCOLS.has(url.protocol)) return null
    if (!url.hostname) return null
    return url.toString()
  } catch {
    return null
  }
}
