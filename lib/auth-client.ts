"use client"

const operator = {
  isLoaded: true,
  isSignedIn: true,
  orgId: "rig",
  userId: "rig-operator",
} as const

export function useAuth() {
  return operator
}
