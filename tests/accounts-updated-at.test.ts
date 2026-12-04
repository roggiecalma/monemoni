/**
 * MoneMoni — "last updated" timestamps on accounts.
 *
 * Covers `formatDateTime`, the `lastUpdatedAt` computation in
 * `getAccountBalances()`, the Server Actions that touch it, and the rendered
 * "Updated ..." text of the account screens.
 */

import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { eq } from "drizzle-orm"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { SortableAccountList } from "@/components/accounts/SortableAccountList"
import {
  archiveAccount,
  reorderAccounts,
  restoreAccount,
  updateAccount,
} from "@/lib/actions/accounts"
import { deleteContribution } from "@/lib/actions/goals"
import { deleteTransaction } from "@/lib/actions/transactions"
import { hashPassword } from "@/lib/auth/password"
import { createSession } from "@/lib/auth/session"
import { db } from "@/lib/db/client"
import { getAccountBalances, touchAccountsUpdatedAt } from "@/lib/db/queries"
import { accounts, goalContributions, settings, transactions } from "@/lib/db/schema"
import { formatDateTime } from "@/lib/money/format"

import {
  insertAccount,
  insertSavingsGoal,
  insertTransaction,
  insertUser,
  resetDatabase,
} from "./setup/db"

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
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
}))

const CASH = "acct-cash"
const BANK = "acct-bank"
const GOAL = "goal-1"

/** A fixed, recent-looking creation time for accounts (epoch ms). */
const CREATED = 1_700_000_000_000

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8")

function formData(fields: Record<string, string>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    data.append(key, value)
  }
  return data
}

async function insertAccounts(): Promise<void> {
  await insertAccount({ id: CASH, name: "Cash", type: "cash", sortOrder: 0 })
  await insertAccount({ id: BANK, name: "Bank", type: "bank", sortOrder: 1 })
  await db.update(accounts).set({ createdAt: CREATED })
}

async function authenticate(): Promise<void> {
  await insertUser("user-1", await hashPassword("correct-horse"))
  await insertAccounts()
  await createSession("user-1")
}

async function lastUpdated(id: string): Promise<number> {
  const balances = await getAccountBalances()
  const found = balances.find((balance) => balance.id === id)
  if (!found) throw new Error(`no balance for ${id}`)
  return found.lastUpdatedAt
}

async function expectRedirect(promise: Promise<unknown>, path: string): Promise<void> {
  await expect(promise).rejects.toThrow(`NEXT_REDIRECT:${path}`)
}

beforeEach(async () => {
  await resetDatabase()
  cookieStore.clear()
})

describe("formatDateTime", () => {
  it("formats in Asia/Manila by default", () => {
    // 2026-12-04 12:23 UTC is 8:23 PM in Manila (UTC+8).
    expect(formatDateTime(Date.UTC(2026, 11, 4, 12, 23))).toBe("Dec 4, 2026 · 8:23 PM")
  })

  it("rolls the date over when Manila is already on the next day", () => {
    // 16:00 UTC is midnight of the next day in Manila.
    expect(formatDateTime(Date.UTC(2026, 11, 4, 16, 0))).toBe("Dec 5, 2026 · 12:00 AM")
  })

  it("shows noon as 12:00 PM and late night correctly", () => {
    expect(formatDateTime(Date.UTC(2026, 0, 15, 4, 0))).toBe("Jan 15, 2026 · 12:00 PM")
    expect(formatDateTime(Date.UTC(2026, 0, 15, 15, 59))).toBe("Jan 15, 2026 · 11:59 PM")
  })

  it("honours an explicit time zone", () => {
    const stamp = Date.UTC(2026, 11, 4, 12, 23)
    expect(formatDateTime(stamp, "UTC")).toBe("Dec 4, 2026 · 12:23 PM")
    expect(formatDateTime(stamp, "America/New_York")).toBe("Dec 4, 2026 · 7:23 AM")
  })

  it.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
  ])("returns an empty string for %s", (_label, value) => {
    expect(formatDateTime(value)).toBe("")
  })

  it("returns an empty string for a number outside the Date range", () => {
    expect(formatDateTime(8.64e15 + 1)).toBe("")
  })
})

