/**
 * MoneMoni — SubmitButton and its wiring in TransactionForm.
 *
 * There is no DOM library, so components are rendered to static markup with
 * `react-dom/server`. `useFormStatus()` always reports `pending: false` outside
 * a submitting form, so the `react-dom` hook is mocked to drive the pending
 * state; every other `react-dom` export is kept.
 */

import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const formStatus = vi.hoisted(() => ({ pending: false }))

vi.mock("react-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-dom")>()
  return { ...actual, useFormStatus: () => ({ ...formStatus }) }
})

import { TransactionForm } from "@/components/transactions/TransactionForm"
import { SubmitButton } from "@/components/ui/SubmitButton"
import { primaryButtonClass } from "@/lib/ui"

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8")

function button(props: Parameters<typeof SubmitButton>[0]): string {
  return renderToStaticMarkup(createElement(SubmitButton, props))
}

beforeEach(() => {
  formStatus.pending = false
})

describe("SubmitButton — idle", () => {
  it("renders an enabled submit button showing the label", () => {
    const html = button({ label: "Save record", pendingLabel: "Saving..." })

    expect(html).toContain('type="submit"')
    expect(html).not.toMatch(/\sdisabled(=|\s|>)/)
    expect(html).toContain('aria-disabled="false"')
    expect(html).toContain('aria-busy="false"')
    expect(html).toContain("Save record")
    expect(html).not.toContain("Saving...")
  })

  it("applies the className", () => {
    expect(button({ label: "Save", className: "btn w-full" })).toContain('class="btn w-full"')
  })

  it("renders no icon when none is given, and an svg when one is", () => {
    expect(button({ label: "Save" })).not.toContain("<svg")
    expect(button({ label: "Save", icon: "plus" })).toContain("<svg")
  })
})

describe("SubmitButton — pending", () => {
  beforeEach(() => {
    formStatus.pending = true
  })

  it("disables the button and flags it busy", () => {
    const html = button({ label: "Save record", pendingLabel: "Saving..." })

    expect(html).toMatch(/\sdisabled(=|\s|>)/)
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('aria-busy="true"')
  })

  it("shows the custom pendingLabel instead of the label", () => {
    const html = button({ label: "Save record", pendingLabel: "Saving..." })

    expect(html).toContain("Saving...")
    expect(html).not.toContain("Save record")
  })

  it("falls back to the label when no pendingLabel is given", () => {
    const html = button({ label: "Save record" })

    expect(html).toContain("Save record")
    expect(html).toMatch(/\sdisabled(=|\s|>)/)
  })

  it("keeps the optional icon while pending", () => {
    expect(button({ label: "Save", icon: "plus" })).toContain("<svg")
    expect(button({ label: "Save" })).not.toContain("<svg")
  })
})

describe("SubmitButton — source", () => {
  const source = read("components/ui/SubmitButton.tsx")

  it("is a client component using useFormStatus from react-dom", () => {
    expect(source.trimStart().startsWith('"use client"')).toBe(true)
    expect(source).toContain('import { useFormStatus } from "react-dom"')
  })
})

describe("TransactionForm wiring", () => {
  const baseProps = {
    action: async () => {},
    accounts: [],
    categories: [],
  }

  function form(props: Record<string, unknown> = {}): string {
    return renderToStaticMarkup(
      createElement(TransactionForm, {
        ...baseProps,
        submitLabel: "Save record",
        ...props,
      } as Parameters<typeof TransactionForm>[0]),
    )
  }

  it("renders the submit button inside the form with the given label", () => {
    const html = form()
    const formMarkup = html.slice(html.indexOf("<form"), html.indexOf("</form>"))

    expect(formMarkup).toContain('type="submit"')
    expect(formMarkup).toContain("Save record")
    expect(formMarkup).not.toContain("Saving...")
  })

  it("uses the primary button class, full width", () => {
    const html = form()

    expect(html).toContain(`class="${primaryButtonClass} w-full"`)
  })

  it("shows 'Saving...' and disables the button while the form is pending", () => {
    formStatus.pending = true
    const html = form()

    expect(html).toContain("Saving...")
    expect(html).not.toContain("Save record")
    expect(html).toContain('aria-busy="true"')
    expect(html).toMatch(/\sdisabled(=|\s|>)/)
  })

  it("defaults to the check icon and honours a custom submitIcon", () => {
    const withDefault = form()
    const withCustom = form({ submitIcon: "plus" })
    const buttonOf = (html: string) =>
      html.slice(html.indexOf('type="submit"'), html.indexOf("</button>"))

    expect(buttonOf(withDefault)).toContain("<svg")
    expect(buttonOf(withCustom)).toContain("<svg")
    expect(buttonOf(withDefault)).not.toBe(buttonOf(withCustom))
  })

  it("keeps native validation: required fields are still present", () => {
    const html = form()

    expect(html).toMatch(/<input[^>]*id="date"[^>]*required/)
    expect(html).toMatch(/<input[^>]*id="amount"[^>]*required/)
  })

  it("stays a Server Component and the new page still uses it", () => {
    expect(read("components/transactions/TransactionForm.tsx")).not.toContain('"use client"')
    expect(read("components/transactions/TransactionForm.tsx")).toContain(
      'import { SubmitButton } from "@/components/ui/SubmitButton"',
    )

    const page = read("app/(app)/transactions/new/page.tsx")
    expect(page).toContain("<TransactionForm")
    expect(page).toContain('submitLabel="Save record"')
  })
})
