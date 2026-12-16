/**
 * The member behind a request. This build runs for one operator on a private
 * network with no login, so every request is the operator in the "rig"
 * organization. `error` stays in the shape so route handlers need no change.
 */
export async function requireMember(): Promise<{
  userId: string
  orgId: string
  error?: Response
}> {
  return { userId: "rig-operator", orgId: "rig" }
}
