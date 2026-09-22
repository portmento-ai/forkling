"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { BookOpen, LayoutGrid, Plug, Rocket, User } from "lucide-react"

import { RAIL, RAIL_ITEM } from "@/components/nav-rail"

const NAV = [
  { href: "/start", label: "Start here", icon: Rocket },
  { href: "/", label: "Apps", icon: LayoutGrid },
  { href: "/integrations", label: "Integrations", icon: Plug },
  { href: "/settings", label: "Profile", icon: User },
  { href: "/docs", label: "Docs", icon: BookOpen },
] as const

/**
 * The account area's side menu. Shares its styling with the dock's panel rail
 * through `@/components/nav-rail`; `aria-current` drives the active marker.
 */
export function AccountSidebar() {
  const pathname = usePathname()

  return (
    <nav aria-label="Account" className={RAIL}>
      {NAV.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={pathname === href ? "page" : undefined}
          className={RAIL_ITEM}
        >
          <Icon />
          {label}
        </Link>
      ))}
    </nav>
  )
}
