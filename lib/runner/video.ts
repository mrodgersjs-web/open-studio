import { VIDEO_SIZES, type AspectRatio } from "@/lib/catalog"
import {
  WAN_OUTPUT,
  Z_IMAGE_OUTPUT,
  randomSeed,
  runGraph,
  uploadImage,
  wanI2vGraph,
  zImageGraph,
} from "@/lib/engine/comfy"
import * as ff from "@/lib/engine/ffmpeg"

/** Wan makes ~2 s per segment (49 frames at 24 fps). */
export const SEGMENT_SECONDS = 2
export const MAX_SEGMENTS = 4
const SEGMENT_TIMEOUT_MS = 10 * 60 * 1000

export function segmentsFor(seconds: number) {
  return Math.min(MAX_SEGMENTS, Math.max(1, Math.ceil(seconds / SEGMENT_SECONDS)))
}

/** Long side 1024, multiples of 16. */
export function imageSize(aspectRatio: string) {
  const [w, h] = aspectRatio.split(":").map(Number)
  const round = (n: number) => Math.max(16, Math.round(n / 16) * 16)
  return w >= h
    ? { width: 1024, height: round((1024 * h) / w) }
    : { width: round((1024 * w) / h), height: 1024 }
}

/** One z-image still. */
export async function textToImage(
  prompt: string,
  aspectRatio: string,
  { seed = randomSeed(), signal, prefix = "openstudio/zimg" }: { seed?: number; signal?: AbortSignal; prefix?: string } = {}
) {
  const { width, height } = imageSize(aspectRatio)
  return runGraph(zImageGraph({ prompt, width, height, seed, prefix }), Z_IMAGE_OUTPUT, {
    timeoutMs: 5 * 60 * 1000,
    signal,
  })
}

/**
 * Chains Wan image-to-video segments: each next one starts on the last frame
 * of the previous, then everything is concatenated. Returns the mp4 path in
 * `ws` (h264, no audio).
 */
export async function chainVideo({
  ws,
  startImage,
  prompt,
  aspectRatio,
  seconds,
  id,
  signal,
  onSegment,
}: {
  ws: Awaited<ReturnType<typeof ff.workspace>>
  startImage: Uint8Array
  prompt: string
  aspectRatio: AspectRatio
  seconds: number
  id: string
  signal?: AbortSignal
  onSegment?: (index: number, total: number) => Promise<void> | void
}) {
  const { width, height } = VIDEO_SIZES[aspectRatio]
  const total = segmentsFor(seconds)
  const clips: string[] = []
  let frame = startImage

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new Error("The generation timed out.")
    await onSegment?.(i, total)
    const name = await uploadImage(frame, `openstudio-${id}-${i}.png`)
    const bytes = await runGraph(
      wanI2vGraph({ image: name, prompt, width, height, seed: randomSeed(), prefix: `openstudio/${id}-${i}` }),
      WAN_OUTPUT,
      { timeoutMs: SEGMENT_TIMEOUT_MS, signal }
    )
    const clip = await ff.workspaceWrite(ws, `seg-${i}.mp4`, bytes)
    clips.push(clip)
    if (i < total - 1) {
      frame = await ff.readBytes(await ff.lastFrame(clip, ws.file(`last-${i}.png`)))
    }
  }

  return ff.concat(clips, ws.file("joined.mp4"))
}
