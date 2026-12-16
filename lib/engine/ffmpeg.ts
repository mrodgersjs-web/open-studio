import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

/** Runs ffmpeg (or ffprobe) and resolves with stdout; rejects with stderr. */
function run(args: string[], bin = process.env.FFMPEG_PATH || "ffmpeg") {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] })
    let out = ""
    let err = ""
    child.stdout.on("data", (d) => (out += d))
    child.stderr.on("data", (d) => (err += d))
    child.on("error", reject)
    child.on("close", (code) =>
      code === 0 ? resolve(out) : reject(new Error(`ffmpeg failed (${code}): ${err.slice(-800)}`))
    )
  })
}

/** A temp workspace removed by `cleanup`. */
export async function workspace() {
  const dir = await mkdtemp(path.join(tmpdir(), "openstudio-"))
  return {
    dir,
    file: (name: string) => path.join(dir, name),
    write: async (name: string, body: Uint8Array) => {
      const file = path.join(dir, name)
      await writeFile(file, body)
      return file
    },
    cleanup: () => rm(dir, { recursive: true, force: true }),
  }
}

export const readBytes = async (file: string) => new Uint8Array(await readFile(file))

const H264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "20", "-movflags", "+faststart"]

/** Duration in seconds of a media file, read from ffmpeg's own output. */
export async function duration(file: string) {
  try {
    await run(["-hide_banner", "-i", file])
  } catch (error) {
    const match = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(error))
    if (match) return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
  }
  throw new Error("Could not read the media duration.")
}

/** Last frame of a video as a PNG. */
export async function lastFrame(video: string, out: string) {
  await run(["-y", "-sseof", "-0.2", "-i", video, "-update", "1", "-frames:v", "1", out]).catch(() =>
    run(["-y", "-i", video, "-vf", "reverse", "-frames:v", "1", out])
  )
  return out
}

/** Concatenates clips of the same size, re-encoding to h264. */
export async function concat(clips: string[], out: string) {
  if (clips.length === 1) return reencode(clips[0], out)
  const inputs = clips.flatMap((clip) => ["-i", clip])
  const filter = clips.map((_, i) => `[${i}:v]`).join("") + `concat=n=${clips.length}:v=1:a=0[v]`
  await run(["-y", ...inputs, "-filter_complex", filter, "-map", "[v]", "-an", ...H264, out])
  return out
}

/** Re-encodes to h264 yuv420p with +faststart. */
export async function reencode(input: string, out: string) {
  await run(["-y", "-i", input, ...H264, "-c:a", "aac", out])
  return out
}

/** Scales and center-crops (cover) or pads (contain) to an exact size. */
export async function fitImage(
  input: string,
  out: string,
  width: number,
  height: number,
  mode: "cover" | "contain" = "cover"
) {
  const vf =
    mode === "cover"
      ? `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`
      : `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`
  await run(["-y", "-i", input, "-vf", vf, "-frames:v", "1", out])
  return out
}

/** Same as fitImage, for a video. */
export async function fitVideo(input: string, out: string, width: number, height: number) {
  await run([
    "-y", "-i", input,
    "-vf", `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
    ...H264, "-c:a", "aac", out,
  ])
  return out
}

/** Loops or trims a video to exactly `seconds`, without audio. */
export async function fitDuration(input: string, out: string, seconds: number) {
  await run(["-y", "-stream_loop", "-1", "-i", input, "-t", seconds.toFixed(3), "-an", ...H264, out])
  return out
}

/** Replaces (or adds) the audio of a video; output length follows the video. */
export async function muxAudio(video: string, audio: string, out: string) {
  await run([
    "-y", "-i", video, "-i", audio,
    "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
    "-shortest", "-movflags", "+faststart", out,
  ])
  return out
}

/** Adds a silent stereo track so every mp4 has an audio stream. */
export async function addSilence(video: string, out: string) {
  await run([
    "-y", "-i", video, "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
    "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-shortest",
    "-movflags", "+faststart", out,
  ])
  return out
}

/** Writes bytes into a workspace and returns the path. */
export function workspaceWrite(ws: { write: (name: string, body: Uint8Array) => Promise<string> }, name: string, body: Uint8Array) {
  return ws.write(name, body)
}
