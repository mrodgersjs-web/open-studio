// Applies drizzle/*.sql in journal order with the `postgres` package only, so
// the runtime image needs no drizzle-kit. Compatible with drizzle-kit's
// __drizzle_migrations bookkeeping (hash = sha256 of the file).
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import postgres from "postgres"

const dir = process.env.MIGRATIONS_DIR ?? path.join(process.cwd(), "drizzle")
const url = process.env.DATABASE_URL
if (!url) throw new Error("DATABASE_URL is not set.")

const sql = postgres(url, { max: 1, onnotice: () => {} })
try {
  const journal = JSON.parse(await readFile(path.join(dir, "meta/_journal.json"), "utf8"))
  await sql`create schema if not exists drizzle`
  await sql`create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`
  const done = new Set((await sql`select hash from drizzle.__drizzle_migrations`).map((r) => r.hash))
  for (const entry of journal.entries) {
    const text = await readFile(path.join(dir, `${entry.tag}.sql`), "utf8")
    const hash = createHash("sha256").update(text).digest("hex")
    if (done.has(hash)) continue
    const statements = text.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)
    await sql.begin(async (tx) => {
      for (const statement of statements) await tx.unsafe(statement)
      await tx`insert into drizzle.__drizzle_migrations (hash, created_at) values (${hash}, ${entry.when})`
    })
    console.log(`migrated ${entry.tag}`)
  }
} finally {
  await sql.end()
}
