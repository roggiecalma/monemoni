/**
 * MoneMoni — shared pure order validation and array-reordering helpers.
 */

/**
 * Validates a list of entity IDs submitted by a reorder action.
 *
 * Ensures `orderedIds` is a non-empty array (at most 500 items) of non-empty
 * trimmed strings with no duplicates.
 */
export function validateOrderIds(
  orderedIds: unknown,
): { ok: true; ids: string[] } | { ok: false } {
  if (!Array.isArray(orderedIds) || orderedIds.length === 0 || orderedIds.length > 500) {
    return { ok: false }
  }

  const ids: string[] = []
  for (const item of orderedIds) {
    if (typeof item !== "string") {
      return { ok: false }
    }
    const trimmed = item.trim()
    if (trimmed.length === 0) {
      return { ok: false }
    }
    ids.push(trimmed)
  }

  if (new Set(ids).size !== ids.length) {
    return { ok: false }
  }

  return { ok: true, ids }
}

/**
 * Returns a new array with the item at `fromIndex` moved to `toIndex`.
 *
 * If either index is out of bounds or `fromIndex === toIndex`, returns a
 * shallow copy without modifying the order.
 */
export function moveArrayItem<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number,
): T[] {
  const next = [...items]
  if (
    fromIndex < 0 ||
    fromIndex >= items.length ||
    toIndex < 0 ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return next
  }

  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  return next
}
