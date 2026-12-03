/**
 * MoneMoni — balance adjustment validation and delta helpers.
 *
 * Everything in this module is **pure**: no database, no request.
 * Checking that the chosen account exists, is active, and reading its live
 * balance happens in the Server Action instead.
 *
 * Liability sign convention (ARCHITECTURE.md):
 * - For an asset account, the user enters the actual positive (or zero)
 *   current balance.
 * - For a liability account (`isLiability = true`), the user enters the
 *   positive "Actual amount owed", and the server negates it to the signed
 *   target balance before computing the difference.
 */

import { isValidDateKey, todayKey } from "@/lib/dates"
import { centavosToPesoString, parsePesoToCentavosSafe } from "@/lib/money/parse"
import { lookupMessage } from "./errors"

export { lookupMessage }

/** Prefix applied to generated adjustment transaction notes. */
export const ADJUSTMENT_NOTE_PREFIX = "Balance adjustment"

/**
 * Maximum length of the optional user-entered adjustment note.
 *
 * Kept at 240 so `"Balance adjustment — <note>"` always fits comfortably
 * inside `TRANSACTION_NOTE_MAX_LENGTH` (280) if the transaction is later
 * edited in `/transactions/[id]/edit`.
 */
export const ADJUSTMENT_NOTE_MAX_LENGTH = 240

/** Every way a balance adjustment form can fail. */
export const ADJUSTMENT_ERROR_CODES = [
  "account-required",
  "account-invalid",
  "account-archived",
  "balance-required",
  "balance-invalid",
  "balance-negative",
  "date-invalid",
  "note-too-long",
  "no-change",
] as const

export type AdjustmentErrorCode = (typeof ADJUSTMENT_ERROR_CODES)[number]

/** The message shown for each error code. */
export const ADJUSTMENT_ERROR_MESSAGES: Record<AdjustmentErrorCode, string> = {
  "account-required": "Choose an account to adjust.",
  "account-invalid": "Choose a valid account.",
  "account-archived": "Restore this account before adjusting its balance.",
  "balance-required": "Enter the actual current balance.",
  "balance-invalid": "Enter a valid amount, for example 1,250.50.",
  "balance-negative": "Enter a zero or positive amount.",
  "date-invalid": "Enter a real calendar date.",
  "note-too-long": `Notes can be at most ${ADJUSTMENT_NOTE_MAX_LENGTH} characters.`,
  "no-change": "The actual balance already matches the tracked balance.",
}

/** The raw values of the adjustment form, before anything is validated. */
export interface AdjustmentFormValues {
  accountId: string
  /** Raw text of the actual balance (or amount owed) field. */
  actualBalance: string
  /** Optional `YYYY-MM-DD`; defaults to today when empty. */
  date: string
  note: string
}

/** A validated adjustment form submission, ready for the account lookup. */
export interface AdjustmentInput {
  accountId: string
  /** Non-negative magnitude in centavos entered by the user. */
  actualBalance: number
  /** `YYYY-MM-DD` */
  date: string
  note: string | null
}

/** The outcome of validating an adjustment form. */
export type AdjustmentValidationResult =
  | { ok: true; value: AdjustmentInput }
  | { ok: false; code: AdjustmentErrorCode }

/** The calculated adjustment transaction parameters. */
export interface AdjustmentDelta {
  /** Signed target balance in centavos (negative for liabilities). */
  targetBalance: number
  /** Signed difference (`targetBalance - currentBalance`). */
  diff: number
  /** Direction of the adjustment transaction in the ledger. */
  type: "income" | "expense"
  /** Always-positive transaction amount in centavos (`Math.abs(diff)`). */
  amount: number
}

/** The outcome of computing the adjustment delta against the tracked balance. */
export type AdjustmentDeltaResult =
  | { ok: true; value: AdjustmentDelta }
  | { ok: false; code: "no-change" }

/** The result returned by the adjustment Server Action on failure. */
export interface AdjustmentActionResult {
  error: string
  code: AdjustmentErrorCode
}

