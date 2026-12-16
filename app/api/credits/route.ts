import { getBalance, listLedger, syncPlanCredits } from "@/lib/credits"
import { requireMember } from "@/lib/server/session"

/** The organization's credit balance and recent ledger entries. */
export async function GET(request: Request) {
  const member = await requireMember()
  if (member.error) return member.error

  // No paid plans on the self-hosted build.
  const plan = await syncPlanCredits(member.orgId)

  const withLedger = new URL(request.url).searchParams.has("ledger")
  const [balance, ledger] = await Promise.all([
    getBalance(member.orgId),
    withLedger ? listLedger(member.orgId) : undefined,
  ])

  return Response.json({
    balance,
    plan,
    ledger: ledger?.map((entry) => ({
      id: entry.id,
      type: entry.type,
      amount: entry.amount,
      description: entry.description,
      userId: entry.userId,
      createdAt: entry.createdAt.getTime(),
    })),
  })
}
