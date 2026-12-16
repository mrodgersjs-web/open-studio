export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Settles what a previous process left pending and starts the upload sweep.
    const { startRunner } = await import("./lib/runner")
    await startRunner()
  }
}
