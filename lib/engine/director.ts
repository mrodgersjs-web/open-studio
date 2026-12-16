/**
 * Optional prompt writer on any OpenAI-compatible chat endpoint. Returns null
 * when DIRECTOR_BASE_URL is unset or the call fails, so callers fall back to
 * their templates.
 */
export async function direct(instructions: string, prompt: string): Promise<string | null> {
  const base = process.env.DIRECTOR_BASE_URL
  if (!base) return null
  try {
    const response = await fetch(`${base.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(process.env.DIRECTOR_API_KEY ? { Authorization: `Bearer ${process.env.DIRECTOR_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        model: process.env.DIRECTOR_MODEL ?? "default",
        messages: [
          { role: "system", content: instructions },
          { role: "user", content: prompt },
        ],
        temperature: 0.7,
      }),
      signal: AbortSignal.timeout(60_000),
    })
    if (!response.ok) return null
    const data = await response.json()
    const text = data?.choices?.[0]?.message?.content
    return typeof text === "string" && text.trim() ? text.trim() : null
  } catch (error) {
    console.warn("Director call failed, using the template", error)
    return null
  }
}