describe("getAccountBalances — lastUpdatedAt", () => {
  it("falls back to the account's creation time", async () => {
    await insertAccounts()
    expect(await lastUpdated(CASH)).toBe(CREATED)
    expect(await lastUpdated(BANK)).toBe(CREATED)
  })

  it("uses the latest outgoing transaction", async () => {
    await insertAccounts()
    await insertTransaction({
      id: "t1",
      date: "2026-10-01",
      type: "expense",
      amount: 100,
      accountId: CASH,
      createdAt: CREATED + 1_000,
    })
    await insertTransaction({
      id: "t2",
      date: "2026-10-02",
      type: "expense",
      amount: 100,
      accountId: CASH,
      createdAt: CREATED + 5_000,
    })

    expect(await lastUpdated(CASH)).toBe(CREATED + 5_000)
    expect(await lastUpdated(BANK)).toBe(CREATED)
  })

  it("uses an edited transaction's updatedAt", async () => {
    await insertAccounts()
    await insertTransaction({
      id: "t1",
      date: "2026-10-01",
      type: "income",
      amount: 100,
      accountId: CASH,
      createdAt: CREATED + 1_000,
    })
    await db.update(transactions).set({ updatedAt: CREATED + 9_000 }).where(eq(transactions.id, "t1"))

    expect(await lastUpdated(CASH)).toBe(CREATED + 9_000)
  })

  it("counts an incoming transfer for the destination account", async () => {
    await insertAccounts()
    await insertTransaction({
      id: "t1",
      date: "2026-10-01",
      type: "transfer",
      amount: 100,
      accountId: CASH,
      toAccountId: BANK,
      createdAt: CREATED + 3_000,
    })

    expect(await lastUpdated(CASH)).toBe(CREATED + 3_000)
    expect(await lastUpdated(BANK)).toBe(CREATED + 3_000)
  })

  it("counts goal contributions for the paying account", async () => {
    await insertAccounts()
    await insertSavingsGoal(GOAL)
    await db.insert(goalContributions).values({
      id: "c1",
      goalId: GOAL,
      date: "2026-10-01",
      amount: 100,
      accountId: BANK,
      note: null,
      createdAt: CREATED + 7_000,
    })

    expect(await lastUpdated(BANK)).toBe(CREATED + 7_000)
    expect(await lastUpdated(CASH)).toBe(CREATED)
  })

  it("takes the maximum across every source", async () => {
    await insertAccounts()
    await insertSavingsGoal(GOAL)
    await insertTransaction({
      id: "t1",
      date: "2026-10-01",
      type: "expense",
      amount: 1,
      accountId: CASH,
      createdAt: CREATED + 2_000,
    })
    await db.insert(goalContributions).values({
      id: "c1",
      goalId: GOAL,
      date: "2026-10-01",
      amount: 1,
      accountId: CASH,
      note: null,
      createdAt: CREATED + 4_000,
    })
    await touchAccountsUpdatedAt([CASH], CREATED + 3_000)

    expect(await lastUpdated(CASH)).toBe(CREATED + 4_000)

    await touchAccountsUpdatedAt([CASH], CREATED + 6_000)
    expect(await lastUpdated(CASH)).toBe(CREATED + 6_000)
  })

  it("never goes below the creation time even when an older touch exists", async () => {
    await insertAccounts()
    await touchAccountsUpdatedAt([CASH], 5)
    expect(await lastUpdated(CASH)).toBe(CREATED)
  })

  it("ignores malformed or unrelated settings rows", async () => {
    await insertAccounts()
    await db.insert(settings).values([
      { key: `account:updated:${CASH}`, value: "not-a-number" },
      { key: "account:updated:", value: String(CREATED + 100) },
      { key: "account:updated:ghost", value: String(CREATED + 100) },
      { key: "something:else", value: String(CREATED + 100) },
    ])

    expect(await lastUpdated(CASH)).toBe(CREATED)
    expect((await getAccountBalances()).map((balance) => balance.id)).toEqual([CASH, BANK])
  })
})

