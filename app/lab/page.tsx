import type { Metadata } from "next"

import { DockLab } from "@/app/lab/dock-lab"

export const metadata: Metadata = {
  title: "Dock motion",
  description: "Tune and preview the overlay dock's expand and collapse.",
}

export default function Page() {
  return <DockLab />
}
