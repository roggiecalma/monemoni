"use client"

import { useFormStatus } from "react-dom"

import { Icon, type IconName } from "@/components/ui/icons"

/**
 * Form submit button that disables itself while its parent `<form>` action is
 * pending. Uses `useFormStatus()` so native HTML5 validation still runs before
 * disabling, and the button re-enables if the action redirects back with an
 * error.
 */
export function SubmitButton({
  label,
  pendingLabel,
  icon,
  className,
}: {
  label: string
  pendingLabel?: string
  icon?: IconName
  className?: string
}) {
  const { pending } = useFormStatus()

  return (
    <button
      type="submit"
      disabled={pending}
      aria-disabled={pending}
      aria-busy={pending}
      className={className}
    >
      {icon ? <Icon name={icon} className="size-4" /> : null}
      {pending ? (pendingLabel ?? label) : label}
    </button>
  )
}
