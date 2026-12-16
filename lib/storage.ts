import { createReadStream } from "node:fs"
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"

/** The directory every stored file lives under (replaces the S3 bucket). */
function root() {
  const dir = process.env.MEDIA_DIR
  if (!dir) throw new Error("MEDIA_DIR is not set.")
  return path.resolve(dir)
}

/** The file on disk for a key. Throws on any key that escapes MEDIA_DIR. */
export function absolutePath(key: string) {
  const base = root()
  if (!key || key.includes("\0") || path.isAbsolute(key)) {
    throw new Error("Invalid storage key.")
  }
  const full = path.resolve(base, key)
  if (full !== base && !full.startsWith(base + path.sep)) {
    throw new Error("Invalid storage key.")
  }
  return full
}

const EXTENSIONS: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
}

export function extensionFor(contentType: string) {
  return EXTENSIONS[contentType.split(";")[0].trim()] ?? "bin"
}

/** Where every organization's uploads live. */
export const UPLOADS_ROOT = "uploads/"
/** Uploads are references for a generation about to start; kept one day. */
export const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000

/** Where an organization's uploads live. Requests may only reference these. */
export function uploadPrefix(orgId: string) {
  return `${UPLOADS_ROOT}${orgId}/`
}

export function outputKey(
  orgId: string,
  generationId: string,
  index: number,
  contentType: string
) {
  return `generations/${orgId}/${generationId}/${index}.${extensionFor(contentType)}`
}

export async function putObject(key: string, body: Uint8Array, _contentType: string) {
  const file = absolutePath(key)
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, body)
  const { rename } = await import("node:fs/promises")
  await rename(tmp, file)
}

/** Every file stored under a prefix. */
export async function listObjects(prefix: string) {
  const objects: { key: string; size: number; modifiedAt: Date }[] = []
  const base = root()
  const start = absolutePath(prefix.endsWith("/") ? prefix.slice(0, -1) || "." : prefix)
  const dir = prefix.endsWith("/") ? start : path.dirname(start)

  async function walk(current: string) {
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile() && !entry.name.endsWith(".tmp")) {
        const key = path.relative(base, full).split(path.sep).join("/")
        if (!key.startsWith(prefix)) continue
        const info = await stat(full)
        objects.push({ key, size: info.size, modifiedAt: info.mtime })
      }
    }
  }
  await walk(dir)
  return objects
}

export async function deleteObject(key: string) {
  await rm(absolutePath(key), { force: true })
}

/** A stored file, as a stream over an optional byte range. */
export async function readObject(key: string, range?: { start: number; end: number }) {
  const file = absolutePath(key)
  const info = await stat(file)
  const body = createReadStream(file, range ? { start: range.start, end: range.end } : undefined)
  return { body, size: info.size, modifiedAt: info.mtime }
}
