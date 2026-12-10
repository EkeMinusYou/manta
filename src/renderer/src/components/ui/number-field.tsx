/*
 * Ported from Orca (src/renderer/src/components/settings/form-controls/
 * SettingsFormControls.tsx, NumberField), MIT — see
 * THIRD-PARTY-NOTICES.md. The commit grammar is Orca's verbatim:
 * a text draft, commit on blur (or Enter) only — trim, clamp to
 * min/max, integer check, invalid → revert to the saved value,
 * empty → revert (or onClear when provided; an empty re-blur does
 * not write again), never a per-keystroke commit.
 *
 * Composition differs by design: Orca's NumberField renders its own
 * SettingsRow (label + description + "· Default:" hint), while
 * Manta's settings rows live in App.tsx and carry their own labels
 * and descriptions — so this port is the control only, and the row
 * at the call site keeps its copy. The disabled-reason tooltip
 * wrapper is likewise dropped (no call site disables the field).
 */
import type React from 'react'
import { useState } from 'react'
import { Input } from './input'
import { cn } from '@renderer/lib/class-names'

export type NumberFieldProps = {
  /** undefined renders the field empty — pair it with `placeholder` and `onClear` for an unset state. */
  value: number | undefined
  min: number
  max?: number
  step?: number
  integer?: boolean
  onChange: (value: number) => void
  /** When set, emptying the field clears the setting instead of snapping back to the current value. */
  onClear?: () => void
  /** With `onClear`, a typed 0 clears the setting like an empty field (0 means "automatic"). */
  clearOnZero?: boolean
  placeholder?: string
  suffix?: string
  className?: string
  disabled?: boolean
  'aria-label'?: string
}

export function NumberField({
  value,
  min,
  max,
  step = 1,
  integer = false,
  onChange,
  onClear,
  clearOnZero = false,
  placeholder,
  suffix,
  className,
  disabled = false,
  'aria-label': ariaLabel
}: NumberFieldProps): React.JSX.Element {
  const [draft, setDraft] = useState(Number.isFinite(value) ? String(value) : '')
  const [prevValue, setPrevValue] = useState(value)

  if (value !== prevValue) {
    setPrevValue(value)
    setDraft(Number.isFinite(value) ? String(value) : '')
  }

  const commit = (): void => {
    if (disabled) {
      return
    }
    const revert = (): void => setDraft(Number.isFinite(value) ? String(value) : '')
    const trimmed = draft.trim()
    const next = Number(trimmed)
    if (trimmed === '' || (clearOnZero && next === 0)) {
      if (!onClear) {
        // Empty input resets rather than committing zero.
        revert()
        return
      }
      setDraft('')
      // Re-blurring an already-empty field must not write the setting again.
      if (value !== undefined) {
        onClear()
      }
      return
    }
    if (Number.isFinite(next) && (!integer || Number.isSafeInteger(next))) {
      const clamped = max === undefined ? Math.max(min, next) : Math.min(max, Math.max(min, next))
      if (clamped !== value) {
        onChange(clamped)
      }
      setDraft(String(clamped))
    } else {
      revert()
    }
  }

  return (
    <div className="flex items-center gap-2">
      <Input
        type="number"
        disabled={disabled}
        min={min}
        max={max}
        step={step}
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit()
          }
        }}
        className={cn('number-input-clean w-24 tabular-nums', className)}
      />
      {suffix ? <span className="shrink-0 text-xs text-muted-foreground">{suffix}</span> : null}
    </div>
  )
}
