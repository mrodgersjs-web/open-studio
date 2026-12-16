import type { Metadata } from "next"

import { StudioGenerations } from "@/components/studios/studio-generations"

export const metadata: Metadata = { title: "My generations · Marketing Studio" }

export default function MarketingGenerationsPage() {
  return (
    <StudioGenerations
      kind="marketing"
      title="My generations"
      unit="short"
      empty="Your product review shorts will appear here."
    />
  )
}