describe("touchAccountsUpdatedAt", () => {
  it("upserts one settings row per unique account id", async () => {
    await insertAccounts()

    await touchAccountsUpdatedAt([CASH, CASH, BANK], 111)
    await touchAccountsUpdatedAt([CASH], 222)

    const rows = await db.select().from(settings)
    const byKey = Object.fromEntries(rows.map((row) => [row.key, row.value]))
    expect(byKey).toEqual({
      [`account:updated:${CASH}`]: "222",
      [`account:updated:${BANK}`]: "111",
    })
  })

  it("skips null, undefined and empty ids and writes nothing for an empty list", async () => {
    await touchAccountsUpdatedAt([null, undefined, ""], 1)
    await touchAccountsUpdatedAt([], 1)

    expect(await db.select().from(settings)).toHaveLength(0)
  })

  it("defaults the timestamp to now", async () => {
    await insertAccounts()
    const before = Date.now()
    await touchAccountsUpdatedAt([CASH])
    const after = Date.now()

    const stamp = await lastUpdated(CASH)
    expect(stamp).toBeGreaterThanOrEqual(before)
    expect(stamp).toBeLessThanOrEqual(after)
  })
})

describe("Server Actions that touch lastUpdatedAt", () => {
  it("updateAccount bumps only that account", async () => {
    await authenticate()
    const before = Date.now()

    await expectRedirect(
      updateAccount(CASH, formData({ name: "Wallet cash", type: "cash", openingBalance: "0" })),
      "/accounts",
    )

    expect(await lastUpdated(CASH)).toBeGreaterThanOrEqual(before)
    expect(await lastUpdated(BANK)).toBe(CREATED)
  })

  it("updateAccount does not bump anything when validation fails", async () => {
    await authenticate()

    const result = await updateAccount(CASH, formData({ name: "", type: "cash" }))

    expect("code" in result && result.code).toBe("name-required")
    expect(await lastUpdated(CASH)).toBe(CREATED)
  })

  it("archiveAccount and restoreAccount each bump the account", async () => {
    await authenticate()
    await touchAccountsUpdatedAt([CASH], CREATED + 10)

    await expectRedirect(archiveAccount(CASH, new FormData()), "/accounts")
    const archivedAt = await lastUpdated(CASH)
    expect(archivedAt).toBeGreaterThan(CREATED + 10)
    expect(await lastUpdated(BANK)).toBe(CREATED)

    await touchAccountsUpdatedAt([CASH], CREATED + 20)
    await expectRedirect(restoreAccount(CASH, new FormData()), "/accounts")
    expect(await lastUpdated(CASH)).toBeGreaterThan(CREATED + 20)
  })

  it("deleteTransaction bumps both sides of a transfer", async () => {
    await authenticate()
    await insertTransaction({
      id: "t1",
      date: "2026-10-01",
      type: "transfer",
      amount: 100,
      accountId: CASH,
      toAccountId: BANK,
      createdAt: CREATED + 1,
    })
    const before = Date.now()

    await expectRedirect(deleteTransaction("t1", new FormData()), "/transactions")

    expect(await db.select().from(transactions)).toHaveLength(0)
    // The transaction is gone, so only the touch can explain a later stamp.
    expect(await lastUpdated(CASH)).toBeGreaterThanOrEqual(before)
    expect(await lastUpdated(BANK)).toBeGreaterThanOrEqual(before)
  })

  it("deleteTransaction on a missing id changes nothing", async () => {
    await authenticate()

    await expectRedirect(deleteTransaction("missing", new FormData()), "/transactions")

    expect(await lastUpdated(CASH)).toBe(CREATED)
    expect(await db.select().from(settings)).toHaveLength(0)
  })

  it("deleteContribution bumps the paying account", async () => {
    await authenticate()
    await insertSavingsGoal(GOAL)
    await db.insert(goalContributions).values({
      id: "c1",
      goalId: GOAL,
      date: "2026-10-01",
      amount: 100,
      accountId: BANK,
      note: null,
      createdAt: CREATED + 1,
    })
    const before = Date.now()

    await expectRedirect(deleteContribution(GOAL, "c1", new FormData()), `/goals/${GOAL}/edit`)

    expect(await db.select().from(goalContributions)).toHaveLength(0)
    expect(await lastUpdated(BANK)).toBeGreaterThanOrEqual(before)
    expect(await lastUpdated(CASH)).toBe(CREATED)
  })

  it("reorderAccounts does NOT change lastUpdatedAt", async () => {
    await authenticate()
    await touchAccountsUpdatedAt([CASH], CREATED + 500)
    await touchAccountsUpdatedAt([BANK], CREATED + 900)

    expect(await reorderAccounts([BANK, CASH])).toEqual({ ok: true })

    const balances = await getAccountBalances()
    expect(balances.map((balance) => balance.id)).toEqual([BANK, CASH])
    expect(await lastUpdated(CASH)).toBe(CREATED + 500)
    expect(await lastUpdated(BANK)).toBe(CREATED + 900)
    // No new settings rows were written by the reorder.
    expect(await db.select().from(settings)).toHaveLength(2)
  })
})

