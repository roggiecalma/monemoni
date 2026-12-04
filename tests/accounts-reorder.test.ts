/**
 * MoneMoni — account reordering.
 *
 * Covers the pure helpers (`validateAccountOrder`, `moveArrayItem`), the
 * `reorderAccounts` Server Action against the real test database, and the
 * server-rendered markup of `SortableAccountList`.
 *
 * The request scope is mocked like in `actions-transactions.test.ts`:
 * `next/headers` is an in-memory cookie jar, `redirect()` throws a marked
 * error, and `useRouter()` is a stub so the client component can render.
 */

import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { eq } from "drizzle-orm"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { SortableAccountList, type SortableAccountItem } from "@/components/accounts/SortableAccountList"
import { reorderAccounts } from "@/lib/actions/accounts"
import { hashPassword } from "@/lib/auth/password"
import { createSession } from "@/lib/auth/session"
import { db } from "@/lib/db/client"
import { getAccountBalances, getAccounts } from "@/lib/db/queries"
import { accounts } from "@/lib/db/schema"
import { moveArrayItem, validateAccountOrder } from "@/lib/validation/accounts"

import { insertAccount, insertUser, resetDatabase } from "./setup/db"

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
const WALLET = "acct-wallet"
const CARD = "acct-card"

async function sortOrderOf(id: string): Promise<number | undefined> {
  const rows = await db.select().from(accounts).where(eq(accounts.id, id))
  return rows[0]?.sortOrder
}

async function snapshotOrders(): Promise<Record<string, number>> {
  const rows = await db.select().from(accounts)
  return Object.fromEntries(rows.map((row) => [row.id, row.sortOrder]))
}

/** Signs the user in and inserts three active accounts: cash, bank, wallet. */
async function authenticate(): Promise<void> {
  await insertUser("user-1", await hashPassword("correct-horse"))
  await insertAccount({ id: CASH, name: "Cash", type: "cash", sortOrder: 0 })
  await insertAccount({ id: BANK, name: "Bank", type: "bank", sortOrder: 1 })
  await insertAccount({ id: WALLET, name: "Wallet", type: "ewallet", sortOrder: 2 })
  await createSession("user-1")
}

beforeEach(async () => {
  await resetDatabase()
  cookieStore.clear()
})

describe("validateAccountOrder", () => {
  it("accepts a non-empty array of unique ids", () => {
    expect(validateAccountOrder(["a", "b", "c"])).toEqual({ ok: true, ids: ["a", "b", "c"] })
  })

  it("accepts a single id", () => {
    expect(validateAccountOrder(["only"])).toEqual({ ok: true, ids: ["only"] })
  })

  it("trims whitespace around ids", () => {
    expect(validateAccountOrder(["  a ", "b\n"])).toEqual({ ok: true, ids: ["a", "b"] })
  })

  it("accepts exactly 500 ids", () => {
    const ids = Array.from({ length: 500 }, (_, index) => `id-${index}`)
    expect(validateAccountOrder(ids)).toEqual({ ok: true, ids })
  })

  it("rejects an empty array", () => {
    expect(validateAccountOrder([])).toEqual({ ok: false })
  })

  it("rejects more than 500 ids", () => {
    const ids = Array.from({ length: 501 }, (_, index) => `id-${index}`)
    expect(validateAccountOrder(ids)).toEqual({ ok: false })
  })

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a string", "a,b"],
    ["a number", 5],
    ["an object", { 0: "a", length: 1 }],
  ])("rejects %s (not an array)", (_label, value) => {
    expect(validateAccountOrder(value)).toEqual({ ok: false })
  })

  it.each([
    ["a number", [1]],
    ["null", ["a", null]],
    ["undefined", [undefined]],
    ["an object", ["a", {}]],
    ["an array", [["a"]]],
  ])("rejects an array containing %s", (_label, value) => {
    expect(validateAccountOrder(value)).toEqual({ ok: false })
  })

  it.each([
    ["an empty string", ["a", ""]],
    ["spaces only", ["a", "   "]],
    ["tabs and newlines only", ["\t\n"]],
  ])("rejects an array containing %s", (_label, value) => {
    expect(validateAccountOrder(value)).toEqual({ ok: false })
  })

  it("rejects duplicate ids", () => {
    expect(validateAccountOrder(["a", "b", "a"])).toEqual({ ok: false })
  })

  it("rejects ids that only collide after trimming", () => {
    expect(validateAccountOrder(["a", " a "])).toEqual({ ok: false })
  })
})

