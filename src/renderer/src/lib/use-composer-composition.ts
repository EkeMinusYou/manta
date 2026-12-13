import { useRef, useState } from 'react'
import { composerLiveComposition, type ComposerLiveComposition } from '@shared/composer-markdown'

// Chromium fires compositionupdate before replacing the textarea text.
// Read the post-edit DOM in input. The IME can move the caret inside the
// preedit, so keep the original selection's trailing text out of the range.
export function useComposerComposition(
  setComposing: (active: boolean) => void,
  setDraft: (value: string) => void
) {
  const [liveComposition, setLiveComposition] =
    useState<ComposerLiveComposition | null>(null)
  const suffixLength = useRef(0)
  const compositionHandlers = {
    onCompositionStart({ currentTarget }: React.CompositionEvent<HTMLTextAreaElement>) {
      suffixLength.current = currentTarget.value.length - currentTarget.selectionEnd
      setComposing(true)
    },
    onInput({ currentTarget, nativeEvent }: React.InputEvent<HTMLTextAreaElement>) {
      if (!nativeEvent.isComposing) return
      const text = currentTarget.value
      const end = text.length - suffixLength.current
      setLiveComposition(composerLiveComposition(text, end, nativeEvent.data?.length ?? 0))
    },
    onCompositionEnd({ currentTarget }: React.CompositionEvent<HTMLTextAreaElement>) {
      setComposing(false)
      setLiveComposition(null)
      setDraft(currentTarget.value)
    }
  }
  return { liveComposition, compositionHandlers }
}
