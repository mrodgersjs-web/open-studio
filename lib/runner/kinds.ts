import { LIPSYNC_KOKORO_VOICES, type AspectRatio } from "@/lib/catalog"
import type { CinemaSettings, MarketingSettings } from "@/lib/generation"
import { direct } from "@/lib/engine/director"
import * as ff from "@/lib/engine/ffmpeg"
import { speak } from "@/lib/engine/tts"
import { randomSeed } from "@/lib/engine/comfy"
import { getPreset } from "@/lib/presets"
import {
  CINEMA_APERTURES,
  CINEMA_CAMERAS,
  CINEMA_FOCALS,
  CINEMA_GENRES,
  CINEMA_LENSES,
  CINEMA_LIGHTING,
  CINEMA_MOVEMENTS,
  CINEMA_STEPS,
  MARKETING_STEPS,
  findChoice,
  getAdFormat,
  type AdFormat,
} from "@/lib/studios"
import { completeGeneration, readUpload, RunnerError, type RunContext } from "@/lib/runner/shared"
import { chainVideo, textToImage } from "@/lib/runner/video"

/** Finishes a chained clip into a stored mp4 that always has an audio track. */
async function finishVideo(ctx: RunContext, ws: Awaited<ReturnType<typeof ff.workspace>>, video: string) {
  await ctx.reportStep("Saving")
  const out = await ff.addSilence(video, ws.file("final.mp4"))
  return completeGeneration(ctx.row, [{ body: await ff.readBytes(out), contentType: "video/mp4" }])
}

async function videoFromPrompt(
  ctx: RunContext,
  opts: { prompt: string; aspectRatio: AspectRatio; duration: number; startFrame?: string; step: string }
) {
  const ws = await ff.workspace()
  try {
    let start: Uint8Array
    if (opts.startFrame) start = await readUpload(opts.startFrame)
    else {
      await ctx.reportStep("Painting the first frame")
      start = await textToImage(opts.prompt, opts.aspectRatio, { signal: ctx.signal })
    }
    const video = await chainVideo({
      ws,
      startImage: start,
      prompt: opts.prompt,
      aspectRatio: opts.aspectRatio,
      seconds: opts.duration,
      id: ctx.row.id,
      signal: ctx.signal,
      onSegment: (i, n) => ctx.reportStep(n > 1 ? `${opts.step} (${i + 1}/${n})` : opts.step),
    })
    // No audio model on this backend: a silent track is added either way.
    return await finishVideo(ctx, ws, video)
  } finally {
    await ws.cleanup()
  }
}

export async function runImage(ctx: RunContext) {
  const s = ctx.row.settings
  if (s.kind !== "image") throw new RunnerError("Not an image generation.")
  // z-image takes no references: they are ignored.
  const files = []
  const base = randomSeed()
  for (let i = 0; i < s.count; i++) {
    await ctx.reportStep(s.count > 1 ? `Generating your images (${i + 1}/${s.count})` : "Generating your image")
    const body = await textToImage(s.prompt, s.aspectRatio, { seed: base + i * 7919, signal: ctx.signal })
    files.push({ body, contentType: "image/png" })
  }
  await ctx.reportStep("Saving")
  return completeGeneration(ctx.row, files)
}

export async function runVideo(ctx: RunContext) {
  const s = ctx.row.settings
  if (s.kind !== "video") throw new RunnerError("Not a video generation.")
  let prompt = s.prompt
  if (s.enhance) {
    await ctx.reportStep("Enhancing your prompt")
    prompt =
      (await direct(
        "You write prompts for a text-to-video model. Rewrite the user's idea as one vivid paragraph of at most 90 words: subject, action, setting, light, lens and mood. Keep every detail the user gave. Do not add camera movement. Reply with the prompt only.",
        prompt
      )) ?? prompt
  }
  const direction = getPreset(s.preset)?.direction
  if (direction) prompt = `${prompt}\n\n${direction}`
  return videoFromPrompt(ctx, {
    prompt,
    aspectRatio: s.aspectRatio,
    duration: s.duration,
    startFrame: s.startFrame,
    step: "Generating your video",
  })
}

function rig(s: CinemaSettings) {
  return [
    findChoice(CINEMA_GENRES, s.genre),
    findChoice(CINEMA_CAMERAS, s.camera),
    findChoice(CINEMA_LENSES, s.lens),
    findChoice(CINEMA_FOCALS, s.focal),
    findChoice(CINEMA_APERTURES, s.aperture),
    findChoice(CINEMA_MOVEMENTS, s.movement),
    findChoice(CINEMA_LIGHTING, s.lighting),
  ].flatMap((choice) => (choice?.direction ? [choice.direction] : []))
}