describe("moveArrayItem", () => {
  const base = ["a", "b", "c", "d"]

  it("moves an item forward", () => {
    expect(moveArrayItem(base, 0, 2)).toEqual(["b", "c", "a", "d"])
  })

  it("moves an item to the very end", () => {
    expect(moveArrayItem(base, 0, 3)).toEqual(["b", "c", "d", "a"])
  })

  it("moves an item backward", () => {
    expect(moveArrayItem(base, 3, 1)).toEqual(["a", "d", "b", "c"])
  })

  it("moves an item to the very start", () => {
    expect(moveArrayItem(base, 2, 0)).toEqual(["c", "a", "b", "d"])
  })

  it("swaps neighbours", () => {
    expect(moveArrayItem(base, 1, 2)).toEqual(["a", "c", "b", "d"])
  })

  it("returns an equal copy when the indexes are the same", () => {
    const result = moveArrayItem(base, 1, 1)
    expect(result).toEqual(base)
    expect(result).not.toBe(base)
  })

  it.each([
    ["negative from", -1, 2],
    ["from past the end", 4, 1],
    ["negative to", 1, -1],
    ["to past the end", 1, 4],
    ["both out of bounds", 9, 9],
  ])("returns an unchanged copy for %s", (_label, from, to) => {
    const result = moveArrayItem(base, from, to)
    expect(result).toEqual(base)
    expect(result).not.toBe(base)
  })

  it("does not mutate the input array", () => {
    const input = Object.freeze(["a", "b", "c"]) as readonly string[]
    expect(moveArrayItem(input, 0, 2)).toEqual(["b", "c", "a"])
    expect(input).toEqual(["a", "b", "c"])
  })

  it("handles an empty array", () => {
    expect(moveArrayItem([], 0, 0)).toEqual([])
  })
})

describe("reorderAccounts — without a session", () => {
  it("redirects to the login page and does not write", async () => {
    await insertAccount({ id: CASH, name: "Cash", type: "cash", sortOrder: 0 })
    await insertAccount({ id: BANK, name: "Bank", type: "bank", sortOrder: 1 })

    await expect(reorderAccounts([BANK, CASH])).rejects.toThrow("NEXT_REDIRECT:/login")

    expect(await sortOrderOf(CASH)).toBe(0)
    expect(await sortOrderOf(BANK)).toBe(1)
  })
})

