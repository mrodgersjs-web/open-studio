import { Readable } from "node:stream"
import { and, eq } from "drizzle-orm"

import { getDb, schema } from "@/lib/db"
import { requireMember } from "@/lib/server/session"
import { extensionFor, readObject } from "@/lib/storage"

/** A file name from the first words of a prompt, such as `neon-city-at-night`. */
function fileName(prompt: string) {
  const words = prompt.toLowerCase().match(/[a-z0-9]+/g) ?? []
  return words.slice(0, 6).join("-") || "generation"
}

/** Parses a single `bytes=` range against a size; null when absent or invalid. */
function parseRange(header: string | null, size: number) {
  const match = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null
  if (!match || (!match[1] && !match[2])) return null
  let start: number
  let end: number
  if (!match[1]) {
    start = Math.max(0, size - Number(match[2]))
    end = size - 1
  } else {
    start = Number(match[1])
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  }
  if (start > end || start >= size) return "invalid" as const
  return { start, end }
}

/**
 * The permanent address of a generation's result; `?i=` picks one of several.
 * Streams from disk with Range support so <video> can seek. `?download`
 * saves the file, named after its prompt.
 */
export async function GET(
  request: Request,
  { params }: RouteContext<"/api/generations/[id]/file">
) {
  const member = await requireMember()
  if (member.error) return member.error

  const { id } = await params
  const [generation] = await getDb()
    .select({ outputs: schema.generations.outputs, settings: schema.generations.settings })
    .from(schema.generations)
    .where(and(eq(schema.generations.id, id), eq(schema.generations.orgId, member.orgId)))
    // An id that is not a uuid matches nothing.
    .catch(() => [])

  const query = new URL(request.url).searchParams
  const index = Number(query.get("i") ?? 0)
  const output = generation?.outputs[index]
  if (!output) return new Response("File not found.", { status: 404 })

  let size: number
  try {
    size = (await readObject(output.key, { start: 0, end: 0 })).size
  } catch {
    return new Response("File not found.", { status: 404 })
  }

  const headers = new Headers({
    "Content-Type": output.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
  })
  if (query.has("download")) {
    const name = `${fileName(generation.settings.prompt)}-${index + 1}.${extensionFor(output.contentType)}`
    headers.set("Content-Disposition", `attachment; filename="${name}"`)
  }

  const range = parseRange(request.headers.get("range"), size)
  if (range === "invalid") {
    headers.set("Content-Range", `bytes */${size}`)
    return new Response(null, { status: 416, headers })
  }
  if (size === 0) {
    headers.set("Content-Length", "0")
    return new Response(null, { status: 200, headers })
  }

  const { start, end } = range ?? { start: 0, end: size - 1 }
  const { body } = await readObject(output.key, { start, end })
  headers.set("Content-Length", String(end - start + 1))
  if (range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`)

  return new Response(Readable.toWeb(body) as ReadableStream, {
    status: range ? 206 : 200,
    headers,
  })
}
