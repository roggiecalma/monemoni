"use client"

import { useRouter } from "next/navigation"
import { useCallback, useEffect, useRef, useState } from "react"

import { moveArrayItem } from "@/lib/validation/order"

export type ReorderResult = { ok: true } | { ok: false; error: string }

interface UseSortableListOptions<T extends { id: string }> {
  items: T[]
  onReorder: (orderedIds: string[]) => Promise<ReorderResult>
  fallbackError: string
}

/**
 * Shared drag-and-drop and keyboard reordering hook for vertical lists.
 *
 * Supports:
 * - Immediate pointer drag from the grip handle (mouse, touch, pen).
 * - Mouse drag from anywhere on the row (ignoring `a, button`) after a >5px
 *   vertical threshold.
 * - Vertical midpoint swap without downward overshoot.
 * - `ArrowUp` / `ArrowDown` keyboard reordering on the grip handle with focus
 *   retention.
 * - Optimistic state updates, `try/catch` error revert, and `router.refresh()`.
 */
export function useSortableList<T extends { id: string }>({
  items: serverItems,
  onReorder,
  fallbackError,
}: UseSortableListOptions<T>) {
  const router = useRouter()
  const [items, setItems] = useState<T[]>(serverItems)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const itemsRef = useRef<T[]>(items)
  itemsRef.current = items

  const draggingIdRef = useRef<string | null>(null)
  const itemRefs = useRef<Map<string, HTMLLIElement>>(new Map())
  const gripRefs = useRef<Map<string, HTMLButtonElement>>(new Map())

  // Sync with server-provided items when not actively dragging.
  useEffect(() => {
    if (!draggingIdRef.current) {
      setItems(serverItems)
      itemsRef.current = serverItems
    }
  }, [serverItems])

  const persistOrder = useCallback(
    async (nextItems: T[], previousItems: T[]) => {
      setError(null)
      try {
        const result = await onReorder(nextItems.map((item) => item.id))
        if (!result.ok) {
          setItems(previousItems)
          itemsRef.current = previousItems
          setError(result.error)
          return
        }
        router.refresh()
      } catch {
        setItems(previousItems)
        itemsRef.current = previousItems
        setError(fallbackError)
      }
    },
    [fallbackError, onReorder, router],
  )

  const startDragSession = useCallback(
    (itemId: string, startY: number, immediate: boolean) => {
      const initialItems = itemsRef.current
      let active = immediate
      draggingIdRef.current = immediate ? itemId : null
      if (immediate) {
        setDraggingId(itemId)
      }
      setError(null)

      const cleanup = () => {
        window.removeEventListener("pointermove", onPointerMove)
        window.removeEventListener("pointerup", onPointerUp)
        window.removeEventListener("pointercancel", onPointerCancel)
        draggingIdRef.current = null
        setDraggingId(null)
      }

      const onPointerMove = (moveEvent: PointerEvent) => {
        if (!active) {
          if (Math.abs(moveEvent.clientY - startY) <= 5) {
            return
          }
          active = true
          draggingIdRef.current = itemId
          setDraggingId(itemId)
        }

        const currentItems = itemsRef.current
        const fromIndex = currentItems.findIndex((item) => item.id === itemId)
        if (fromIndex === -1) return

        // Find target index by comparing pointer Y against each item's midpoint.
        let toIndex = fromIndex
        for (let i = 0; i < currentItems.length; i++) {
          const el = itemRefs.current.get(currentItems[i].id)
          if (!el) continue
          const rect = el.getBoundingClientRect()
          const midpoint = (rect.top + rect.bottom) / 2
          if (i < fromIndex && moveEvent.clientY < midpoint) {
            toIndex = i
            break
          }
          if (i > fromIndex && moveEvent.clientY > midpoint) {
            toIndex = i
          }
        }

        if (toIndex !== fromIndex) {
          const reordered = moveArrayItem(currentItems, fromIndex, toIndex)
          itemsRef.current = reordered
          setItems(reordered)
        }
      }

      const onPointerUp = () => {
        const wasActive = active
        cleanup()
        if (!wasActive) return

        const finalItems = itemsRef.current
        const orderChanged = finalItems.some((item, idx) => item.id !== initialItems[idx]?.id)
        if (orderChanged) {
          void persistOrder(finalItems, initialItems)
        }
      }

      const onPointerCancel = () => {
        const wasActive = active
        cleanup()
        if (wasActive) {
          setItems(initialItems)
          itemsRef.current = initialItems
        }
      }

      window.addEventListener("pointermove", onPointerMove)
      window.addEventListener("pointerup", onPointerUp)
      window.addEventListener("pointercancel", onPointerCancel)
    },
    [persistOrder],
  )

  const handleGripKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, itemId: string) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return
      e.preventDefault()

      const currentItems = itemsRef.current
      const fromIndex = currentItems.findIndex((item) => item.id === itemId)
      if (fromIndex === -1) return

      const toIndex = e.key === "ArrowUp" ? fromIndex - 1 : fromIndex + 1
      if (toIndex < 0 || toIndex >= currentItems.length) return

      const nextItems = moveArrayItem(currentItems, fromIndex, toIndex)
      setItems(nextItems)
      itemsRef.current = nextItems

      // Keep focus on the moved grip handle after React re-renders.
      requestAnimationFrame(() => {
        gripRefs.current.get(itemId)?.focus()
      })

      void persistOrder(nextItems, currentItems)
    },
    [persistOrder],
  )

  const setItemRef = useCallback((itemId: string, el: HTMLLIElement | null) => {
    if (el) {
      itemRefs.current.set(itemId, el)
    } else {
      itemRefs.current.delete(itemId)
    }
  }, [])

  const setGripRef = useCallback((itemId: string, el: HTMLButtonElement | null) => {
    if (el) {
      gripRefs.current.set(itemId, el)
    } else {
      gripRefs.current.delete(itemId)
    }
  }, [])

  const handleRowPointerDown = useCallback(
    (e: React.PointerEvent<HTMLLIElement>, itemId: string) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return
      const target = e.target as HTMLElement | null
      if (target?.closest("a, button")) return
      startDragSession(itemId, e.clientY, false)
    },
    [startDragSession],
  )

  const handleGripPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, itemId: string) => {
      e.preventDefault()
      startDragSession(itemId, e.clientY, true)
    },
    [startDragSession],
  )

  return {
    items,
    draggingId,
    error,
    setItemRef,
    setGripRef,
    handleRowPointerDown,
    handleGripPointerDown,
    handleGripKeyDown,
  }
}
