import { and, eq, isNull } from "drizzle-orm"

import { getDb, schema } from "@/lib/db"
import type { GenerationRow, StoredOutput } from "@/lib/db/schema"
import { deleteObject, outputKey, putObject, readObject } from "@/lib/storage"

export type GeneratedFile = { body: Uint8Array; contentType: string }

/** A clear error that the runner reports to the member as is. */
export class RunnerError extends Error {}

export type RunContext = {
  row: GenerationRow
  signal: AbortSignal
  /** Records the step the browser shows while the job is pending. */
  reportStep: (step: string) => Promise<void>
}

export async function loadGeneration(id: string) {
  const [row] = await getDb().select().from(schema.generations).where(eq(schema.generations.id, id))
  if (!row || row.removedAt) throw new RunnerError("The generation was removed.")
  return row
}

export async function writeStep(id: string, step: string) {
  try {
    await getDb()
      .update(schema.generations)
      .set({ step })
      .where(and(eq(schema.generations.id, id), eq(schema.generations.status, "pending")))
  } catch (error) {
    console.error("Failed to record step", id, error)
  }
}

/** Reads a stored upload into memory. */
export async function readUpload(key: string) {
  const { body } = await readObject(key)
  const chunks: Buffer[] = []
  for await (const chunk of body) chunks.push(chunk as Buffer)
  return new Uint8Array(Buffer.concat(chunks))
}

/** Stores results and marks the generation completed. */
export async function completeGeneration(row: GenerationRow, files: GeneratedFile[]) {
  const outputs: StoredOutput[] = files.map((file, index) => ({
    key: outputKey(row.orgId, row.id, index, file.contentType),
    contentType: file.contentType,
  }))
  const discard = () =>
    Promise.all(outputs.map((o) => deleteObject(o.key).catch(() => undefined)))

  try {
    for (const [index, file] of files.entries()) {
      await putObject(outputs[index].key, file.body, file.contentType)
    }
  } catch (error) {
    await discard()
    throw error
  }

  const db = getDb()
  const updated = await db
    .update(schema.generations)
    .set({ status: "completed", outputs, completedAt: new Date(), step: null })
    .where(and(eq(schema.generations.id, row.id), isNull(schema.generations.removedAt)))
    .returning({ id: schema.generations.id })

  if (updated.length === 0) {
    await discard()
    await db.delete(schema.generations).where(eq(schema.generations.id, row.id))
  }
  return { generationId: row.id, outputs: outputs.length }
}