describe("'Updated …' rendering", () => {
  const base = {
    type: "cash" as const,
    isLiability: false,
    formattedBalance: "₱100.00",
    owedAmount: false,
  }

  function render(items: Parameters<typeof SortableAccountList>[0]["accounts"]): string {
    return renderToStaticMarkup(createElement(SortableAccountList, { accounts: items }))
  }

  it("SortableAccountList shows the text next to the pill", () => {
    const html = render([
      { ...base, id: "a1", name: "Cash", lastUpdatedText: "Dec 4, 2026 · 8:23 PM" },
    ])

    expect(html).toContain("Updated Dec 4, 2026 · 8:23 PM")
    expect(html).toContain("mt-1 flex flex-wrap items-center gap-x-2 gap-y-1")
    expect(html).toMatch(/class="inline-flex[^"]*rounded-full[^"]*"/)
    expect(html).toContain("text-[11px] text-ink-muted")
  })

  it("SortableAccountList omits the line without lastUpdatedText", () => {
    expect(render([{ ...base, id: "a1", name: "Cash" }])).not.toContain("Updated")
    expect(render([{ ...base, id: "a1", name: "Cash", lastUpdatedText: "" }])).not.toContain(
      "Updated",
    )
  })

  it("SortableAccountList keeps the OWED pill for liabilities with the text", () => {
    const html = render([
      {
        ...base,
        id: "c1",
        name: "Visa",
        type: "card",
        isLiability: true,
        owedAmount: true,
        lastUpdatedText: "Jan 2, 2026 · 9:05 AM",
      },
    ])

    expect(html).toContain("OWED")
    expect(html).toContain("Updated Jan 2, 2026 · 9:05 AM")
  })

  it("DashboardPage renders formatDateTime(balance.lastUpdatedAt) in the pill row", () => {
    const source = read("app/(app)/dashboard/page.tsx")

    expect(source).toMatch(/import \{[^}]*\bformatDateTime\b[^}]*\} from "@\/lib\/money\/format"/)
    expect(source).toContain("Updated {formatDateTime(balance.lastUpdatedAt)}")
    expect(source).toContain('className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1"')
  })

  it("AccountsPage passes lastUpdatedText and shows it for archived accounts", () => {
    const source = read("app/(app)/accounts/page.tsx")

    expect(source).toContain("lastUpdatedText: formatDateTime(lastUpdatedAt)")
    expect(source).toContain("Updated {formatDateTime(lastUpdatedAt)}")
  })
})
