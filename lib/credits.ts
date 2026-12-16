import { desc, eq, sql } from "drizzle-orm"

import { getDb } from "@/lib/db"
import { creditLedger } from "@/lib/db/schema"

/** No paid plans on the self-hosted build; kept for source compatibility. */
export const PLAN_CREDITS: Record<string, number> = {}

/** The one organization of this build, granted this once, on first read. */
const INITIAL_GRANT = { orgId: "rig", amount: 1_000_000, key: "rig-initial-grant" }

type Db = ReturnType<typeof getDb>
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

export class InsufficientCreditsError extends Error {
  constructor(
    public balance: number,
    public cost: number
  ) {
    super(`This needs ${cost} credits and your organization has ${balance}.`)
  }
}

async function ensureInitialGrant(orgId: string, db: Db | Tx) {
  if (orgId !== INITIAL_GRANT.orgId) return
  await db
    .insert(creditLedger)
    .values({
      orgId,
      type: "grant",
      amount: INITIAL_GRANT.amount,
      description: "Self-hosted operator credits",
      key: INITIAL_GRANT.key,
    })
    .onConflictDoNothing({ target: creditLedger.key })
}

export async function getBalance(orgId: string, db: Db | Tx = getDb()) {
  await ensureInitialGrant(orgId, db)
  const [row] = await db
    .select({ balance: sql<number>`coalesce(sum(${creditLedger.amount}), 0)::int` })
    .from(creditLedger)
    .where(eq(creditLedger.orgId, orgId))
  return row.balance
}

/** Records the charge inside `tx`. Nothing is blocked by billing. */
export async function charge(
  tx: Tx,
  entry: {
    orgId: string
    userId: string
    generationId: string
    credits: number
    description: string
  }
) {
  await ensureInitialGrant(entry.orgId, tx)
  await tx.insert(creditLedger).values({
    orgId: entry.orgId,
    userId: entry.userId,
    type: "charge",
    amount: -entry.credits,
    description: entry.description,
    generationId: entry.generationId,
    key: `charge:${entry.generationId}`,
  })
}

/** Gives back what a generation was charged. Idempotent by key. */
export async function refund(
  generation: { id: string; orgId: string; userId: string; credits: number },
  db: Db | Tx = getDb()
) {
  if (generation.credits <= 0) return
  await db
    .insert(creditLedger)
    .values({
      orgId: generation.orgId,
      userId: generation.userId,
      type: "refund",
      amount: generation.credits,
      description: "Refund for a failed generation",
      generationId: generation.id,
      key: `refund:${generation.id}`,
    })
    .onConflictDoNothing({ target: creditLedger.key })
}

/** No subscriptions here: there is never a paid plan. */
export async function syncPlanCredits(_orgId: string): Promise<{ name: string; credits: number } | null> {
  return null
}

/** The organization's most recent ledger entries, newest first. */
export function listLedger(orgId: string, limit = 100) {
  return getDb()
    .select()
    .from(creditLedger)
    .where(eq(creditLedger.orgId, orgId))
    .orderBy(desc(creditLedger.createdAt))
    .limit(limit)
}
