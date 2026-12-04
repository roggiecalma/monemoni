"use client"

import { useCallback } from "react"

import { Icon } from "@/components/ui/icons"
import { ErrorNote } from "@/components/ui/primitives"
import { useSortableList } from "@/components/ui/useSortableList"
import { reorderCategories } from "@/lib/actions/categories"
import type { CategoryKind } from "@/lib/db/schema"

export interface SortableCategoryItem {
  id: string
  name: string
  icon: string
  color: string
}

interface SortableCategoryListProps {
  kind: CategoryKind
  categories: SortableCategoryItem[]
}

/**
 * Interactive category list with pointer drag-and-drop and keyboard reordering.
 *
 * Persists the new order via `reorderCategories` and refreshes the router so
 * server-rendered views (including transaction pickers) reflect the updated order.
 */
export function SortableCategoryList({ kind, categories }: SortableCategoryListProps) {
  const handleReorder = useCallback(
    (orderedIds: string[]) => reorderCategories(kind, orderedIds),
    [kind],
  )

  const {
    items,
    draggingId,
    error,
    setItemRef,
    setGripRef,
    handleRowPointerDown,
    handleGripPointerDown,
    handleGripKeyDown,
  } = useSortableList({
    items: categories,
    onReorder: handleReorder,
    fallbackError: "Could not save category order. Please try again.",
  })

  return (
    <div>
      {error ? (
        <div className="border-b border-border p-3">
          <ErrorNote message={error} />
        </div>
      ) : null}

      <ul className={`divide-y divide-border ${draggingId ? "select-none" : ""}`}>
        {items.map((category) => {
          const isDragging = draggingId === category.id

          return (
            <li
              key={category.id}
              ref={(el) => setItemRef(category.id, el)}
              onPointerDown={(e) => handleRowPointerDown(e, category.id)}
              className={`group flex items-center justify-between gap-3 px-5 py-3 transition ${
                isDragging
                  ? "relative z-10 bg-brand-50/70 ring-2 ring-inset ring-brand-500/40 dark:bg-brand-900/20"
                  : "hover:bg-surface-muted/60"
              }`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  ref={(el) => setGripRef(category.id, el)}
                  aria-label={`Reorder ${category.name}`}
                  title="Drag to reorder, or use Up/Down arrow keys"
                  onPointerDown={(e) => handleGripPointerDown(e, category.id)}
                  onKeyDown={(e) => handleGripKeyDown(e, category.id)}
                  className="grid size-8 shrink-0 touch-none cursor-grab place-items-center rounded-lg text-ink-subtle transition hover:bg-surface-muted hover:text-ink active:cursor-grabbing"
                >
                  <Icon name="grip" className="size-4" />
                </button>
                <span
                  aria-hidden="true"
                  className="grid size-9 shrink-0 place-items-center rounded-xl border text-base"
                  style={{
                    backgroundColor: `${category.color}14`,
                    borderColor: `${category.color}33`,
                  }}
                >
                  {category.icon}
                </span>
                <span className="truncate text-sm font-medium">{category.name}</span>
              </div>
              <a
                href={`/categories/${category.id}/edit`}
                aria-label={`Edit ${category.name}`}
                className="grid size-8 shrink-0 place-items-center rounded-lg border border-transparent text-ink-subtle opacity-70 transition hover:border-border hover:bg-surface hover:text-ink group-hover:opacity-100"
              >
                <Icon name="pencil" className="size-3.5" />
              </a>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
