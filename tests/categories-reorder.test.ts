/**
 * MoneMoni — category reordering.
 *
 * Covers the pure helpers (`isValidCategoryKind`, `validateCategoryOrder`),
 * the `reorderCategories` Server Action against the real test database
 * (including per-kind isolation and archived categories), the server-rendered
 * markup of `SortableCategoryList`, and the `CategoriesPage` helper hint.
 *
 * The request scope is mocked like in `accounts-reorder.test.ts`.
 */

import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { eq } from "drizzle-orm"
import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  SortableCategoryList,
  type SortableCategoryItem,
} from "@/components/categories/SortableCategoryList"
import { reorderCategories } from "@/lib/actions/categories"
import { hashPassword } from "@/lib/auth/password"
import { createSession } from "@/lib/auth/session"
import { db } from "@/lib/db/client"
import { getCategories } from "@/lib/db/queries"
import { categories } from "@/lib/db/schema"
import { moveArrayItem } from "@/lib/validation/accounts"
import { isValidCategoryKind, validateCategoryOrder } from "@/lib/validation/categories"
import { validateOrderIds } from "@/lib/validation/order"

import { insertCategory, insertUser, resetDatabase } from "./setup/db"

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

vi.mock("next/server", () => ({
  connection: async () => undefined,
}))

const INCOME = ["inc-salary", "inc-bonus", "inc-gift"] as const
const EXPENSE = ["exp-food", "exp-rent", "exp-fun"] as const
const ARCHIVED_INCOME = "inc-old"
const ARCHIVED_EXPENSE = "exp-old"

const INVALID_ORDER_ERROR = "Invalid category order."
const STALE_ERROR = "Category list is out of date. Please refresh."

async function snapshot(): Promise<Record<string, { sortOrder: number; archived: boolean }>> {
  const rows = await db.select().from(categories)
  return Object.fromEntries(
    rows.map((row) => [row.id, { sortOrder: row.sortOrder, archived: row.archived }]),
  )
}

async function ids(kind?: "income" | "expense"): Promise<string[]> {
  return (await getCategories(kind)).map((category) => category.id)
}

/** Signs in and inserts 3 active + 1 archived category per kind. */
async function authenticate(): Promise<void> {
  await insertUser("user-1", await hashPassword("correct-horse"))
  await insertCategory({ id: INCOME[0], name: "Salary", kind: "income", sortOrder: 0 })
  await insertCategory({ id: INCOME[1], name: "Bonus", kind: "income", sortOrder: 1 })
  await insertCategory({ id: INCOME[2], name: "Gift", kind: "income", sortOrder: 2 })
  await insertCategory({ id: EXPENSE[0], name: "Food", kind: "expense", sortOrder: 0 })
  await insertCategory({ id: EXPENSE[1], name: "Rent", kind: "expense", sortOrder: 1 })
  await insertCategory({ id: EXPENSE[2], name: "Fun", kind: "expense", sortOrder: 2 })
  await insertCategory({ id: ARCHIVED_INCOME, name: "Old income", kind: "income", sortOrder: 3 })
  await insertCategory({ id: ARCHIVED_EXPENSE, name: "Old expense", kind: "expense", sortOrder: 3 })
  await db.update(categories).set({ archived: true }).where(eq(categories.id, ARCHIVED_INCOME))
  await db.update(categories).set({ archived: true }).where(eq(categories.id, ARCHIVED_EXPENSE))
  await createSession("user-1")
}

beforeEach(async () => {
  await resetDatabase()
  cookieStore.clear()
})

describe("isValidCategoryKind", () => {
  it.each(["income", "expense"])("accepts %s", (kind) => {
    expect(isValidCategoryKind(kind)).toBe(true)
  })

  it.each([
    ["an empty string", ""],
    ["a wrong-case kind", "Income"],
    ["padded kind", " income"],
    ["an unknown kind", "transfer"],
    ["undefined", undefined],
    ["null", null],
    ["a number", 1],
    ["an object", { kind: "income" }],
    ["an array", ["income"]],
    ["a prototype key", "constructor"],
    ["__proto__", "__proto__"],
  ])("rejects %s", (_label, value) => {
    expect(isValidCategoryKind(value)).toBe(false)
  })
})