describe("reorderAccounts — signed in", () => {
  it("updates sortOrder so getAccounts returns the new sequence", async () => {
    await authenticate()

    expect(await reorderAccounts([WALLET, CASH, BANK])).toEqual({ ok: true })

    expect(await sortOrderOf(WALLET)).toBe(0)
    expect(await sortOrderOf(CASH)).toBe(1)
    expect(await sortOrderOf(BANK)).toBe(2)

    const active = await getAccounts({ includeArchived: false })
    expect(active.map((account) => account.id)).toEqual([WALLET, CASH, BANK])
  })

  it("makes getAccountBalances (the dashboard order) follow the same sequence", async () => {
    await authenticate()

    await reorderAccounts([BANK, WALLET, CASH])

    const balances = await getAccountBalances()
    expect(balances.map((balance) => balance.id)).toEqual([BANK, WALLET, CASH])
  })

  it("can be applied repeatedly, last order wins", async () => {
    await authenticate()

    await reorderAccounts([BANK, WALLET, CASH])
    await reorderAccounts([CASH, BANK, WALLET])

    const balances = await getAccountBalances()
    expect(balances.map((balance) => balance.id)).toEqual([CASH, BANK, WALLET])
  })

  it("is a no-op success when the order is unchanged", async () => {
    await authenticate()

    expect(await reorderAccounts([CASH, BANK, WALLET])).toEqual({ ok: true })
    expect(await snapshotOrders()).toEqual({ [CASH]: 0, [BANK]: 1, [WALLET]: 2 })
  })

  it("normalises sortOrder to contiguous indexes even if it started tied", async () => {
    await insertUser("user-1", await hashPassword("correct-horse"))
    await insertAccount({ id: CASH, name: "Cash", type: "cash", sortOrder: 0 })
    await insertAccount({ id: BANK, name: "Bank", type: "bank", sortOrder: 0 })
    await createSession("user-1")

    await reorderAccounts([CASH, BANK])
    expect(await snapshotOrders()).toEqual({ [CASH]: 0, [BANK]: 1 })

    await reorderAccounts([BANK, CASH])
    expect(await snapshotOrders()).toEqual({ [BANK]: 0, [CASH]: 1 })
  })

  it("trims ids before looking them up", async () => {
    await authenticate()

    expect(await reorderAccounts([` ${BANK} `, CASH, WALLET])).toEqual({ ok: true })
    const active = await getAccounts({ includeArchived: false })
    expect(active.map((account) => account.id)).toEqual([BANK, CASH, WALLET])
  })

  it("keeps archived accounts after the active ones when only active ids are passed", async () => {
    await authenticate()
    // An archived account that currently sits at the front of the list.
    await insertAccount({ id: CARD, name: "Old card", type: "card", sortOrder: -1 })
    await db.update(accounts).set({ archived: true }).where(eq(accounts.id, CARD))

    expect(await reorderAccounts([WALLET, BANK, CASH])).toEqual({ ok: true })

    const everything = await getAccounts()
    expect(everything.map((account) => account.id)).toEqual([WALLET, BANK, CASH, CARD])
    expect(await sortOrderOf(CARD)).toBe(3)

    const active = await getAccounts({ includeArchived: false })
    expect(active.map((account) => account.id)).toEqual([WALLET, BANK, CASH])

    const balances = await getAccountBalances()
    expect(balances.map((balance) => balance.id)).toEqual([WALLET, BANK, CASH, CARD])
  })

  it("keeps several omitted archived accounts in their existing relative order", async () => {
    await authenticate()
    await insertAccount({ id: "arch-1", name: "Archived B", type: "bank", sortOrder: 10 })
    await insertAccount({ id: "arch-2", name: "Archived A", type: "bank", sortOrder: 5 })
    await db.update(accounts).set({ archived: true }).where(eq(accounts.id, "arch-1"))
    await db.update(accounts).set({ archived: true }).where(eq(accounts.id, "arch-2"))

    await reorderAccounts([BANK, CASH, WALLET])

    const everything = await getAccounts()
    expect(everything.map((account) => account.id)).toEqual([BANK, CASH, WALLET, "arch-2", "arch-1"])
  })

  it.each([
    ["an empty array", [] as string[]],
    ["duplicate ids", [CASH, CASH, BANK]],
    ["a blank id", [CASH, "  "]],
  ])("rejects %s without modifying the database", async (_label, input) => {
    await authenticate()
    const before = await snapshotOrders()

    expect(await reorderAccounts(input)).toEqual({ ok: false, error: "Invalid account order." })

    expect(await snapshotOrders()).toEqual(before)
  })

  it("rejects a non-array payload without modifying the database", async () => {
    await authenticate()
    const before = await snapshotOrders()

    const result = await reorderAccounts("acct-cash" as unknown as string[])

    expect(result.ok).toBe(false)
    expect(await snapshotOrders()).toEqual(before)
  })

  it("rejects unknown account ids without modifying the database", async () => {
    await authenticate()
    const before = await snapshotOrders()

    const result = await reorderAccounts([WALLET, "does-not-exist", CASH, BANK])

    expect(result).toEqual({ ok: false, error: "Account list is out of date. Please refresh." })
    expect(await snapshotOrders()).toEqual(before)
  })

  it("never creates accounts for unknown ids", async () => {
    await authenticate()

    await reorderAccounts(["ghost"])

    expect((await getAccounts()).map((account) => account.id)).toEqual([CASH, BANK, WALLET])
  })
})

