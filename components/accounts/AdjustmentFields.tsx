import { ADJUSTMENT_NOTE_MAX_LENGTH } from "@/lib/validation/adjustments"

import { Icon } from "@/components/ui/icons"
import { ErrorNote, Field } from "@/components/ui/primitives"
import { inputClass, primaryButtonClass } from "@/lib/ui"

/**
 * Shared form fields for balance adjustment screens.
 *
 * Pure Server Component: uses native HTML controls and ships zero client
 * JavaScript.
 */
export function AdjustmentFields({
  balanceLabel,
  balanceHint,
  placeholder = "0.00",
  defaultDate,
  error,
  submitLabel = "Adjust balance",
}: {
  balanceLabel: string
  balanceHint: string
  placeholder?: string
  defaultDate: string
  error: string | null
  submitLabel?: string
}) {
  return (
    <>
      <Field htmlFor="actualBalance" label={balanceLabel} hint={balanceHint}>
        <div className="relative">
          <span className="pointer-events-none absolute inset-y-0 left-3.5 grid place-items-center text-sm font-medium text-ink-subtle">
            ₱
          </span>
          <input
            id="actualBalance"
            name="actualBalance"
            type="text"
            inputMode="decimal"
            required
            placeholder={placeholder}
            className={`${inputClass} pl-8`}
          />
        </div>
      </Field>

      <Field
        htmlFor="date"
        label="Date"
        hint="Optional — defaults to today if left blank."
      >
        <input
          id="date"
          name="date"
          type="date"
          defaultValue={defaultDate}
          className={inputClass}
        />
      </Field>

      <Field
        htmlFor="note"
        label="Note"
        hint="Optional — recorded on the adjustment transaction."
      >
        <textarea
          id="note"
          name="note"
          rows={2}
          maxLength={ADJUSTMENT_NOTE_MAX_LENGTH}
          placeholder="Reconciled against bank app"
          className={`${inputClass} resize-y`}
        />
      </Field>

      {error ? <ErrorNote message={error} /> : null}

      <button type="submit" className={`${primaryButtonClass} w-full`}>
        <Icon name="check" className="size-4" />
        {submitLabel}
      </button>
    </>
  )
}