describe("validateCategoryOrder", () => {
  it("shares its implementation with validateOrderIds", () => {
    expect(validateCategoryOrder).toBe(validateOrderIds)
  })

  it("accepts unique ids and trims them", () => {
    expect(validateCategoryOrder(["a", "b"])).toEqual({ ok: true, ids: ["a", "b"] })
    expect(validateCategoryOrder([" a ", "b\n"])).toEqual({ ok: true, ids: ["a", "b"] })
  })

  it("accepts exactly 500 ids and rejects 501", () => {
    const five = Array.from({ length: 500 }, (_, index) => `id-${index}`)
    expect(validateCategoryOrder(five)).toEqual({ ok: true, ids: five })
    expect(validateCategoryOrder([...five, "extra"])).toEqual({ ok: false })
  })

  it.each([
    ["empty array", []],
    ["undefined", undefined],
    ["null", null],
    ["a string", "a,b"],
    ["a number inside", [1]],
    ["null inside", ["a", null]],
    ["blank id", ["a", "   "]],
    ["empty id", [""]],
    ["duplicates", ["a", "b", "a"]],
    ["duplicates after trim", ["a", " a "]],
  ])("rejects %s", (_label, value) => {
    expect(validateCategoryOrder(value)).toEqual({ ok: false })
  })
})

describe("moveArrayItem (shared)", () => {
  it("moves an item and returns a new array", () => {
    const source = ["a", "b", "c"]
    const moved = moveArrayItem(source, 0, 2)
    expect(moved).toEqual(["b", "c", "a"])
    expect(source).toEqual(["a", "b", "c"])
  })

  it("returns an unchanged copy for out-of-range or equal indexes", () => {
    const source = ["a", "b", "c"]
    for (const [from, to] of [
      [-1, 1],
      [0, 3],
      [3, 0],
      [1, 1],
    ]) {
      const result = moveArrayItem(source, from, to)
      expect(result).toEqual(source)
      expect(result).not.toBe(source)
    }
  })
})

describe("reorderCategories — authentication", () => {
  it("rejects an unauthenticated caller and leaves the database untouched", async () => {
    await authenticate()
    cookieStore.clear()
    const before = await snapshot()

    await expect(reorderCategories("income", [INCOME[2], INCOME[1], INCOME[0]])).rejects.toThrow(
      "NEXT_REDIRECT:/login",
    )

    expect(await snapshot()).toEqual(before)
  })

  it("rejects before validating when unauthenticated, even for bad input", async () => {
    await expect(
      reorderCategories("bogus" as unknown as "income", [] as string[]),
    ).rejects.toThrow("NEXT_REDIRECT:/login")
  })
})

describe("reorderCategories — success", () => {
  it("reorders income and getCategories(kind) / getCategories() reflect it", async () => {
    await authenticate()

    const result = await reorderCategories("income", [INCOME[2], INCOME[0], INCOME[1]])
    expect(result).toEqual({ ok: true })

    expect(await ids("income")).toEqual([INCOME[2], INCOME[0], INCOME[1], ARCHIVED_INCOME])
    expect((await getCategories("income", { includeArchived: false })).map((c) => c.id)).toEqual([
      INCOME[2],
      INCOME[0],
      INCOME[1],
    ])
    // getCategories() orders by kind (expense, income), then sortOrder.
    expect(await ids()).toEqual([
      ...EXPENSE,
      ARCHIVED_EXPENSE,
      INCOME[2],
      INCOME[0],
      INCOME[1],
      ARCHIVED_INCOME,
    ])
  })

  it("reorders expense and leaves income untouched", async () => {
    await authenticate()
    const before = await snapshot()

    expect(await reorderCategories("expense", [EXPENSE[1], EXPENSE[2], EXPENSE[0]])).toEqual({
      ok: true,
    })

    expect(await ids("expense")).toEqual([EXPENSE[1], EXPENSE[2], EXPENSE[0], ARCHIVED_EXPENSE])

    const after = await snapshot()
    for (const id of [...INCOME, ARCHIVED_INCOME]) {
      expect(after[id]).toEqual(before[id])
    }
  })

  it("assigns contiguous sortOrder values starting at 0 within the kind", async () => {
    await authenticate()
    await reorderCategories("expense", [EXPENSE[2], EXPENSE[1], EXPENSE[0]])

    const after = await snapshot()
    expect(after[EXPENSE[2]].sortOrder).toBe(0)
    expect(after[EXPENSE[1]].sortOrder).toBe(1)
    expect(after[EXPENSE[0]].sortOrder).toBe(2)
    expect(after[ARCHIVED_EXPENSE].sortOrder).toBe(3)
  })

  it("only changes the order of the specified kind when both are reordered in turn", async () => {
    await authenticate()
    await reorderCategories("income", [INCOME[1], INCOME[2], INCOME[0]])
    await reorderCategories("expense", [EXPENSE[2], EXPENSE[0], EXPENSE[1]])

    expect(await ids("income")).toEqual([INCOME[1], INCOME[2], INCOME[0], ARCHIVED_INCOME])
    expect(await ids("expense")).toEqual([EXPENSE[2], EXPENSE[0], EXPENSE[1], ARCHIVED_EXPENSE])
  })

  it("is idempotent for the current order", async () => {
    await authenticate()
    const before = await snapshot()

    expect(await reorderCategories("income", [...INCOME])).toEqual({ ok: true })
    expect(await snapshot()).toEqual(before)
  })

  it("keeps archived categories after active ones when only active ids are passed", async () => {
    await authenticate()
    // Archived category sits in the middle of the existing order.
    await db.update(categories).set({ sortOrder: -1 }).where(eq(categories.id, ARCHIVED_INCOME))
    expect(await ids("income")).toEqual([ARCHIVED_INCOME, ...INCOME])

    expect(await reorderCategories("income", [INCOME[1], INCOME[2], INCOME[0]])).toEqual({
      ok: true,
    })

    expect(await ids("income")).toEqual([INCOME[1], INCOME[2], INCOME[0], ARCHIVED_INCOME])
    const after = await snapshot()
    expect(after[ARCHIVED_INCOME]).toEqual({ sortOrder: 3, archived: true })
  })

  it("does not unarchive or archive anything", async () => {
    await authenticate()
    const before = await snapshot()

    await reorderCategories("income", [INCOME[2], INCOME[1], INCOME[0]])

    const after = await snapshot()
    for (const id of Object.keys(before)) {
      expect(after[id].archived).toBe(before[id].archived)
    }
  })

  it("accepts a partial list of active ids and appends the rest in existing order", async () => {
    await authenticate()

    expect(await reorderCategories("income", [INCOME[2]])).toEqual({ ok: true })

    expect(await ids("income")).toEqual([INCOME[2], INCOME[0], INCOME[1], ARCHIVED_INCOME])
  })

  it("accepts archived ids explicitly in the list", async () => {
    await authenticate()

    expect(
      await reorderCategories("expense", [ARCHIVED_EXPENSE, EXPENSE[0], EXPENSE[1], EXPENSE[2]]),
    ).toEqual({ ok: true })

    expect(await ids("expense")).toEqual([ARCHIVED_EXPENSE, ...EXPENSE])
  })

  it("trims ids", async () => {
    await authenticate()

    expect(await reorderCategories("income", [` ${INCOME[2]} `, INCOME[0], INCOME[1]])).toEqual({
      ok: true,
    })
    expect((await ids("income")).slice(0, 3)).toEqual([INCOME[2], INCOME[0], INCOME[1]])
  })
})

