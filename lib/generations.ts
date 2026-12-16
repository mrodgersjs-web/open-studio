import { and, desc, eq, isNull, or } from "drizzle-orm"

import { refund } from "@/lib/credits"
import { getDb, schema } from "@/lib/db"
import type { GenerationRow } from "@/lib/db/schema"
import type { GenerationKind, Job } from "@/lib/generation"
import { dispatch as dispatchLocal, isTracked } from "@/lib/runner"
import { deleteObject } from "@/lib/storage"

/** How long a pending row may go untracked before it is handed over again. */
const DISPATCH_GRACE_MS = 2 * 60 * 1000

/** Shapes a row for the browser. */
export async function toJob(row: GenerationRow): Promise<Job> {
  const pending = row.status === "pending"

  return {
    id: row.id,
    userId: row.userId,
    settings: row.settings,
    credits: row.credits,
    createdAt: row.createdAt.getTime(),
    status: row.status,
    error: row.error ?? undefined,
    outputs: row.outputs.map((output, index) => ({
      url: `/api/generations/${row.id}/file?i=${index}`,
      contentType: output.contentType,
    })),
    runId: pending && row.runId ? row.runId : undefined,
    step: pending && row.step ? row.step : undefined,
  }
}

/** Hands a generation to the in-process runner and returns its run id. */
export async function dispatch(row: Pick<GenerationRow, "id" | "kind" | "orgId" | "userId">) {
  return dispatchLocal(row)
}

/**
 * Records which run is doing a generation. The run exists by now, so a failed
 * write is not a failed generation: it is logged, and `reconcile` finds the
 * run again later.
 */
export async function saveRunId(id: string, runId: string) {
  try {
    await getDb()
      .update(schema.generations)
      .set({ runId })
      .where(eq(schema.generations.id, id))
  } catch (error) {
    console.error("Failed to record the run of generation", id, error)
  }
}

/**
 * Marks a pending generation as failed and gives its credits back, together
 * or not at all. Does nothing if it already settled, so the task and the
 * reconciler can both call it.
 */
export async function failGeneration(id: string, message: string) {
  return getDb().transaction(async (tx) => {
    const [failed] = await tx
      .update(schema.generations)
      .set({ status: "error", error: message, completedAt: new Date(), step: null })
      .where(
        and(eq(schema.generations.id, id), eq(schema.generations.status, "pending"))
      )
      .returning()
    if (!failed) return undefined

    await refund(failed, tx)
    // The member removed it while it was pending; it was kept only for this.
    if (failed.removedAt) {
      await tx.delete(schema.generations).where(eq(schema.generations.id, id))
    }
    return failed
  })
}

/**
 * A pending row this process is not running (its dispatch was lost) is
 * handed to the runner again once the grace period has passed.
 */
async function reconcile(row: GenerationRow): Promise<GenerationRow> {
  if (row.status !== "pending" || isTracked(row.id)) return row
  if (Date.now() - row.createdAt.getTime() < DISPATCH_GRACE_MS) return row
  try {
    const runId = await dispatch(row)
    await saveRunId(row.id, runId)
    return { ...row, runId }
  } catch (error) {
    console.error("Failed to reconcile generation", row.id, error)
    return row
  }
}

/** An organization's generations of one kind, newest first. */
export async function listJobs(orgId: string, kind: GenerationKind) {
  const rows = await getDb()
    .select()
    .from(schema.generations)
    .where(
      and(
        eq(schema.generations.orgId, orgId),
        eq(schema.generations.kind, kind),
        // Removed ones are loaded while pending, only to be reconciled.
        or(
          isNull(schema.generations.removedAt),
          eq(schema.generations.status, "pending")
        )
      )
    )
    .orderBy(desc(schema.generations.createdAt))
    .limit(100)

  const reconciled = await Promise.all(rows.map(reconcile))
  return Promise.all(reconciled.filter((row) => !row.removedAt).map(toJob))
}

/** Removes stored files, logging rather than failing on one that will not go. */
export async function deleteOutputs(row: Pick<GenerationRow, "outputs">) {
  await Promise.all(
    row.outputs.map((output) =>
      deleteObject(output.key).catch((error) =>
        console.error("Failed to delete stored file", output.key, error)
      )
    )
  )
}