describe("SortableAccountList markup", () => {
  function item(overrides: Partial<SortableAccountItem> & { id: string; name: string }): SortableAccountItem {
    return {
      type: "cash",
      isLiability: false,
      formattedBalance: "₱100.00",
      owedAmount: false,
      ...overrides,
    }
  }

  function render(items: SortableAccountItem[]): string {
    return renderToStaticMarkup(createElement(SortableAccountList, { accounts: items }))
  }

  const two = [
    item({ id: "a1", name: "Cash", type: "cash" }),
    item({ id: "a2", name: "BPI", type: "bank", formattedBalance: "₱5,000.00" }),
  ]

  it("renders a single-column grid list with one row per account", () => {
    const html = render(two)

    expect(html).toContain("<ul")
    expect(html).toMatch(/<ul class="grid grid-cols-1 gap-4[ "]/)
    expect(html).not.toMatch(/\b(?:sm|md|lg|xl|2xl):grid-cols-/)
    expect(html.match(/<li\b/g)).toHaveLength(2)
  })

  it("renders rows in the order they are given", () => {
    const html = render([...two].reverse())

    expect(html.indexOf("Reorder BPI")).toBeGreaterThan(-1)
    expect(html.indexOf("Reorder BPI")).toBeLessThan(html.indexOf("Reorder Cash"))
  })

  it("gives every row a reorder handle with an aria-label", () => {
    const html = render(two)

    expect(html).toContain('aria-label="Reorder Cash"')
    expect(html).toContain('aria-label="Reorder BPI"')
    expect(html).toContain('type="button"')
    expect(html).toContain("Drag to reorder, or use Up/Down arrow keys")
  })

  it("links to the adjust and edit pages of each account", () => {
    const html = render(two)

    expect(html).toContain('href="/accounts/a1/adjust"')
    expect(html).toContain('aria-label="Adjust Cash balance"')
    expect(html).toContain('href="/accounts/a1/edit"')
    expect(html).toContain('aria-label="Edit Cash"')
    expect(html).toContain('href="/accounts/a2/adjust"')
    expect(html).toContain('href="/accounts/a2/edit"')
    expect(html).toContain('aria-label="Edit BPI"')
  })

  it("shows the helper hint only when there is more than one account", () => {
    const hint = "Drag accounts to arrange them"

    expect(render(two)).toContain(hint)
    expect(render([two[0]])).not.toContain(hint)
    expect(render([])).not.toContain(hint)
  })

  it("still renders the reorder handle for a single account", () => {
    expect(render([two[0]])).toContain('aria-label="Reorder Cash"')
  })

  it("labels a liability OWED and other accounts by their type", () => {
    const html = render([
      item({ id: "c1", name: "Visa", type: "card", isLiability: true, owedAmount: true }),
      item({ id: "c2", name: "GCash", type: "ewallet" }),
      item({ id: "c3", name: "Savings", type: "bank" }),
    ])

    expect(html).toContain("OWED")
    expect(html.match(/OWED/g)).toHaveLength(1)
    expect(html).toContain("E-Wallet")
    expect(html).toContain("Bank")
  })

  it("shows the formatted balance and highlights owed amounts as expense", () => {
    const html = render([
      item({ id: "c1", name: "Visa", type: "card", isLiability: true, owedAmount: true, formattedBalance: "₱2,500.00" }),
      item({ id: "c2", name: "Cash", formattedBalance: "₱300.00" }),
    ])

    expect(html).toContain("₱2,500.00")
    expect(html).toContain("₱300.00")
    expect(html).toMatch(/text-expense[^>]*>₱2,500\.00</)
    expect(html).toMatch(/text-ink[^>]*>₱300\.00</)
  })

  it("renders no error note initially", () => {
    expect(render(two)).not.toContain('role="alert"')
  })
})
