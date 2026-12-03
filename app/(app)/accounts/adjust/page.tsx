import { redirect } from "next/navigation"
import { connection } from "next/server"

import { adjustAccountBalance } from "@/lib/actions/adjustments"
import { todayKey } from "@/lib/dates"
import { getAccountBalances, getAccounts } from "@/lib/db/queries"
import { formatPeso } from "@/lib/money/format"
import { ACCOUNT_TYPE_LABELS } from "@/lib/validation/accounts"
import { ADJUSTMENT_ERROR_MESSAGES, lookupMessage } from "@/lib/validation/adjustments"

import { AdjustmentFields } from "@/components/accounts/AdjustmentFields"
import { Icon } from "@/components/ui/icons"
import { Field, FormPanel, InlineNote, PageHeader } from "@/components/ui/primitives"
import { inputClass, panelClass, primaryButtonClass } from "@/lib/ui"

/**
 * Dedicated balance adjustment screen.
 *
 * Pure Server Component: shows every active account with its live tracked
 * balance (linking to `/accounts/[id]/adjust` for account-specific copy) and
 * also provides a direct form with an account selector.
 */
export default async function AdjustBalancePage({
  searchParams,
}: {
  searchParams: Promise<{ accountId?: string; error?: string }>
}) {
  await connection()

  const [activeAccounts, balances] = await Promise.all([
    getAccounts({ includeArchived: false }),
    getAccountBalances(),
  ])

  const balanceById = new Map(balances.map((balance) => [balance.id, balance.balance]))

  async function submit(formData: FormData): Promise<void> {
    "use server"
    const result = await adjustAccountBalance(formData)
    if (result) {
      const rawAccountId = formData.get("accountId")
      const accountId = typeof rawAccountId === "string" ? rawAccountId.trim() : ""
      const params = new URLSearchParams({ error: result.code })
      if (
        accountId.length > 0 &&
        result.code !== "account-invalid" &&
        result.code !== "account-required"
      ) {
        params.set("accountId", accountId)
      }
      redirect(`/accounts/adjust?${params.toString()}`)
    }
  }

  const { accountId, error } = await searchParams
  const message = lookupMessage(ADJUSTMENT_ERROR_MESSAGES, error)
  const selectedAccountId =
    accountId && activeAccounts.some((account) => account.id === accountId) ? accountId : ""

  function formatAccountBalance(accountIdValue: string, isLiability: boolean): string {
    const balance = balanceById.get(accountIdValue) ?? 0
    if (isLiability && balance < 0) {
      return `${formatPeso(Math.abs(balance))} owed`
    }
    return formatPeso(balance)
  }

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <a
        href="/accounts"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted transition hover:text-ink"
      >
        <Icon name="arrow-left" className="size-3.5" />
        Back to accounts
      </a>

      <PageHeader
        eyebrow="Accounts"
        title="Adjust balance"
        description="Enter the actual balance of any active account. MoneMoni calculates the difference and records an adjustment transaction."
      />

      {activeAccounts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-strong bg-surface-raised px-6 py-12 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300">
            <Icon name="wallet" className="size-5" />
          </span>
          <h2 className="mt-3 text-base font-semibold">No active accounts to adjust</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-ink-muted">
            Create an account or restore an archived one first before recording a balance
            adjustment.
          </p>
          <a href="/accounts/new" className={`${primaryButtonClass} mt-4`}>
            <Icon name="plus" className="size-4" />
            New account
          </a>
        </div>
      ) : (
        <>
          <form action={submit}>
            <FormPanel>
              <Field
                htmlFor="accountId"
                label="Account"
                hint="Live tracked balances are shown next to each account."
              >
                <select
                  id="accountId"
                  name="accountId"
                  required
                  defaultValue={selectedAccountId}
                  className={inputClass}
                >
                  <option value="">Choose an account</option>
                  {activeAccounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name} — {formatAccountBalance(account.id, account.isLiability)}
                    </option>
                  ))}
                </select>
              </Field>

              <InlineNote icon="sliders">
                For credit cards or liability accounts, enter the positive amount you currently
                owe (0 if paid off).
              </InlineNote>

              <AdjustmentFields
                balanceLabel="Actual current balance"
                balanceHint="Enter the real balance shown in your wallet, bank app, or card statement. Zero is allowed."
                defaultDate={todayKey()}
                error={message}
              />
            </FormPanel>
          </form>

          <section className={`${panelClass} overflow-hidden`}>
            <div className="border-b border-border px-5 py-3.5">
              <h2 className="text-sm font-semibold text-ink">Current tracked balances</h2>
              <p className="text-xs text-ink-muted">
                Select an account to open its dedicated adjustment screen.
              </p>
            </div>
            <ul className="divide-y divide-border">
              {activeAccounts.map((account) => {
                const balance = balanceById.get(account.id) ?? 0
                const owedAmount = account.isLiability && balance < 0

                return (
                  <li key={account.id}>
                    <a
                      href={`/accounts/${account.id}/adjust`}
                      className="flex items-center justify-between gap-3 px-5 py-3.5 transition hover:bg-surface-muted/60"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">{account.name}</p>
                        <p className="text-xs text-ink-muted">
                          {account.isLiability ? "Liability" : ACCOUNT_TYPE_LABELS[account.type]}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5">
                        <span
                          className={`text-sm font-semibold tabular-nums ${
                            owedAmount ? "text-expense" : "text-ink"
                          }`}
                        >
                          {formatPeso(owedAmount ? Math.abs(balance) : balance)}
                          {owedAmount ? (
                            <span className="ml-1 text-xs font-normal text-ink-muted">owed</span>
                          ) : null}
                        </span>
                        <Icon name="chevron-right" className="size-4 text-ink-subtle" />
                      </div>
                    </a>
                  </li>
                )
              })}
            </ul>
          </section>
        </>
      )}
    </div>
  )
}
