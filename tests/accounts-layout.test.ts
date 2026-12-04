/**
 * MoneMoni — single-column accounts layout.
 *
 * Pages are async Server Components behind `requireSession()`, so they cannot
 * be rendered under Vitest without a DOM/React renderer. Like the source checks
 * in sentry.test.ts, these assert on the page source: the account lists must be
 * one column at every breakpoint.
 */

import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { describe, expect, it } from "vitest"

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8")

const SINGLE_COLUMN = /className=(?:"|\{`)grid grid-cols-1 gap-(3|4)[ "`]/

/** The opening tag of the closest `<ul>` before the account map. */
function listTag(source: string, anchor: string): string {
  const index = source.indexOf(anchor)
  const start = source.lastIndexOf("<ul", index)
  return source.slice(start, index)
}
const MULTI_COLUMN = /\b(?:sm|md|lg|xl|2xl):grid-cols-[2-9]/

const targets = [
  {
    name: "SortableAccountList",
    file: "components/accounts/SortableAccountList.tsx",
    // The sortable list adds a dragging-state class after the grid classes.
    ulOpen: "<ul className={`grid grid-cols-1 gap-4 ",
    gap: "gap-4",
    anchor: "{items.map(",
  },
  {
    name: "DashboardPage",
    file: "app/(app)/dashboard/page.tsx",
    ulOpen: '<ul className="grid grid-cols-1 gap-3">',
    gap: "gap-3",
    anchor: "{balances.map((balance) => {",
  },
]

describe("single-column accounts layout", () => {
  describe("AccountsPage", () => {
    const source = read("app/(app)/accounts/page.tsx")

    it("delegates the active account list to <SortableAccountList", () => {
      expect(source).toContain("<SortableAccountList")
      expect(source).toContain("accounts={sortableAccounts}")
      expect(source).toContain('from "@/components/accounts/SortableAccountList"')
    })

    it("no longer renders the active account map inline", () => {
      expect(source).not.toContain("{active.map(")
    })
  })

  for (const { name, file, ulOpen, gap, anchor } of targets) {
    describe(name, () => {
      const source = read(file)

      it("renders the account list as a one-column grid", () => {
        expect(source).toContain(ulOpen)
        expect(ulOpen).toContain(`grid grid-cols-1 ${gap}`)
      })

      it("places the one-column grid directly before the account map", () => {
        const index = source.indexOf(anchor)
        expect(index).toBeGreaterThan(-1)
        expect(listTag(source, anchor)).toMatch(SINGLE_COLUMN)
      })

      it("has no responsive multi-column classes on the account list", () => {
        expect(listTag(source, anchor)).not.toMatch(MULTI_COLUMN)
      })
    })
  }

  describe("loading skeleton", () => {
    const source = read("app/(app)/loading.tsx")

    it("uses a one-column grid for the account placeholders", () => {
      expect(source).toContain('<div className="grid grid-cols-1 gap-3">')
    })

    it("has no sm:/xl: multi-column classes on the placeholder grid", () => {
      const start = source.indexOf('<div className="grid grid-cols-1 gap-3">')
      expect(start).toBeGreaterThan(-1)
      expect(source.slice(start, source.indexOf(">", start))).not.toMatch(MULTI_COLUMN)
      expect(source).not.toMatch(/\b(?:sm|xl):grid-cols-/)
    })
  })
})
