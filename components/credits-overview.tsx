"use client"

import { useEffect, useState } from "react"

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatCredits } from "@/lib/catalog"
import { formatTimestamp } from "@/components/studio/job-meta"
import { cn } from "@/lib/utils"

type Entry = {
  id: string
  type: "grant" | "charge" | "refund"
  amount: number
  description: string
  createdAt: number
}

type Overview = {
  balance: number
  ledger: Entry[]
}

const ACTIONS = { grant: "Added", charge: "Spent", refund: "Refunded" }

function formatAmount(amount: number) {
  return `${amount < 0 ? "−" : "+"}${formatCredits(Math.abs(amount))}`
}

/** Local usage ledger. */
export function CreditsOverview() {
  const [overview, setOverview] = useState<Overview | null>(null)

  useEffect(() => {
    let current = true
    void fetch("/api/credits?ledger")
      .then((response) => (response.ok ? response.json() : null))
      .then((result) => {
        if (current) setOverview(result)
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [])

  if (!overview) return <Spinner className="size-6 text-muted-foreground" />

  const { balance, ledger } = overview

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Usage history</CardTitle>
          <CardDescription>{balance.toLocaleString()} credits left</CardDescription>
        </CardHeader>
        <CardContent>
          {ledger.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">
              Your usage will appear here.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Credits</TableHead>
                  <TableHead>For</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead className="text-right">Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ledger.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell
                      className={cn(
                        "font-semibold",
                        entry.type !== "charge" && "text-primary"
                      )}
                    >
                      {formatAmount(entry.amount)}
                    </TableCell>
                    <TableCell>{entry.description}</TableCell>
                    <TableCell className="text-soft">
                      {ACTIONS[entry.type]}
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      {formatTimestamp(entry.createdAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  )
}
