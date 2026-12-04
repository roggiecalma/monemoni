"use client"

import { Icon, type IconName } from "@/components/ui/icons"
import { ErrorNote } from "@/components/ui/primitives"
import { useSortableList } from "@/components/ui/useSortableList"
import { reorderAccounts } from "@/lib/actions/accounts"
import type { AccountType } from "@/lib/db/schema"
import { ACCOUNT_TYPE_LABELS } from "@/lib/validation/accounts"

const ACCOUNT_TYPE_ICONS: Record<AccountType, IconName> = {
  cash: "cash",
  bank: "bank",
  ewallet: "phone",
  card: "card",
}

export interface SortableAccountItem {
  id: string
  name: string
  type: AccountType
  isLiability: boolean
  formattedBalance: string
  owedAmount: boolean
  lastUpdatedText?: string
}

interface SortableAccountListProps {
  accounts: SortableAccountItem[]
}

/**
 * Interactive account list with pointer drag-and-drop and keyboard reordering.
 *
 * Persists the new order via `reorderAccounts` and refreshes the router so
 * server-rendered views (including the dashboard) reflect the updated order.
 */
export function SortableAccountList({ accounts }: SortableAccountListProps) {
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
    items: accounts,
    onReorder: reorderAccounts,
    fallbackError: "Could not save account order. Please try again.",
  })

  return (
    <div className="space-y-3">
      {error ? <ErrorNote message={error} /> : null}

      {items.length > 1 ? (
        <p className="text-xs text-ink-muted">
          Drag accounts to arrange them — your dashboard follows this order.
        </p>
      ) : null}

      <ul className={`grid grid-cols-1 gap-4 ${draggingId ? "select-none" : ""}`}>
        {items.map((account) => {
          const isDragging = draggingId === account.id

          return (
            <li
              key={account.id}
              ref={(el) => setItemRef(account.id, el)}
              onPointerDown={(e) => handleRowPointerDown(e, account.id)}
              className={`group relative overflow-hidden rounded-2xl border bg-surface-raised p-4 shadow-sm ring-1 ring-black/[0.015] transition dark:ring-white/[0.02] ${
                isDragging
                  ? "z-10 border-brand-500 shadow-lg ring-2 ring-brand-500/35"
                  : "border-border hover:-translate-y-0.5 hover:border-border-strong hover:shadow-md"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <button
                    type="button"
                    ref={(el) => setGripRef(account.id, el)}
                    aria-label={`Reorder ${account.name}`}
                    title="Drag to reorder, or use Up/Down arrow keys"
                    onPointerDown={(e) => handleGripPointerDown(e, account.id)}
                    onKeyDown={(e) => handleGripKeyDown(e, account.id)}
                    className="grid size-8 shrink-0 touch-none cursor-grab place-items-center rounded-lg text-ink-subtle transition hover:bg-surface-muted hover:text-ink active:cursor-grabbing"
                  >
                    <Icon name="grip" className="size-4" />
                  </button>

                  <span
                    className={`grid size-9 shrink-0 place-items-center rounded-xl ${
                      account.isLiability
                        ? "bg-expense/10 text-expense"
                        : "bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300"
                    }`}
                  >
                    <Icon name={ACCOUNT_TYPE_ICONS[account.type]} className="size-4" />
                  </span>

                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold text-ink">{account.name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span
                        className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                          account.isLiability
                            ? "bg-expense/10 text-expense"
                            : "bg-surface-sunken text-ink-muted"
                        }`}
                      >
                        {account.isLiability ? "OWED" : ACCOUNT_TYPE_LABELS[account.type]}
                      </span>
                      {account.lastUpdatedText ? (
                        <span className="text-[11px] text-ink-muted">
                          Updated {account.lastUpdatedText}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="flex w-full items-center justify-between gap-2 border-t border-border/60 pt-2.5 sm:w-auto sm:shrink-0 sm:justify-end sm:border-t-0 sm:pt-0">
                  <div className="flex items-center gap-0.5">
                    <a
                      href={`/accounts/${account.id}/adjust`}
                      aria-label={`Adjust ${account.name} balance`}
                      title="Adjust balance"
                      className="grid size-8 place-items-center rounded-lg border border-transparent text-ink-subtle transition hover:border-border hover:bg-surface-muted hover:text-ink"
                    >
                      <Icon name="sliders" className="size-3.5" />
                    </a>
                    <a
                      href={`/accounts/${account.id}/edit`}
                      aria-label={`Edit ${account.name}`}
                      title="Edit account"
                      className="grid size-8 place-items-center rounded-lg border border-transparent text-ink-subtle transition hover:border-border hover:bg-surface-muted hover:text-ink"
                    >
                      <Icon name="pencil" className="size-3.5" />
                    </a>
                  </div>
                  <p
                    className={`shrink-0 font-display text-2xl font-semibold tracking-tight tabular-nums ${
                      account.owedAmount ? "text-expense" : "text-ink"
                    }`}
                  >
                    {account.formattedBalance}
                  </p>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
