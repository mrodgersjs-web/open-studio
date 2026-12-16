/** OpenAI-compatible speech endpoint (kokoro-82m). Returns WAV bytes. */
export async function speak(text: string, voice: string, { timeoutMs = 300_000 } = {}) {
  const base = (process.env.TTS_BASE_URL ?? "http://100.100.57.82:18093").replace(/\/+$/, "")
  const response = await fetch(`${base}/v1/audio/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "kokoro-82m", input: text, voice, response_format: "wav" }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) {
    throw new Error(`The speech server failed with ${response.status}: ${(await response.text()).slice(0, 300)}`)
  }
  const contentType = response.headers.get("content-type")?.split(";")[0] || "audio/wav"
  return { body: new Uint8Array(await response.arrayBuffer()), contentType }
}
