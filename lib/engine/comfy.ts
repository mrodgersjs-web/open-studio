/** ComfyUI client: upload, queue, wait, download. One GPU box, API format. */

const CLIENT_ID = "openstudio-rig"

export type ComfyGraph = Record<string, { class_type: string; inputs: Record<string, unknown> }>
export type ComfyFile = { filename: string; subfolder?: string; type?: string }

function base() {
  return (process.env.COMFY_BASE_URL ?? "http://192.168.68.87:8188").replace(/\/+$/, "")
}

async function fetchJson(url: string, init?: RequestInit, timeoutMs = 30_000) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  const text = await response.text()
  if (!response.ok) throw new Error(`ComfyUI ${response.status}: ${text.slice(0, 500)}`)
  return text ? JSON.parse(text) : {}
}

/** Uploads an image into ComfyUI's input folder and returns the name to load. */
export async function uploadImage(body: Uint8Array, name: string) {
  const form = new FormData()
  form.append("image", new Blob([body as BlobPart]), name)
  form.append("overwrite", "true")
  const result = await fetchJson(`${base()}/upload/image`, { method: "POST", body: form }, 60_000)
  if (!result.name) throw new Error("ComfyUI upload returned no name.")
  return (result.subfolder ? `${result.subfolder}/${result.name}` : result.name) as string
}

