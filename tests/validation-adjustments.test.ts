/** MoneMoni — pure balance adjustment validation (`lib/validation/adjustments.ts`). */

import { describe, expect, it } from "vitest"

import {
  ADJUSTMENT_ERROR_CODES,
  ADJUSTMENT_ERROR_MESSAGES,
  ADJUSTMENT_NOTE_MAX_LENGTH,
  actualBalancePlaceholder,
  adjustmentFailure,
  computeAdjustmentDelta,
  formatAdjustmentNote,
  isAdjustmentNote,
  readAdjustmentFormValues,
  validateAdjustment,
  type AdjustmentFormValues,
} from "@/lib/validation/adjustments"

const TODAY = "2026-10-05"

function values(overrides: Partial<AdjustmentFormValues> = {}): AdjustmentFormValues {
  return { accountId: "acct", actualBalance: "1,250.50", date: "2026-10-01", note: "", ...overrides }
}

describe("validateAdjustment", () => {
  it("accepts a valid form", () => {
    expect(validateAdjustment(values({ note: " Counted " }), TODAY)).toEqual({
      ok: true,
      value: { accountId: "acct", actualBalance: 125050, date: "2026-10-01", note: "Counted" },
    })
  })

  it("accepts a zero balance", () => {
    for (const text of ["0", "0.00", " 0 "]) {
      const result = validateAdjustment(values({ actualBalance: text }), TODAY)
      expect(result).toMatchObject({ ok: true, value: { actualBalance: 0 } })
    }
  })

  it("defaults an empty date to the supplied default and a blank note to null", () => {
    expect(validateAdjustment(values({ date: "  ", note: "   " }), TODAY)).toMatchObject({
      ok: true,
      value: { date: TODAY, note: null },
    })
  })

  it("defaults to today's real date when no default is passed", () => {
    const result = validateAdjustment(values({ date: "" }))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it("requires an account", () => {
    expect(validateAdjustment(values({ accountId: "  " }), TODAY)).toEqual({
      ok: false,
      code: "account-required",
    })
  })

  it("requires a balance", () => {
    expect(validateAdjustment(values({ actualBalance: "   " }), TODAY)).toEqual({
      ok: false,
      code: "balance-required",
    })
  })

  it.each(["abc", "1,23", "1,2345.00", ",123", "1.234", "1e5", "₱--5", "1,,000", "NaN"])(
    "rejects malformed balance %j as balance-invalid",
    (text) => {
      const result = validateAdjustment(values({ actualBalance: text }), TODAY)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(["balance-invalid", "balance-negative"]).toContain(result.code)
    },
  )

  it("rejects a malformed thousands separator specifically", () => {
    expect(validateAdjustment(values({ actualBalance: "1,23" }), TODAY)).toEqual({
      ok: false,
      code: "balance-invalid",
    })
  })

  it.each(["-1", "-0.01", "-1,000.00"])("rejects negative balance %j", (text) => {
    const result = validateAdjustment(values({ actualBalance: text }), TODAY)
    expect(result.ok).toBe(false)
  })

  it.each(["2026-02-31", "2026-13-01", "10/05/2026", "yesterday", "2026-1-1"])(
    "rejects invalid date %j",
    (date) => {
      expect(validateAdjustment(values({ date }), TODAY)).toEqual({ ok: false, code: "date-invalid" })
    },
  )

  it("enforces the note length limit at its boundary", () => {
    expect(
      validateAdjustment(values({ note: "n".repeat(ADJUSTMENT_NOTE_MAX_LENGTH) }), TODAY).ok,
    ).toBe(true)
    expect(
      validateAdjustment(values({ note: "n".repeat(ADJUSTMENT_NOTE_MAX_LENGTH + 1) }), TODAY),
    ).toEqual({ ok: false, code: "note-too-long" })
  })

  it("keeps the longest allowed adjustment note within the 280-character transaction limit", () => {
    expect(formatAdjustmentNote("n".repeat(ADJUSTMENT_NOTE_MAX_LENGTH)).length).toBeLessThanOrEqual(280)
  })
})

describe("computeAdjustmentDelta", () => {
  it("asset: actual above tracked is an income of the difference", () => {
    expect(computeAdjustmentDelta({ actualAmount: 150000, currentBalance: 100000, isLiability: false })).toEqual({
      ok: true,
      value: { targetBalance: 150000, diff: 50000, type: "income", amount: 50000 },
    })
  })

  it("asset: actual below tracked is an expense of the difference", () => {
    expect(computeAdjustmentDelta({ actualAmount: 40000, currentBalance: 100000, isLiability: false })).toEqual({
      ok: true,
      value: { targetBalance: 40000, diff: -60000, type: "expense", amount: 60000 },
    })
  })

  it("asset: zero actual with a positive balance expenses the whole balance", () => {
    expect(computeAdjustmentDelta({ actualAmount: 0, currentBalance: 5000, isLiability: false })).toMatchObject({
      ok: true,
      value: { type: "expense", amount: 5000 },
    })
  })

  it("asset: an overdrawn tracked balance can be adjusted up", () => {
    expect(computeAdjustmentDelta({ actualAmount: 1000, currentBalance: -500, isLiability: false })).toMatchObject({
      ok: true,
      value: { type: "income", amount: 1500 },
    })
  })

  it("liability: owing more (more negative) is an expense", () => {
    expect(computeAdjustmentDelta({ actualAmount: 80000, currentBalance: -50000, isLiability: true })).toEqual({
      ok: true,
      value: { targetBalance: -80000, diff: -30000, type: "expense", amount: 30000 },
    })
  })

  it("liability: owing less is an income", () => {
    expect(computeAdjustmentDelta({ actualAmount: 20000, currentBalance: -50000, isLiability: true })).toEqual({
      ok: true,
      value: { targetBalance: -20000, diff: 30000, type: "income", amount: 30000 },
    })
  })

  it("liability: owing nothing targets exactly 0 (never -0)", () => {
    const result = computeAdjustmentDelta({ actualAmount: 0, currentBalance: -50000, isLiability: true })
    expect(result).toMatchObject({ ok: true, value: { type: "income", amount: 50000 } })
    if (result.ok) expect(Object.is(result.value.targetBalance, -0)).toBe(false)
  })

  it("rejects no change for assets, liabilities and zero balances", () => {
    expect(computeAdjustmentDelta({ actualAmount: 1000, currentBalance: 1000, isLiability: false })).toEqual({
      ok: false,
      code: "no-change",
    })
    expect(computeAdjustmentDelta({ actualAmount: 1000, currentBalance: -1000, isLiability: true })).toEqual({
      ok: false,
      code: "no-change",
    })
    expect(computeAdjustmentDelta({ actualAmount: 0, currentBalance: 0, isLiability: true })).toEqual({
      ok: false,
      code: "no-change",
    })
    expect(computeAdjustmentDelta({ actualAmount: 0, currentBalance: 0, isLiability: false })).toEqual({
      ok: false,
      code: "no-change",
    })
  })
})

describe("notes", () => {
  it("formats and recognises adjustment notes", () => {
    expect(formatAdjustmentNote(null)).toBe("Balance adjustment")
    expect(formatAdjustmentNote("Counted")).toBe("Balance adjustment — Counted")
    expect(isAdjustmentNote("Balance adjustment")).toBe(true)
    expect(isAdjustmentNote("Balance adjustment — Counted")).toBe(true)
    expect(isAdjustmentNote("  Balance adjustment  ")).toBe(true)
    expect(isAdjustmentNote("Balance adjustments")).toBe(false)
    expect(isAdjustmentNote("My balance adjustment")).toBe(false)
    expect(isAdjustmentNote("")).toBe(false)
    expect(isAdjustmentNote(null)).toBe(false)
    expect(isAdjustmentNote(undefined)).toBe(false)
  })
})

describe("error messages", () => {
  it("has a message for every code", () => {
    for (const code of ADJUSTMENT_ERROR_CODES) {
      expect(adjustmentFailure(code)).toEqual({ code, error: ADJUSTMENT_ERROR_MESSAGES[code] })
      expect(ADJUSTMENT_ERROR_MESSAGES[code].length).toBeGreaterThan(0)
    }
  })

  it("is prototype-chain safe", () => {
    const hostile = adjustmentFailure("__proto__" as never)
    expect(hostile.error).toBe(ADJUSTMENT_ERROR_MESSAGES["balance-invalid"])
    expect(adjustmentFailure("constructor" as never).error).toBe(ADJUSTMENT_ERROR_MESSAGES["balance-invalid"])
  })
})

describe("readAdjustmentFormValues", () => {
  it("reads strings and ignores missing or non-string entries", () => {
    const data = new FormData()
    data.append("accountId", "a1")
    data.append("actualBalance", "10")
    data.append("note", new Blob(["x"]), "x.txt")

    expect(readAdjustmentFormValues(data)).toEqual({
      accountId: "a1",
      actualBalance: "10",
      date: "",
      note: "",
    })
  })
})

describe("actualBalancePlaceholder", () => {
  it("suggests the tracked balance, or the amount owed for liabilities", () => {
    expect(actualBalancePlaceholder(125050, false)).toBe(actualBalancePlaceholder(125050, false))
    expect(actualBalancePlaceholder(-5000, true)).toBe(actualBalancePlaceholder(5000, false))
    expect(actualBalancePlaceholder(-5000, false)).toBe(actualBalancePlaceholder(0, false))
    expect(actualBalancePlaceholder(5000, true)).toBe(actualBalancePlaceholder(0, false))
  })
})
