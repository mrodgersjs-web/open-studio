/**
 * Every model the studio offers, with what it accepts and what it costs.
 *
 * Self-hosted build: every model runs on the RIG fleet, so provider prices
 * are zero and every generation costs 1 credit (see `creditCost`).
 */

/** What one credit sells for, in USD. Plans are priced close to this. */
export const CREDIT_USD = 0.01
/** Markup over provider cost. */
export const MARGIN = 1.3

/** Provider cost plus margin, in whole credits. Nothing is free. */
export function toCredits(usd: number) {
  return Math.max(1, Math.ceil((usd * MARGIN) / CREDIT_USD))
}

/** "1 credit", "1,250 credits". */
export function formatCredits(credits: number) {
  return `${credits.toLocaleString()} ${credits === 1 ? "credit" : "credits"}`
}

// ---------------------------------------------------------------- video

export const RESOLUTIONS = {
  "480p": "864x480",
  "720p": "1280x720",
  "1080p": "1920x1080",
} as const

export type Resolution = keyof typeof RESOLUTIONS

export const ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"] as const
export type AspectRatio = (typeof ASPECT_RATIOS)[number]

export type VideoModel = {
  /** Local model id. */
  id: string
  name: string
  vendor: string
  description: string
  durations: readonly number[]
  aspectRatios: readonly AspectRatio[]
  resolutions: readonly Resolution[]
  /** Which frames the model can be pinned to. */
  frames: "start-and-end" | "start"
  /** Takes the output ratio from the start frame instead of a fixed one. */
  adaptiveRatio: boolean
  usdPerSecond: (resolution: Resolution, audio: boolean) => number
}

export const VIDEO_MODELS: readonly VideoModel[] = [
  {
    id: "local/wan-2.2-ti2v-5b",
    name: "Wan 2.2 5B (local)",
    vendor: "RIG",
    description: "Image to video on the local GPU, about 2 s per segment",
    durations: [2, 4, 6, 8],
    aspectRatios: ASPECT_RATIOS,
    resolutions: ["480p"],
    frames: "start",
    adaptiveRatio: false,
    // Local: nothing is billed by a provider.
    usdPerSecond: () => 0,
  },
]

/** Exact Wan frame size per aspect ratio (multiples of 32). */
export const VIDEO_SIZES: Record<AspectRatio, { width: number; height: number }> = {
  "9:16": { width: 480, height: 832 },
  "16:9": { width: 832, height: 480 },
  "1:1": { width: 640, height: 640 },
  "4:3": { width: 704, height: 544 },
  "3:4": { width: 544, height: 704 },
  "21:9": { width: 896, height: 384 },
}

export function getVideoModel(id: string) {
  return VIDEO_MODELS.find((model) => model.id === id)
}

// ----------------------------------------------------------- video edit

/** The model behind Edit Video: it takes a clip and images as references. */
export const EDIT_MODEL = VIDEO_MODELS[0]
/** The model that turns the user's intent into a shot-by-shot direction. */
export const DIRECTOR_MODEL = process.env.DIRECTOR_MODEL ?? "local-director"

export const EDIT_MODES = [
  {
    id: "motion",
    name: "Motion transfer",
    description: "Keep the motion, camera and timing. Rebuild the cast, scene and look.",
    image: "/art/modes/motion.jpg",
  },
  {
    id: "swap",
    name: "Objects swap",
    description: "Change one element, like a person, product or outfit. The rest stays.",
    image: "/art/modes/swap.jpg",
  },
] as const

export type EditMode = (typeof EDIT_MODES)[number]["id"]

/** The steps of the edit workflow, in order, as the task reports them. */
export const EDIT_STEPS = [
  "Reading your clip",
  "Writing the direction",
  "Generating the new video",
  "Saving",
] as const

export const EDIT_CLIP_SECONDS = { min: 4, max: 30 } as const
export const EDIT_MAX_REFERENCES = 4