/**
 * Builds the error result for a failure code using `Object.hasOwn` lookup.
 */
export function adjustmentFailure(code: AdjustmentErrorCode): AdjustmentActionResult {
  const message =
    lookupMessage(ADJUSTMENT_ERROR_MESSAGES, code) ?? ADJUSTMENT_ERROR_MESSAGES["balance-invalid"]
  return { error: message, code }
}

/**
 * Reads the adjustment form fields out of a `FormData`.
 */
export function readAdjustmentFormValues(formData: FormData): AdjustmentFormValues {
  const read = (key: string): string => {
    const value = formData.get(key)
    return typeof value === "string" ? value : ""
  }

  return {
    accountId: read("accountId"),
    actualBalance: read("actualBalance"),
    date: read("date"),
    note: read("note"),
  }
}

/**
 * Validates the adjustment form values.
 *
 * Empty `date` defaults to `defaultDate` (`todayKey()`).
 */
export function validateAdjustment(
  values: AdjustmentFormValues,
  defaultDate: string = todayKey(),
): AdjustmentValidationResult {
  const accountId = values.accountId.trim()

  if (accountId.length === 0) {
    return { ok: false, code: "account-required" }
  }

  const balanceText = values.actualBalance.trim()

  if (balanceText.length === 0) {
    return { ok: false, code: "balance-required" }
  }

  const parsedBalance = parsePesoToCentavosSafe(balanceText)

  // Branch strictly on `result.ok`: ₱0.00 is valid and `0` is falsy.
  if (!parsedBalance.ok) {
    return { ok: false, code: "balance-invalid" }
  }

  if (parsedBalance.value < 0) {
    return { ok: false, code: "balance-negative" }
  }

  const dateText = values.date.trim()

  if (dateText.length > 0 && !isValidDateKey(dateText)) {
    return { ok: false, code: "date-invalid" }
  }

  const date = dateText.length === 0 ? defaultDate : dateText

  const noteText = values.note.trim()

  if (noteText.length > ADJUSTMENT_NOTE_MAX_LENGTH) {
    return { ok: false, code: "note-too-long" }
  }

  return {
    ok: true,
    value: {
      accountId,
      actualBalance: parsedBalance.value,
      date,
      note: noteText.length === 0 ? null : noteText,
    },
  }
}

/**
 * Computes the signed target balance and resulting adjustment transaction.
 *
 * For a liability account, the non-negative `actualAmount` represents the
 * amount owed and is negated to obtain the signed target balance. Returns
 * `"no-change"` when the target equals the current tracked balance.
 */
export function computeAdjustmentDelta(input: {
  actualAmount: number
  currentBalance: number
  isLiability: boolean
}): AdjustmentDeltaResult {
  const targetBalance = input.isLiability
    ? input.actualAmount === 0
      ? 0
      : -input.actualAmount
    : input.actualAmount

  const diff = targetBalance - input.currentBalance

  if (diff === 0) {
    return { ok: false, code: "no-change" }
  }

  return {
    ok: true,
    value: {
      targetBalance,
      diff,
      type: diff > 0 ? "income" : "expense",
      amount: Math.abs(diff),
    },
  }
}

/** Formats the transaction note stored for an adjustment entry. */
export function formatAdjustmentNote(note: string | null): string {
  return note ? `${ADJUSTMENT_NOTE_PREFIX} — ${note}` : ADJUSTMENT_NOTE_PREFIX
}

/** Returns `true` when a transaction note identifies a balance adjustment. */
export function isAdjustmentNote(note: string | null | undefined): boolean {
  const trimmed = note?.trim()
  if (!trimmed) return false
  return trimmed === ADJUSTMENT_NOTE_PREFIX || trimmed.startsWith(`${ADJUSTMENT_NOTE_PREFIX} — `)
}

/** Suggested placeholder string for the actual balance input. */
export function actualBalancePlaceholder(balance: number, isLiability: boolean): string {
  const amount = isLiability ? (balance < 0 ? Math.abs(balance) : 0) : Math.max(balance, 0)
  return centavosToPesoString(amount)
}
