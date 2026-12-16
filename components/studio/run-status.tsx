"use client"

import type { Job } from "@/lib/generation"

export type RunState = {
  step?: string
  lost: boolean
}

/** useJobs follows progress for all visible jobs of this kind. */
export function RunStatus({
  job,
  children,
}: {
  job: Job
  children: (state: RunState) => React.ReactNode
}) {
  return children({ step: job.step, lost: false })
}