// -------------------------------------------------------------- studios

/** Seedance behind Cinema Studio: long clips, both frames, native audio. */
export const CINEMA_MODEL = VIDEO_MODELS[0]
/** Marketing Studio needs a model that takes product images as references. */
export const MARKETING_MODEL = VIDEO_MODELS[0]
/** Ads are short: the lengths Marketing Studio offers. */
export const MARKETING_DURATIONS = [2, 4, 6, 8] as const
/** The models that speak: they generate a voice with the picture. */
export const LIPSYNC_MODELS: readonly VideoModel[] = [VIDEO_MODELS[0]]
/** A talking clip is one line, so the long durations are left out. */
export const LIPSYNC_MAX_SECONDS = 8

export function getLipsyncModel(id: string) {
  return LIPSYNC_MODELS.find((model) => model.id === id)
}

export function lipsyncDurations(model: VideoModel) {
  return model.durations.filter((duration) => duration <= LIPSYNC_MAX_SECONDS)
}

// ---------------------------------------------------------------- image

export const IMAGE_ASPECT_RATIOS = ["1:1", "3:4", "4:3", "9:16", "16:9"] as const
export type ImageAspectRatio = (typeof IMAGE_ASPECT_RATIOS)[number]

export const IMAGE_MAX_COUNT = 4
export const IMAGE_MAX_REFERENCES = 4

export type ImageModel = {
  id: string
  name: string
  vendor: string
  description: string
  /** How many reference images an edit may attach; 0 means prompt only. */
  maxReferences: number
  usdPerImage: number
}

export const IMAGE_MODELS: readonly ImageModel[] = [
  {
    id: "local/z-image-turbo",
    name: "Z-Image Turbo (local)",
    vendor: "RIG",
    description: "Fast text to image on the local GPU",
    // References are not supported by this model.
    maxReferences: 0,
    usdPerImage: 0,
  },
]

export function getImageModel(id: string) {
  return IMAGE_MODELS.find((model) => model.id === id)
}

// ---------------------------------------------------------------- audio

export const SPEECH_MAX_CHARS = 3000

export type SpeechModel = {
  id: string
  name: string
  description: string
  usdPerChar: number
}

export const SPEECH_MODELS: readonly SpeechModel[] = [
  {
    id: "local/kokoro-82m",
    name: "Kokoro 82M (local)",
    description: "Natural local text to speech",
    usdPerChar: 0,
  },
]

export function getSpeechModel(id: string) {
  return SPEECH_MODELS.find((model) => model.id === id)
}

export type Voice = {
  /** Kokoro voice id. */
  id: string
  name: string
  gender: "Female" | "Male"
  tone: string
  /** Swatch color, so voices are told apart at a glance. */
  color: string
}

export const VOICES: readonly Voice[] = [
  { id: "af_heart", name: "Heart", gender: "Female", tone: "Warm narrator", color: "#d1fe17" },
  { id: "af_bella", name: "Bella", gender: "Female", tone: "Soft and bright", color: "#ff7ab6" },
  { id: "bf_emma", name: "Emma", gender: "Female", tone: "British, clear", color: "#5ec8ff" },
  { id: "am_adam", name: "Adam", gender: "Male", tone: "Deep narrator", color: "#9d8cff" },
  { id: "am_michael", name: "Michael", gender: "Male", tone: "Friendly", color: "#4be3a4" },
  { id: "bm_george", name: "George", gender: "Male", tone: "British, steady", color: "#ff6b5e" },
]

/** Kokoro voice for a Lipsync Studio voice choice. */
export const LIPSYNC_KOKORO_VOICES: Record<string, string> = {
  auto: "af_heart",
  warm: "af_heart",
  bright: "af_bella",
  deep: "am_adam",
  friendly: "am_michael",
}

export function getVoice(id: string) {
  return VOICES.find((voice) => voice.id === id)
}
