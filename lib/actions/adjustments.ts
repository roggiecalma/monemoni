"use server"
/**
 * MoneMoni — balance adjustment Server Action.
 *
 * Follows the project action pattern: `requireSession()` first, then pure
 * validation, then database checks (`getAccountById` + `getAccountBalances`),
 * then inserting a single income or expense adjustment transaction, and
 * finally `redirect("/accounts")` (post/redirect/get).
 */

import { and, asc, eq, sql } from "drizzle-orm"
import { redirect } from "next/navigation"

import { requireSession } from "@/lib/auth/session"
import { nowTimeKey } from "@/lib/dates"
import { db } from "@/lib/db/client"
import { getAccountBalances, getAccountById } from "@/lib/db/queries"
import { categories, transactions } from "@/lib/db/schema"
import {
  adjustmentFailure,
  computeAdjustmentDelta,
  formatAdjustmentNote,
  readAdjustmentFormValues,
  validateAdjustment,
  type AdjustmentActionResult,
} from "@/lib/validation/adjustments"

/**
 * Finds the `"Others"` category matching the transaction direction (`income` or
 * `expense`), preferring an active (`archived = false`) category first and
 * falling back to `null` if none exists.
 */
async function findAdjustmentCategoryId(kind: "income" | "expense"): Promise<string | null> {
  const rows = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.kind, kind), eq(sql`lower(trim(${categories.name}))`, "others")))
    .orderBy(asc(categories.archived), asc(categories.sortOrder), asc(categories.createdAt))
    .limit(1)

  return rows[0]?.id ?? null
}

/**
 * Adjusts an active account's tracked balance to match its actual balance
 * by inserting a single income or expense transaction for the difference.
 *
 * Returns an error result on validation failure or when there is no
 * difference (`"no-change"`). On success, inserts the transaction and
 * redirects to `/accounts`.
 */
export async function adjustAccountBalance(formData: FormData): Promise<AdjustmentActionResult> {
  await requireSession()

  const validation = validateAdjustment(readAdjustmentFormValues(formData))

  if (!validation.ok) {
    return adjustmentFailure(validation.code)
  }

  const { accountId, actualBalance, date, note } = validation.value

  const account = await getAccountById(accountId)

  if (!account) {
    return adjustmentFailure("account-invalid")
  }

  if (account.archived) {
    return adjustmentFailure("account-archived")
  }

  const balances = await getAccountBalances()
  const tracked = balances.find((balance) => balance.id === account.id)

  if (!tracked) {
    return adjustmentFailure("account-invalid")
  }

  const plan = computeAdjustmentDelta({
    actualAmount: actualBalance,
    currentBalance: tracked.balance,
    isLiability: account.isLiability,
  })

  if (!plan.ok) {
    return adjustmentFailure(plan.code)
  }

  const categoryId = await findAdjustmentCategoryId(plan.value.type)
  const now = Date.now()

  await db.insert(transactions).values({
    id: crypto.randomUUID(),
    date,
    time: nowTimeKey(),
    type: plan.value.type,
    amount: plan.value.amount,
    accountId: account.id,
    categoryId,
    toAccountId: null,
    note: formatAdjustmentNote(note),
    createdAt: now,
    updatedAt: now,
  })

  redirect("/accounts")
}