describe("reorderCategories — rejection leaves the database unchanged", () => {
  async function expectRejected(
    kind: unknown,
    orderedIds: unknown,
    error: string,
  ): Promise<void> {
    await authenticate()
    const before = await snapshot()

    const result = await reorderCategories(
      kind as "income",
      orderedIds as string[],
    )

    expect(result).toEqual({ ok: false, error })
    expect(await snapshot()).toEqual(before)
  }

  it.each([
    ["an unknown kind", "transfer"],
    ["an empty kind", ""],
    ["a wrong-case kind", "Income"],
    ["undefined", undefined],
    ["a prototype key", "constructor"],
  ])("rejects %s", async (_label, kind) => {
    await expectRejected(kind, [INCOME[1], INCOME[0]], INVALID_ORDER_ERROR)
  })

  it("rejects an empty id list", async () => {
    await expectRejected("income", [], INVALID_ORDER_ERROR)
  })

  it("rejects duplicate ids", async () => {
    await expectRejected("income", [INCOME[0], INCOME[1], INCOME[0]], INVALID_ORDER_ERROR)
  })

  it("rejects a blank id", async () => {
    await expectRejected("income", [INCOME[0], "  "], INVALID_ORDER_ERROR)
  })

  it("rejects non-array and non-string ids", async () => {
    await expectRejected("income", "inc-salary", INVALID_ORDER_ERROR)
    await resetDatabase()
    cookieStore.clear()
    await expectRejected("income", [INCOME[0], 1], INVALID_ORDER_ERROR)
  })

  it("rejects an unknown id", async () => {
    await expectRejected("income", [INCOME[1], "does-not-exist", INCOME[0]], STALE_ERROR)
  })

  it("rejects an id that belongs to the other kind (expense id in income)", async () => {
    await expectRejected("income", [INCOME[1], EXPENSE[0], INCOME[0]], STALE_ERROR)
  })

  it("rejects an id that belongs to the other kind (income id in expense)", async () => {
    await expectRejected("expense", [INCOME[0]], STALE_ERROR)
  })

  it("rejects the wrong kind even if every id is valid for the other kind", async () => {
    await expectRejected("expense", [...INCOME], STALE_ERROR)
  })

  it("rejects more than 500 ids", async () => {
    const many = Array.from({ length: 501 }, (_, index) => `id-${index}`)
    await expectRejected("income", many, INVALID_ORDER_ERROR)
  })

  it("does not partially apply: one bad id aborts the whole reorder", async () => {
    await authenticate()
    const before = await snapshot()

    const result = await reorderCategories("income", [INCOME[2], INCOME[1], "nope"])

    expect(result.ok).toBe(false)
    expect(await snapshot()).toEqual(before)
    expect(await ids("income")).toEqual([...INCOME, ARCHIVED_INCOME])
  })
})

