import { notFound, redirect } from "next/navigation"
import { connection } from "next/server"

import { adjustAccountBalance } from "@/lib/actions/adjustments"
import { todayKey } from "@/lib/dates"
import { getAccountBalances, getAccountById } from "@/lib/db/queries"
import { formatPeso } from "@/lib/money/format"
import { ACCOUNT_TYPE_LABELS } from "@/lib/validation/accounts"
import {
  actualBalancePlaceholder,
  ADJUSTMENT_ERROR_MESSAGES,
  lookupMessage,
} from "@/lib/validation/adjustments"

import { AdjustmentFields } from "@/components/accounts/AdjustmentFields"
import { Icon } from "@/components/ui/icons"
import { FormPanel, InlineNote, PageHeader } from "@/components/ui/primitives"
import { panelClass, secondaryButtonClass } from "@/lib/ui"

/**
 * Per-account balance adjustment screen.
 *
 * Pure Server Component: posts to a Server Action with post/redirect/get and
 * ships zero client JavaScript.
 */
export default async function AdjustAccountBalancePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ error?: string }>
}) {
  await connection()

  const { id } = await params
  const [account, balances] = await Promise.all([getAccountById(id), getAccountBalances()])

  if (!account) {
    notFound()
  }

  const accountId = account.id
  const tracked = balances.find((balance) => balance.id === accountId)
  const currentBalance = tracked?.balance ?? account.openingBalance
  const owedAmount = account.isLiability && currentBalance < 0

  async function submit(formData: FormData): Promise<void> {
    "use server"
    formData.set("accountId", accountId)
    const result = await adjustAccountBalance(formData)
    if (result) {
      redirect(`/accounts/${accountId}/adjust?error=${encodeURIComponent(result.code)}`)
    }
  }

  const { error } = await searchParams
  const message = lookupMessage(ADJUSTMENT_ERROR_MESSAGES, error)

  const balanceLabel = account.isLiability ? "Actual amount owed" : "Actual current balance"
  const balanceHint = account.isLiability
    ? "Enter the positive amount you currently owe (0 if paid off). MoneMoni calculates the difference automatically."
    : "Enter the real balance shown in your wallet or bank app. Zero is allowed."

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <a
          href="/accounts"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted transition hover:text-ink"
        >
          <Icon name="arrow-left" className="size-3.5" />
          Back to accounts
        </a>
        <a
          href="/accounts/adjust"
          className="text-xs font-semibold text-brand-700 transition hover:underline dark:text-brand-400"
        >
          Switch account
        </a>
      </div>

      <PageHeader
        eyebrow="Adjust balance"
        title={account.name}
        description="Enter the actual balance and MoneMoni will create an adjustment transaction for the difference."
      />

      <div className={`${panelClass} flex items-center justify-between gap-4 px-5 py-4`}>
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">
            {account.isLiability ? "Current tracked amount owed" : "Current tracked balance"}
          </p>
          <p
            className={`mt-1 font-display text-2xl font-semibold tracking-tight tabular-nums ${
              owedAmount ? "text-expense" : "text-ink"
            }`}
          >
            {formatPeso(owedAmount ? Math.abs(currentBalance) : currentBalance)}
            {owedAmount ? (
              <span className="ml-1.5 font-sans text-xs font-normal text-ink-muted">owed</span>
            ) : null}
          </p>
        </div>

        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide ${
            account.isLiability
              ? "bg-expense/10 text-expense"
              : "bg-surface-sunken text-ink-muted"
          }`}
        >
          {account.isLiability ? "OWED" : ACCOUNT_TYPE_LABELS[account.type]}
        </span>
      </div>

      {account.archived ? (
        <div className="space-y-4">
          <InlineNote icon="alert">
            This account is archived. Restore it from the Accounts screen before adjusting its
            balance.
          </InlineNote>
          <a href="/accounts" className={`${secondaryButtonClass} w-full`}>
            Go to accounts
          </a>
        </div>
      ) : (
        <form action={submit}>
          <FormPanel>
            <AdjustmentFields
              balanceLabel={balanceLabel}
              balanceHint={balanceHint}
              placeholder={actualBalancePlaceholder(currentBalance, account.isLiability)}
              defaultDate={todayKey()}
              error={message}
            />
          </FormPanel>
        </form>
      )}

      <p className="text-center text-xs text-ink-subtle">
        An adjustment records a single income or expense entry under Others so your ledger history
        stays intact.
      </p>
    </div>
  )
}
