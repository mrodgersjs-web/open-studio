import { and, eq, lt } from "drizzle-orm"

import { getDb, schema } from "@/lib/db"
import type { GenerationRow } from "@/lib/db/schema"
import type { GenerationKind } from "@/lib/generation"
import { failGeneration } from "@/lib/generations"
import { UPLOADS_ROOT, UPLOAD_TTL_MS, deleteObject, listObjects } from "@/lib/storage"
import {
  runAudio,
  runCinema,
  runImage,
  runLipsync,
  runMarketing,
  runVideo,
  runVideoEdit,
} from "@/lib/runner/kinds"
import { loadGeneration, writeStep, type RunContext } from "@/lib/runner/shared"

/** Wall-clock limit for one job, queue wait excluded. */
export const JOB_TIMEOUT_MS = 30 * 60 * 1000

const RUNNERS: Record<GenerationKind, (ctx: RunContext) => Promise<unknown>> = {
  image: runImage,
  video: runVideo,
  "video-edit": runVideoEdit,
  audio: runAudio,
  cinema: runCinema,
  lipsync: runLipsync,
  marketing: runMarketing,
}

type QueueState = {
  queue: string[]
  running: string | null
  queued: Set<string>
  started: boolean
}

// On globalThis so dev reloads share one queue: the GPU box runs one job.
const g = globalThis as { __openstudioRunner?: QueueState }
const state = (g.__openstudioRunner ??= { queue: [], running: null, queued: new Set(), started: false })

/** Runs one generation to completion or failure. Never throws. */
export async function runGeneration(id: string, { timeoutMs = JOB_TIMEOUT_MS } = {}) {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  try {
    const row = await loadGeneration(id)
    if (row.status !== "pending") return
    const ctx: RunContext = { row, signal: controller.signal, reportStep: (step) => writeStep(id, step) }
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new Error("The generation took longer than 30 minutes and was stopped."))
      }, timeoutMs)
    })
    await Promise.race([RUNNERS[row.kind](ctx), timeout])
  } catch (error) {
    const message = error instanceof Error ? error.message : "The generation failed."
    console.error("Generation failed", id, message)
    await failGeneration(id, message).catch((e) => console.error("Failed to settle generation", id, e))
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function pump() {
  if (state.running) return
  const next = state.queue.shift()
  if (!next) return
  state.queued.delete(next)
  state.running = next
  try {
    await runGeneration(next)
  } finally {
    state.running = null
    void pump()
  }
}

/**
 * Hands a generation to the in-process FIFO queue (concurrency 1) and returns
 * a run id straight away. Asking twice for one generation does not queue it
 * twice.
 */
export function dispatch(row: Pick<GenerationRow, "id" | "kind" | "orgId" | "userId">) {
  if (state.running !== row.id && !state.queued.has(row.id)) {
    state.queue.push(row.id)
    state.queued.add(row.id)
    setImmediate(() => void pump())
  }
  return `local_${row.id}`
}

/** Whether this process is running or holding the generation. */
export function isTracked(id: string) {
  return state.running === id || state.queued.has(id)
}

/** Deletes uploads older than a day. */
export async function sweepUploads() {
  const cutoff = Date.now() - UPLOAD_TTL_MS
  const expired = (await listObjects(UPLOADS_ROOT)).filter((o) => o.modifiedAt.getTime() < cutoff)
  let deleted = 0
  for (const object of expired) {
    try {
      await deleteObject(object.key)
      deleted++
    } catch (error) {
      console.warn("Failed to delete an expired upload", object.key, error)
    }
  }
  return { expired: expired.length, deleted }
}

/**
 * Called once per server process: fails what a previous process left pending
 * and starts the hourly upload sweep.
 */
export async function startRunner() {
  if (state.started) return
  state.started = true
  const startedAt = new Date()
  try {
    const stale = await getDb()
      .select({ id: schema.generations.id })
      .from(schema.generations)
      .where(and(eq(schema.generations.status, "pending"), lt(schema.generations.createdAt, startedAt)))
    for (const { id } of stale) {
      if (isTracked(id)) continue
      await failGeneration(id, "The server restarted during this generation.")
    }
    if (stale.length) console.log(`Runner: failed ${stale.length} generation(s) left from a previous process.`)
  } catch (error) {
    console.error("Runner: could not settle stale generations", error)
  }
  const sweep = () => sweepUploads().catch((error) => console.error("Upload sweep failed", error))
  void sweep()
  setInterval(sweep, 60 * 60 * 1000).unref()
}
