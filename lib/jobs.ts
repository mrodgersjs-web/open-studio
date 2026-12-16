"use client"

import { useEffect, useSyncExternalStore } from "react"

import { refreshCredits } from "@/lib/credits-store"
import type { GenerationKind, GenerationSettings, Job } from "@/lib/generation"

export type { Job }

const EMPTY: Job[] = []

const jobs = new Map<GenerationKind, Job[]>()
const listeners = new Set<() => void>()
/** Only the latest load of a kind may write, so a slow one cannot undo a newer one. */
const latestLoad = new Map<GenerationKind, number>()

const watchers = new Map<GenerationKind, number>()
const timers = new Map<GenerationKind, ReturnType<typeof setTimeout>>()

function syncPolling(kind: GenerationKind) {
  const pending = jobs.get(kind)?.some((job) => job.status === "pending")
  if (!watchers.has(kind) || !pending) {
    clearTimeout(timers.get(kind))
    timers.delete(kind)
  } else if (!timers.has(kind)) {
    // Wait for each response before scheduling another request, even offline.
    timers.set(kind, setTimeout(() => {
      timers.delete(kind)
      void refreshJobs(kind)
    }, 3000))
  }
}

function setJobs(kind: GenerationKind, next: Job[]) {
  jobs.set(kind, next)
  syncPolling(kind)
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function bump(kind: GenerationKind) {
  const load = (latestLoad.get(kind) ?? 0) + 1
  latestLoad.set(kind, load)
  return load
}

/** Reloads the organization's generations of one kind from the server. */
export async function refreshJobs(kind: GenerationKind) {
  const load = bump(kind)
  try {
    const response = await fetch(`/api/generations?kind=${kind}`)
    if (!response.ok) return
    const result: { jobs: Job[] } = await response.json()
    if (load !== latestLoad.get(kind)) return
    const pending = new Set(
      jobs.get(kind)?.filter((job) => job.status === "pending").map((job) => job.id)
    )
    setJobs(kind, result.jobs)
    if (result.jobs.some((job) => pending.has(job.id) && job.status !== "pending")) {
      void refreshCredits()
    }
  } catch {
    // Offline or interrupted; the jobs already shown stay as they are.
  } finally {
    syncPolling(kind)
  }
}

/** The sidebar and history share one poller for each kind. */
export function useJobs(kind: GenerationKind) {
  useEffect(() => {
    const count = watchers.get(kind) ?? 0
    watchers.set(kind, count + 1)
    if (!count) void refreshJobs(kind)

    return () => {
      const remaining = (watchers.get(kind) ?? 1) - 1
      if (remaining) {
        watchers.set(kind, remaining)
      } else {
        watchers.delete(kind)
        syncPolling(kind)
      }
    }
  }, [kind])

  return useSyncExternalStore(
    subscribe,
    () => jobs.get(kind) ?? EMPTY,
    () => EMPTY
  )
}

export class StartError extends Error {
  constructor(
    message: string,
    public code?: string
  ) {
    super(message)
  }
}

/** Starts a generation. Rejects with a readable message if it cannot start. */
export async function startJob(settings: GenerationSettings) {
  const response = await fetch("/api/generations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  })
  const result: { job?: Job; error?: string; code?: string } = await response
    .json()
    .catch(() => ({}))

  if (!response.ok || !result.job) {
    throw new StartError(
      result.error ?? "Could not start the generation.",
      result.code
    )
  }

  bump(settings.kind)
  setJobs(settings.kind, [result.job, ...(jobs.get(settings.kind) ?? EMPTY)])
  void refreshCredits()
}

/**
 * Deletes a generation and its files. A pending one is hidden instead: a run
 * that has started still finishes, and one that has not is refunded.
 */
export async function removeJob(kind: GenerationKind, id: string) {
  bump(kind)
  setJobs(
    kind,
    (jobs.get(kind) ?? EMPTY).filter((job) => job.id !== id)
  )

  const response = await fetch(`/api/generations/${id}`, {
    method: "DELETE",
  }).catch(() => null)
  // Put it back if the server still has it.
  if (!response?.ok) void refreshJobs(kind)
}