export async function queuePrompt(graph: ComfyGraph) {
  const result = await fetchJson(`${base()}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: graph, client_id: CLIENT_ID }),
  })
  if (!result.prompt_id) throw new Error(`ComfyUI rejected the graph: ${JSON.stringify(result).slice(0, 500)}`)
  return result.prompt_id as string
}

/** Polls /history until the prompt finishes, fails or the timeout passes. */
export async function waitForPrompt(
  promptId: string,
  { timeoutMs, intervalMs = 2000, signal }: { timeoutMs: number; intervalMs?: number; signal?: AbortSignal }
) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("The generation was cancelled.")
    try {
      const history = await fetchJson(`${base()}/history/${promptId}`)
      const entry = history[promptId]
      if (entry) {
        const status = entry.status ?? {}
        if (status.status_str === "error") {
          const message = (status.messages ?? [])
            .filter((m: unknown[]) => m[0] === "execution_error")
            .map((m: [string, { exception_message?: string }]) => m[1]?.exception_message)
            .join("; ")
          throw new Error(`ComfyUI failed: ${message || "execution error"}`)
        }
        if (status.completed || entry.outputs) {
          if (status.completed === false) {
            // still running
          } else return entry.outputs as Record<string, Record<string, ComfyFile[]>>
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("ComfyUI failed")) throw error
      // transient poll error: retry
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  // Free the GPU queue from a job we gave up on.
  await fetch(`${base()}/interrupt`, { method: "POST" }).catch(() => {})
  throw new Error("The GPU server did not finish in time.")
}

export async function download(file: ComfyFile) {
  const query = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder ?? "",
    type: file.type ?? "output",
  })
  const response = await fetch(`${base()}/view?${query}`, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(`ComfyUI download failed with ${response.status}.`)
  return new Uint8Array(await response.arrayBuffer())
}

/** Queues a graph, waits, and downloads the first file of one output node. */
export async function runGraph(
  graph: ComfyGraph,
  outputNode: string,
  options: { timeoutMs: number; signal?: AbortSignal }
) {
  const id = await queuePrompt(graph)
  const outputs = await waitForPrompt(id, options)
  const node = outputs?.[outputNode] ?? {}
  const file = (node.images ?? node.videos ?? node.gifs ?? [])[0]
  if (!file) throw new Error("ComfyUI finished without an output file.")
  return download(file)
}

// -------------------------------------------------------------- graphs

/** z-image turbo text-to-image: `_run_z_image` from _rig/media-server.py. */
export function zImageGraph({
  prompt,
  width,
  height,
  seed,
  steps = 8,
  prefix = "openstudio/zimg",
}: {
  prompt: string
  width: number
  height: number
  seed: number
  steps?: number
  prefix?: string
}): ComfyGraph {
  return {
    "28": { class_type: "UnetLoaderGGUF", inputs: { unet_name: "z-image-turbo-Q8_0.gguf" } },
    "11": { class_type: "ModelSamplingAuraFlow", inputs: { model: ["28", 0], shift: 3.0 } },
    "30": {
      class_type: "CLIPLoaderGGUF",
      inputs: { clip_name: "Qwen3-4b-Uncensored-Z-Image-Engineer-V4-Q8_0.gguf", type: "lumina2" },
    },
    "29": { class_type: "VAELoader", inputs: { vae_name: "ae.safetensors" } },
    "27": { class_type: "CLIPTextEncode", inputs: { clip: ["30", 0], text: prompt } },
    "33": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["27", 0] } },
    "13": { class_type: "EmptySD3LatentImage", inputs: { width, height, batch_size: 1 } },
    "3": {
      class_type: "KSampler",
      inputs: {
        model: ["11", 0], positive: ["27", 0], negative: ["33", 0], latent_image: ["13", 0],
        seed, steps, cfg: 1.0, sampler_name: "res_multistep", scheduler: "simple", denoise: 1.0,
      },
    },
    "8": { class_type: "VAEDecode", inputs: { samples: ["3", 0], vae: ["29", 0] } },
    "9": { class_type: "SaveImage", inputs: { images: ["8", 0], filename_prefix: prefix } },
  }
}
export const Z_IMAGE_OUTPUT = "9"

/** Wan 2.2 TI2V 5B image-to-video (proven graph from _rig/SPEC.md). */
export function wanI2vGraph({
  image,
  prompt,
  width,
  height,
  length = 49,
  seed,
  prefix,
}: {
  image: string
  prompt: string
  width: number
  height: number
  length?: number
  seed: number
  prefix: string
}): ComfyGraph {
  return {
    "75": { class_type: "UnetLoaderGGUF", inputs: { unet_name: "Wan2.2-TI2V-5B-Q4_K_M.gguf" } },
    "82": { class_type: "ModelSamplingSD3", inputs: { model: ["75", 0], shift: 8.0 } },
    "71": { class_type: "CLIPLoaderGGUF", inputs: { clip_name: "umt5-xxl-encoder-Q4_K_M.gguf", type: "wan" } },
    "73": { class_type: "VAELoader", inputs: { vae_name: "Wan2.2_VAE.safetensors" } },
    "10": { class_type: "LoadImage", inputs: { image } },
    "11": { class_type: "ImageScale", inputs: { image: ["10", 0], upscale_method: "lanczos", width, height, crop: "center" } },
    "89": { class_type: "CLIPTextEncode", inputs: { clip: ["71", 0], text: prompt } },
    "72": {
      class_type: "CLIPTextEncode",
      inputs: { clip: ["71", 0], text: "blurry, static, low quality, distorted, watermark, text, morphing, deformed" },
    },
    "74": {
      class_type: "Wan22ImageToVideoLatent",
      inputs: { vae: ["73", 0], width, height, length, batch_size: 1, start_image: ["11", 0] },
    },
    "81": {
      class_type: "KSampler",
      inputs: {
        model: ["82", 0], positive: ["89", 0], negative: ["72", 0], latent_image: ["74", 0],
        seed, steps: 12, cfg: 5.0, sampler_name: "uni_pc", scheduler: "simple", denoise: 1.0,
      },
    },
    "87": { class_type: "VAEDecode", inputs: { samples: ["81", 0], vae: ["73", 0] } },
    "88": { class_type: "CreateVideo", inputs: { images: ["87", 0], fps: 24 } },
    "90": { class_type: "SaveVideo", inputs: { video: ["88", 0], filename_prefix: prefix, format: "mp4", codec: "h264" } },
  }
}
export const WAN_OUTPUT = "90"

export function randomSeed() {
  return Math.floor(Math.random() * 2 ** 31)
}