describe("SortableCategoryList markup", () => {
  function item(overrides: Partial<SortableCategoryItem> & { id: string }): SortableCategoryItem {
    return { name: "Food", icon: "🍔", color: "#ff0000", ...overrides }
  }

  function render(items: SortableCategoryItem[], kind: "income" | "expense" = "expense"): string {
    return renderToStaticMarkup(createElement(SortableCategoryList, { kind, categories: items }))
  }

  const two = [
    item({ id: "c1", name: "Food", icon: "🍔", color: "#ff0000" }),
    item({ id: "c2", name: "Rent", icon: "🏠", color: "#00aa11" }),
  ]

  it("renders a divided list with one row per category", () => {
    const html = render(two)

    expect(html).toMatch(/<ul class="divide-y divide-border[ "]/)
    expect(html.match(/<li\b/g)).toHaveLength(2)
  })

  it("renders rows in the order given", () => {
    const html = render([...two].reverse())

    expect(html.indexOf("Rent")).toBeGreaterThan(-1)
    expect(html.indexOf("Rent")).toBeLessThan(html.indexOf("Food"))
  })

  it("renders a labelled grip button per row", () => {
    const html = render(two)

    expect(html).toContain('aria-label="Reorder Food"')
    expect(html).toContain('aria-label="Reorder Rent"')
    expect(html.match(/<button\b[^>]*type="button"/g)).toHaveLength(2)
    expect(html).toContain("Drag to reorder, or use Up/Down arrow keys")
  })

  it("renders the emoji icon in a bubble tinted with the category colour", () => {
    const html = render(two)

    expect(html).toContain("🍔")
    expect(html).toContain("background-color:#ff000014")
    expect(html).toContain("border-color:#ff000033")
    expect(html).toContain("background-color:#00aa1114")
  })

  it("renders an edit link per category", () => {
    const html = render(two)

    expect(html).toContain('href="/categories/c1/edit"')
    expect(html).toContain('aria-label="Edit Food"')
    expect(html).toContain('href="/categories/c2/edit"')
    expect(html).toContain('aria-label="Edit Rent"')
  })

  it("escapes category names", () => {
    const html = render([item({ id: "x", name: "<script>alert(1)</script>" })])

    expect(html).not.toContain("<script>")
    expect(html).toContain("&lt;script&gt;")
  })

  it("renders no error note and no dragging state initially", () => {
    const html = render(two)

    expect(html).not.toContain("select-none")
    expect(html).not.toContain("Could not save category order")
  })

  it("renders an empty list for no categories", () => {
    expect(render([]).match(/<li\b/g)).toBeNull()
  })
})

describe("CategoriesPage", () => {
  async function renderPage(): Promise<string> {
    const { default: CategoriesPage } = await import("@/app/(app)/categories/page")
    return renderToStaticMarkup(await CategoriesPage())
  }

  const HINT = "Drag categories to arrange them — transaction pickers follow this order."

  it("shows the helper hint and sortable lists when a kind has 2+ active categories", async () => {
    await authenticate()
    const html = await renderPage()

    expect(html).toContain(HINT)
    expect(html).toContain('aria-label="Reorder Salary"')
    expect(html).toContain('aria-label="Reorder Food"')
  })

  it("lists active categories in sortOrder and archived ones only under Restore", async () => {
    await authenticate()
    await reorderCategories("income", [INCOME[2], INCOME[0], INCOME[1]])
    const html = await renderPage()

    expect(html.indexOf("Reorder Gift")).toBeLessThan(html.indexOf("Reorder Salary"))
    expect(html.indexOf("Reorder Salary")).toBeLessThan(html.indexOf("Reorder Bonus"))
    expect(html).not.toContain("Reorder Old income")
    expect(html).toContain("Old income")
    expect(html).toContain("Restore")
  })

  it("hides the hint when no kind has more than one active category", async () => {
    await insertCategory({ id: "only-inc", name: "Salary", kind: "income" })
    await insertCategory({ id: "only-exp", name: "Food", kind: "expense" })
    const html = await renderPage()

    expect(html).not.toContain(HINT)
    expect(html).toContain('aria-label="Reorder Salary"')
  })

  it("shows the empty state without the hint when there are no categories", async () => {
    const html = await renderPage()

    expect(html).toContain("No categories yet")
    expect(html).not.toContain(HINT)
  })
})