export async function runCinema(ctx: RunContext) {
  const s = ctx.row.settings
  if (s.kind !== "cinema") throw new RunnerError("Not a cinema shot.")
  await ctx.reportStep(CINEMA_STEPS[0])
  const directions = rig(s)
  const fallback = [s.prompt, ...directions].join("\n\n")
  const prompt =
    (await direct(
      "You are a cinematographer writing the prompt for a text-to-video model. You are given a scene and the rig chosen for it. Write one shot description of at most 110 words that stages the scene with exactly that rig: name the camera format, lens, focal length, aperture, camera movement and lighting that were chosen, and let the genre set pacing and mood. Keep every detail of the scene. Reply with the shot description only.",
      `Scene: ${s.prompt}\n\nRig:\n${directions.map((l) => `- ${l}`).join("\n")}`
    )) ?? fallback
  return videoFromPrompt(ctx, {
    prompt,
    aspectRatio: s.aspectRatio,
    duration: s.duration,
    startFrame: s.startFrame,
    step: CINEMA_STEPS[1],
  })
}

export function fallbackDirection(s: MarketingSettings, format: AdFormat) {
  return `${format.direction} The product is exactly the one in the reference images: same shape, colours, label and logo. ${s.prompt}`.trim()
}

export async function runMarketing(ctx: RunContext) {
  const s = ctx.row.settings
  if (s.kind !== "marketing") throw new RunnerError("Not an ad.")
  const format = getAdFormat(s.format)!
  await ctx.reportStep(MARKETING_STEPS[0])
  const fallback = fallbackDirection(s, format)
  const prompt =
    (await direct(
      `You direct a video model that makes ${s.duration}-second product ads in ${s.aspectRatio}. ${format.direction} Write one instruction of at most 120 words for the video model, describing the product and the ad beat by beat. Do not invent claims, prices or on-screen text. Reply with the instruction only.`,
      `Brief: ${s.prompt || "none"}\n\nTemplate direction: ${fallback}`
    )) ?? fallback

  const ws = await ff.workspace()
  try {
    // The first product photo is the start frame, cropped to the aspect.
    const { VIDEO_SIZES } = await import("@/lib/catalog")
    const { width, height } = VIDEO_SIZES[s.aspectRatio]
    const raw = await ws.write("product-src", await readUpload(s.products[0]))
    const fitted = await ff.fitImage(raw, ws.file("product.png"), width, height, "cover")
    const video = await chainVideo({
      ws,
      startImage: await ff.readBytes(fitted),
      prompt,
      aspectRatio: s.aspectRatio,
      seconds: s.duration,
      id: ctx.row.id,
      signal: ctx.signal,
      onSegment: (i, n) => ctx.reportStep(n > 1 ? `${MARKETING_STEPS[1]} (${i + 1}/${n})` : MARKETING_STEPS[1]),
    })
    return await finishVideo(ctx, ws, video)
  } finally {
    await ws.cleanup()
  }
}

/**
 * Lipsync Studio. LIMITATION: this backend has no lip-sync model. It voices
 * the line with TTS, animates the portrait with Wan ("talking to camera"),
 * loops or trims the clip to the audio length and muxes them. The mouth does
 * not follow the words.
 */
export async function runLipsync(ctx: RunContext) {
  const s = ctx.row.settings
  if (s.kind !== "lipsync") throw new RunnerError("Not a lipsync video.")
  const ws = await ff.workspace()
  try {
    await ctx.reportStep("Recording the voice")
    const audio = await speak(s.prompt, LIPSYNC_KOKORO_VOICES[s.voice] ?? "af_heart")
    const audioFile = await ws.write("voice.wav", audio.body)
    const seconds = await ff.duration(audioFile)

    const portrait = await readUpload(s.portrait)
    const video = await chainVideo({
      ws,
      startImage: portrait,
      prompt:
        "The person in the image looks into the camera and talks naturally, small head movements, natural blinking. Face, clothing and background stay exactly as in the image. Locked-off camera, one take.",
      aspectRatio: s.aspectRatio,
      seconds: Math.min(seconds, s.duration),
      id: ctx.row.id,
      signal: ctx.signal,
      onSegment: (i, n) => ctx.reportStep(n > 1 ? `Generating the performance (${i + 1}/${n})` : "Generating the performance"),
    })
    await ctx.reportStep("Saving")
    const looped = await ff.fitDuration(video, ws.file("looped.mp4"), seconds)
    const out = await ff.muxAudio(looped, audioFile, ws.file("final.mp4"))
    return completeGeneration(ctx.row, [{ body: await ff.readBytes(out), contentType: "video/mp4" }])
  } finally {
    await ws.cleanup()
  }
}

export async function runAudio(ctx: RunContext) {
  const s = ctx.row.settings
  if (s.kind !== "audio") throw new RunnerError("Not a voiceover.")
  await ctx.reportStep("Recording your voiceover")
  const audio = await speak(s.prompt, s.voice)
  await ctx.reportStep("Saving")
  return completeGeneration(ctx.row, [audio])
}

export async function runVideoEdit(_ctx: RunContext): Promise<never> {
  throw new RunnerError("Video editing needs a model this server does not have yet.")
}

/** Keeps the type of seeds used when a caller wants a fixed one. */
export { randomSeed }
