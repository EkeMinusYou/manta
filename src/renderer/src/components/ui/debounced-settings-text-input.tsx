/*
 * Ported verbatim from Orca (src/renderer/src/components/settings/
 * form-controls/DebouncedSettingsTextInput.tsx), except the Input
 * import rewritten to the sibling ui module.
 * Orca is MIT-licensed — Copyright (c) 2026 Lovecast Inc.
 * See THIRD-PARTY-NOTICES.md at the repository root.
 */
import type React from 'react'
import { Input } from './input'
import { useDebouncedSettingsTextDraft } from './use-debounced-settings-text-draft'

type DebouncedSettingsTextInputProps = Omit<
  React.ComponentProps<typeof Input>,
  'value' | 'onChange' | 'onBlur'
> & {
  value: string
  commit: (next: string) => void
  onEdit?: () => void
}

/** Own debounced drafts in a component because Settings search conditionally calls account render functions that cannot own hooks. */
export function DebouncedSettingsTextInput({
  value,
  commit,
  onEdit,
  ...inputProps
}: DebouncedSettingsTextInputProps): React.JSX.Element {
  const draft = useDebouncedSettingsTextDraft({ value, commit })
  return (
    <Input
      {...inputProps}
      value={draft.value}
      onChange={(event) => {
        onEdit?.()
        draft.onChange(event.target.value)
      }}
      onBlur={draft.onBlur}
    />
  )
}
