/*
 * The automation time-of-day field (batch BN-3): a port of Orca's
 * AutomationTimeField (src/renderer/src/components/automations/
 * authoring/AutomationTimeField.tsx, MIT — see
 * THIRD-PARTY-NOTICES.md). Two digit inputs (hour 1–12 unpadded,
 * minute 00–59 padded) and an AM/PM toggle, replacing the native
 * <input type="time"> whose segmented editor and locale grammar
 * were the host OS's, not the app's. Digits commit on blur with
 * clamping (empty → min, non-numeric → the committed value), two
 * typed digits auto-commit, ArrowUp/Down step from the in-progress
 * text with wrap, Enter blurs (commits). The pure arithmetic lives
 * in @shared/automation-time. The value is an "HH:MM" 24-hour
 * string, the schedule form's existing state shape.
 */
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { Clock } from 'lucide-react'

import {
  formatAutomationTimeFromClockParts,
  getAutomationClockParts,
  resolveDigitCommit,
  resolveDigitStep,
  type AutomationClockParts
} from '@shared/automation-time'
import { cn } from '@renderer/lib/class-names'
import { t } from '@renderer/lib/i18n'
import { ImeInput } from '@renderer/lib/text-input/ime/ime-text-field'

const TIME_SHELL_CLASS =
  'flex h-9 w-full items-center gap-2 rounded-md border border-input bg-input/30 px-3 shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30'

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function TimeDigitInput({
  value,
  min,
  max,
  pad = true,
  ariaLabel,
  onCommit
}: {
  value: number
  min: number
  max: number
  pad?: boolean
  ariaLabel: string
  onCommit: (value: number) => void
}): React.JSX.Element {
  const [text, setText] = useState(pad ? pad2(value) : String(value))
  const [focused, setFocused] = useState(false)
  // Track last emitted commit so blur after 2-digit auto-commit does not re-fire.
  const lastCommittedRef = useRef(value)

  // Keep the visible digits in sync while the field is not being edited.
  useEffect(() => {
    lastCommittedRef.current = value
    if (!focused) {
      setText(pad ? pad2(value) : String(value))
    }
  }, [focused, pad, value])

  const commit = (raw: string): void => {
    const next = resolveDigitCommit(raw, value, min, max)
    setText(pad ? pad2(next) : String(next))
    if (next === lastCommittedRef.current) {
      return
    }
    lastCommittedRef.current = next
    onCommit(next)
  }

  return (
    <ImeInput
      type="text"
      inputMode="numeric"
      autoComplete="off"
      spellCheck={false}
      aria-label={ariaLabel}
      value={text}
      onFocus={(event) => {
        setFocused(true)
        event.currentTarget.select()
      }}
      onBlur={() => {
        setFocused(false)
        commit(text)
      }}
      onChange={(event) => {
        const next = event.target.value.replace(/\D/g, '').slice(0, 2)
        setText(next)
        if (next.length === 2) {
          commit(next)
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault()
          const next = resolveDigitStep(text, value, min, max, event.key === 'ArrowUp' ? 1 : -1)
          setText(pad ? pad2(next) : String(next))
          if (next !== lastCommittedRef.current) {
            lastCommittedRef.current = next
            onCommit(next)
          }
          return
        }
        if (event.key === 'Enter') {
          event.currentTarget.blur()
        }
      }}
      className="h-7 w-9 rounded-sm border-0 bg-transparent p-0 text-center text-sm tabular-nums tracking-wide text-foreground outline-none selection:bg-primary/20 focus-visible:bg-accent/50"
    />
  )
}

export function AutomationTimeField({
  time,
  mode = 'time',
  onTimeChange,
  className
}: {
  time: string
  mode?: 'time' | 'minute'
  onTimeChange: (time: string) => void
  className?: string
}): React.JSX.Element {
  const clock = getAutomationClockParts(time)
  // Read current clock parts in digit commits; sync after render to keep rendering pure.
  const clockRef = useRef(clock)
  useEffect(() => {
    clockRef.current = getAutomationClockParts(time)
  }, [time])

  const patchTime = (patch: Partial<AutomationClockParts>): void => {
    // Patch the ref immediately so multiple digit commits before parent rendering cannot clobber one another.
    const next = { ...clockRef.current, ...patch }
    clockRef.current = next
    onTimeChange(formatAutomationTimeFromClockParts(next))
  }

  return (
    <div className={cn(TIME_SHELL_CLASS, className)}>
      <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {mode === 'time' ? (
          <>
            <TimeDigitInput
              value={clock.hour12}
              min={1}
              max={12}
              pad={false}
              ariaLabel={t('時')}
              onCommit={(hour12) => patchTime({ hour12 })}
            />
            <span className="select-none text-sm text-muted-foreground" aria-hidden>
              :
            </span>
            <TimeDigitInput
              value={clock.minute}
              min={0}
              max={59}
              ariaLabel={t('分')}
              onCommit={(minute) => patchTime({ minute })}
            />
            <button
              type="button"
              // The label overrides the visible text, so name the current period explicitly.
              aria-label={`${t('午前・午後')}: ${clock.period}`}
              aria-pressed={clock.period === 'PM'}
              onClick={() => patchTime({ period: clock.period === 'AM' ? 'PM' : 'AM' })}
              className="ml-auto h-7 shrink-0 rounded-sm px-2 text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:bg-accent/60 focus-visible:text-foreground"
            >
              {clock.period}
            </button>
          </>
        ) : (
          <>
            <span className="select-none text-sm text-muted-foreground" aria-hidden>
              :
            </span>
            <TimeDigitInput
              value={clock.minute}
              min={0}
              max={59}
              ariaLabel={t('分')}
              onCommit={(minute) => patchTime({ minute })}
            />
          </>
        )}
      </div>
    </div>
  )
}
