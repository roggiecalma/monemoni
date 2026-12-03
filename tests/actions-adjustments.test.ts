/**
 * MoneMoni — the balance adjustment Server Action (`lib/actions/adjustments.ts`).
 *
 * Mocks follow `tests/actions-transactions.test.ts`: an in-memory cookie jar
 * and a throwing `redirect()`. Everything else runs against the real test DB.
 */

import { beforeEach, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"

import { adjustAccountBalance } from "@/lib/actions/adjustments"
import { hashPassword } from "@/lib/auth/password"
import { createSession } from "@/lib/auth/session"
import { db } from "@/lib/db/client"
import { getAccountBalances } from "@/lib/db/queries"
import { accounts, categories, transactions } from "@/lib/db/schema"

import { insertAccount, insertCategory, insertTransaction, insertUser, resetDatabase } from "./setup/db"

const { cookieStore } = vi.hoisted(() => {
  interface StoredCookie {
    name: string
    value: string
    options?: Record<string, unknown>
  }

  const cookies = new Map<string, StoredCookie>()

  return {
    cookieStore: {
      get: (name: string): StoredCookie | undefined => cookies.get(name),
      getAll: (): StoredCookie[] => [...cookies.values()],
      has: (name: string): boolean => cookies.has(name),
      set: (name: string, value: string, options?: Record<string, unknown>): void => {
        cookies.set(name, { name, value, options })
      },
      delete: (name: string): void => {
        cookies.delete(name)
      },
      clear: (): void => {
        cookies.clear()
      },
    },
  }
})

vi.mock("next/headers", () => ({
  cookies: async () => cookieStore,
}))

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`)
  },
}))

const CASH = "acct-cash"
const CARD = "acct-card"

function form(fields: Record<string, string>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.append(key, value)
  return data
}

function adjustForm(overrides: Record<string, string> = {}): FormData {
  return form({
    accountId: CASH,
    actualBalance: "1,500.00",
    date: "2026-10-05",
    note: "",
    ...overrides,
  })
}

async function balanceOf(id: string): Promise<number> {
  const rows = await getAccountBalances()
  const row = rows.find((r) => r.id === id)
  if (!row) throw new Error(`no balance for ${id}`)
  return row.balance
}

/** Cash (opening 1,000.00) and Card (liability, owes 500.00), signed in. */
async function authenticate(): Promise<void> {
  await insertUser("user-1", await hashPassword("correct-horse"))
  await insertAccount({ id: CASH, name: "Cash", type: "cash", openingBalance: 100000, sortOrder: 0 })
  await insertAccount({
    id: CARD,
    name: "Card",
    type: "card",
    openingBalance: -50000,
    isLiability: true,
    sortOrder: 1,
  })
  await createSession("user-1")
}

beforeEach(async () => {
  await resetDatabase()
  cookieStore.clear()
})

describe("without a session", () => {
  it("redirects to login and writes nothing", async () => {
    await insertAccount({ id: CASH, name: "Cash", type: "cash", openingBalance: 100000 })

    await expect(adjustAccountBalance(adjustForm())).rejects.toThrow("NEXT_REDIRECT:/login")

    expect(await db.select().from(transactions)).toHaveLength(0)
  })
})

describe("asset account", () => {
  it("actual above tracked creates an income of the difference and redirects", async () => {
    await authenticate()

    await expect(adjustAccountBalance(adjustForm())).rejects.toThrow("NEXT_REDIRECT:/accounts")

    const rows = await db.select().from(transactions)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      type: "income",
      amount: 50000,
      accountId: CASH,
      categoryId: null,
      toAccountId: null,
      date: "2026-10-05",
      note: "Balance adjustment",
    })
    expect(rows[0]!.time).toMatch(/^\d{2}:\d{2}$/)
    expect(await balanceOf(CASH)).toBe(150000)
  })

  it("actual below tracked creates an expense of the difference", async () => {
    await authenticate()

    await expect(adjustAccountBalance(adjustForm({ actualBalance: "400" }))).rejects.toThrow(
      "NEXT_REDIRECT:/accounts",
    )

    const [row] = await db.select().from(transactions)
    expect(row).toMatchObject({ type: "expense", amount: 60000, accountId: CASH })
    expect(await balanceOf(CASH)).toBe(40000)
  })

  it("a zero actual balance expenses everything", async () => {
    await authenticate()

    await expect(adjustAccountBalance(adjustForm({ actualBalance: "0" }))).rejects.toThrow(
      "NEXT_REDIRECT:/accounts",
    )

    expect(await balanceOf(CASH)).toBe(0)
  })

  it("accounts for existing transactions when computing the difference", async () => {
    await authenticate()
    await insertTransaction({ id: "t1", date: "2026-10-01", type: "expense", amount: 25000, accountId: CASH })
    await insertTransaction({ id: "t2", date: "2026-10-02", type: "income", amount: 5000, accountId: CASH })
    await insertTransaction({
      id: "t3",
      date: "2026-10-03",
      type: "transfer",
      amount: 10000,
      accountId: CASH,
      toAccountId: CARD,
    })
    // tracked: 100000 - 25000 + 5000 - 10000 = 70000
    expect(await balanceOf(CASH)).toBe(70000)

    await expect(adjustAccountBalance(adjustForm({ actualBalance: "1,000.00" }))).rejects.toThrow(
      "NEXT_REDIRECT:/accounts",
    )

    const adjustment = (await db.select().from(transactions)).find((t) => t.note?.startsWith("Balance adjustment"))
    expect(adjustment).toMatchObject({ type: "income", amount: 30000 })
    expect(await balanceOf(CASH)).toBe(100000)
  })

  it("adjusting one account leaves the others untouched", async () => {
    await authenticate()
    const cardBefore = await balanceOf(CARD)

    await expect(adjustAccountBalance(adjustForm())).rejects.toThrow("NEXT_REDIRECT:/accounts")

    expect(await balanceOf(CARD)).toBe(cardBefore)
  })
})

describe("liability account", () => {
  it("owing more creates an expense and the balance matches the negated actual amount", async () => {
    await authenticate()

    await expect(
      adjustAccountBalance(adjustForm({ accountId: CARD, actualBalance: "800.00" })),
    ).rejects.toThrow("NEXT_REDIRECT:/accounts")

    const [row] = await db.select().from(transactions)
    expect(row).toMatchObject({ type: "expense", amount: 30000, accountId: CARD })
    expect(await balanceOf(CARD)).toBe(-80000)
  })

  it("owing less creates an income", async () => {
    await authenticate()

    await expect(
      adjustAccountBalance(adjustForm({ accountId: CARD, actualBalance: "200" })),
    ).rejects.toThrow("NEXT_REDIRECT:/accounts")

    const [row] = await db.select().from(transactions)
    expect(row).toMatchObject({ type: "income", amount: 30000, accountId: CARD })
    expect(await balanceOf(CARD)).toBe(-20000)
  })

  it("owing nothing clears the debt", async () => {
    await authenticate()

    await expect(
      adjustAccountBalance(adjustForm({ accountId: CARD, actualBalance: "0.00" })),
    ).rejects.toThrow("NEXT_REDIRECT:/accounts")

    const [row] = await db.select().from(transactions)
    expect(row).toMatchObject({ type: "income", amount: 50000 })
    expect(await balanceOf(CARD)).toBe(0)
  })

  it("rejects a no-change amount owed", async () => {
    await authenticate()

    expect(await adjustAccountBalance(adjustForm({ accountId: CARD, actualBalance: "500" }))).toEqual({
      code: "no-change",
      error: "The actual balance already matches the tracked balance.",
    })
    expect(await db.select().from(transactions)).toHaveLength(0)
  })

  it("rejects a negative amount owed", async () => {
    await authenticate()

    expect(await adjustAccountBalance(adjustForm({ accountId: CARD, actualBalance: "-500" }))).toMatchObject({
      code: expect.stringMatching(/^balance-(negative|invalid)$/),
    })
    expect(await db.select().from(transactions)).toHaveLength(0)
  })
})

describe("rejections", () => {
  it("rejects no-change and writes nothing (never a 0-amount transaction)", async () => {
    await authenticate()

    expect(await adjustAccountBalance(adjustForm({ actualBalance: "1,000.00" }))).toMatchObject({
      code: "no-change",
    })
    expect(await db.select().from(transactions)).toHaveLength(0)
  })

  it("rejects a second identical adjustment as no-change", async () => {
    await authenticate()

    await expect(adjustAccountBalance(adjustForm())).rejects.toThrow("NEXT_REDIRECT:/accounts")
    expect(await adjustAccountBalance(adjustForm())).toMatchObject({ code: "no-change" })
    expect(await db.select().from(transactions)).toHaveLength(1)
  })

  it("rejects a missing account id", async () => {
    await authenticate()

    expect(await adjustAccountBalance(adjustForm({ accountId: "" }))).toMatchObject({
      code: "account-required",
    })
  })

  it("rejects an unknown account", async () => {
    await authenticate()

    expect(await adjustAccountBalance(adjustForm({ accountId: "ghost" }))).toMatchObject({
      code: "account-invalid",
    })
    expect(await db.select().from(transactions)).toHaveLength(0)
  })

  it("rejects an archived account", async () => {
    await authenticate()
    await db.update(accounts).set({ archived: true }).where(eq(accounts.id, CASH))

    expect(await adjustAccountBalance(adjustForm())).toMatchObject({ code: "account-archived" })
    expect(await db.select().from(transactions)).toHaveLength(0)
  })

  it.each([
    ["balance-required", { actualBalance: "" }],
    ["balance-invalid", { actualBalance: "1,23" }],
    ["balance-invalid", { actualBalance: "abc" }],
    ["date-invalid", { date: "2026-02-31" }],
    ["note-too-long", { note: "n".repeat(241) }],
  ] as const)("rejects an invalid form with %s and writes nothing", async (code, overrides) => {
    await authenticate()

    expect(await adjustAccountBalance(adjustForm({ ...overrides }))).toMatchObject({ code })
    expect(await db.select().from(transactions)).toHaveLength(0)
  })

  it("rejects a negative asset balance", async () => {
    await authenticate()

    const result = await adjustAccountBalance(adjustForm({ actualBalance: "-1" }))
    expect(result).toHaveProperty("code")
    expect(await db.select().from(transactions)).toHaveLength(0)
  })
})

describe("note and date", () => {
  it("prefixes a user note", async () => {
    await authenticate()

    await expect(adjustAccountBalance(adjustForm({ note: "  Counted wallet " }))).rejects.toThrow(
      "NEXT_REDIRECT:/accounts",
    )

    const [row] = await db.select().from(transactions)
    expect(row?.note).toBe("Balance adjustment — Counted wallet")
  })

  it("accepts a note of exactly 240 characters", async () => {
    await authenticate()

    await expect(adjustAccountBalance(adjustForm({ note: "n".repeat(240) }))).rejects.toThrow(
      "NEXT_REDIRECT:/accounts",
    )
    expect(await db.select().from(transactions)).toHaveLength(1)
  })

  it("defaults the date to today when blank", async () => {
    await authenticate()

    await expect(adjustAccountBalance(adjustForm({ date: "" }))).rejects.toThrow("NEXT_REDIRECT:/accounts")

    const [row] = await db.select().from(transactions)
    expect(row?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe("Others category assignment", () => {
  async function seedOthers(): Promise<void> {
    await insertCategory({ id: "cat-food", name: "Food", kind: "expense" })
    await insertCategory({ id: "cat-oth-exp", name: "Others", kind: "expense" })
    await insertCategory({ id: "cat-oth-inc", name: "Others", kind: "income" })
  }

  it("an expense adjustment gets the expense Others category", async () => {
    await authenticate()
    await seedOthers()

    await expect(adjustAccountBalance(adjustForm({ actualBalance: "400" }))).rejects.toThrow(
      "NEXT_REDIRECT:/accounts",
    )

    const [row] = await db.select().from(transactions)
    expect(row).toMatchObject({ type: "expense", categoryId: "cat-oth-exp" })
  })

  it("an income adjustment gets the income Others category", async () => {
    await authenticate()
    await seedOthers()

    await expect(adjustAccountBalance(adjustForm())).rejects.toThrow("NEXT_REDIRECT:/accounts")

    const [row] = await db.select().from(transactions)
    expect(row).toMatchObject({ type: "income", categoryId: "cat-oth-inc" })
  })

  it("liability adjustments are categorised by their resulting direction", async () => {
    await authenticate()
    await seedOthers()

    await expect(
      adjustAccountBalance(adjustForm({ accountId: CARD, actualBalance: "800" })),
    ).rejects.toThrow("NEXT_REDIRECT:/accounts")
    await expect(
      adjustAccountBalance(adjustForm({ accountId: CARD, actualBalance: "100" })),
    ).rejects.toThrow("NEXT_REDIRECT:/accounts")

    const rows = await db.select().from(transactions)
    expect(rows.find((r) => r.type === "expense")?.categoryId).toBe("cat-oth-exp")
    expect(rows.find((r) => r.type === "income")?.categoryId).toBe("cat-oth-inc")
  })

  it("matches the name case-insensitively and ignoring whitespace", async () => {
    await authenticate()
    await insertCategory({ id: "cat-oth-exp", name: "  oTHers ", kind: "expense" })

    await expect(adjustAccountBalance(adjustForm({ actualBalance: "400" }))).rejects.toThrow(
      "NEXT_REDIRECT:/accounts",
    )

    expect((await db.select().from(transactions))[0]?.categoryId).toBe("cat-oth-exp")
  })

  it("prefers an active Others category over an archived one", async () => {
    await authenticate()
    await insertCategory({ id: "cat-old", name: "Others", kind: "expense", sortOrder: 0 })
    await insertCategory({ id: "cat-new", name: "Others", kind: "expense", sortOrder: 5 })
    await db.update(categories).set({ archived: true }).where(eq(categories.id, "cat-old"))

    await expect(adjustAccountBalance(adjustForm({ actualBalance: "400" }))).rejects.toThrow(
      "NEXT_REDIRECT:/accounts",
    )

    expect((await db.select().from(transactions))[0]?.categoryId).toBe("cat-new")
  })

  it("falls back to an archived Others category when no active one exists", async () => {
    await authenticate()
    await insertCategory({ id: "cat-old", name: "Others", kind: "expense" })
    await db.update(categories).set({ archived: true }).where(eq(categories.id, "cat-old"))

    await expect(adjustAccountBalance(adjustForm({ actualBalance: "400" }))).rejects.toThrow(
      "NEXT_REDIRECT:/accounts",
    )

    expect((await db.select().from(transactions))[0]?.categoryId).toBe("cat-old")
  })

  it("never assigns an Others category of the wrong kind", async () => {
    await authenticate()
    // Only an income "Others" exists, but the adjustment is an expense.
    await insertCategory({ id: "cat-oth-inc", name: "Others", kind: "income" })

    await expect(adjustAccountBalance(adjustForm({ actualBalance: "400" }))).rejects.toThrow(
      "NEXT_REDIRECT:/accounts",
    )

    const [row] = await db.select().from(transactions)
    expect(row).toMatchObject({ type: "expense", categoryId: null })
  })

  it("leaves the category null when no Others category exists", async () => {
    await authenticate()
    await insertCategory({ id: "cat-food", name: "Food", kind: "expense" })

    await expect(adjustAccountBalance(adjustForm({ actualBalance: "400" }))).rejects.toThrow(
      "NEXT_REDIRECT:/accounts",
    )

    expect((await db.select().from(transactions))[0]?.categoryId).toBeNull()
  })

  it("does not change the resulting balance", async () => {
    await authenticate()
    await seedOthers()

    await expect(adjustAccountBalance(adjustForm({ actualBalance: "400" }))).rejects.toThrow(
      "NEXT_REDIRECT:/accounts",
    )

    expect(await balanceOf(CASH)).toBe(40000)
  })
})
