import { useCallback, useEffect, useRef, useState } from 'react'
import { isLongPaste, PASTED_TEXT_FILE_NAME } from '@shared/composer-paste'
import { rememberPastedImage } from '@renderer/components/AttachmentChips'
import type { SessionAttachment } from '@renderer/types'

/**
 * Composer file drag-and-drop (batch Y) — Orca's native-chat drop
 * contract at Manta's scale. A drag is claimed ONLY when its
 * dataTransfer carries OS files (the `Files` type): dragover is
 * prevented with a copy effect so the surface accepts the drop,
 * and the drop delivers the files. Every other drag (text, links)
 * is never intercepted — dragging text into the textarea keeps its
 * native behavior, and an unclaimed file drop elsewhere is not
 * this surface's business. The whole conversation surface (main,
 * side, group) is the target, as Orca's whole pane is; the staged
 * files join the conversation's pending attachments through the
 * picker's own intake.
 */
export function useFileDrop(onFiles: (files: File[]) => void): {
  dragActive: boolean
  dropProps: {
    onDragEnter: (event: React.DragEvent) => void
    onDragOver: (event: React.DragEvent) => void
    onDragLeave: (event: React.DragEvent) => void
    onDrop: (event: React.DragEvent) => void
  }
} {
  const [dragActive, setDragActive] = useState(false)
  const depthRef = useRef(0)
  const callbackRef = useRef(onFiles)
  useEffect(() => {
    callbackRef.current = onFiles
  }, [onFiles])
  const reset = useCallback((): void => {
    depthRef.current = 0
    setDragActive(false)
  }, [])
  // A drag that ends outside the surface (or the window) must not
  // leave the overlay up: document-level drop/dragend always reset.
  useEffect(() => {
    document.addEventListener('drop', reset)
    document.addEventListener('dragend', reset)
    return () => {
      document.removeEventListener('drop', reset)
      document.removeEventListener('dragend', reset)
    }
  }, [reset])
  const isFileDrag = (event: React.DragEvent): boolean =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files')
  return {
    dragActive,
    dropProps: {
      onDragEnter: (event) => {
        if (!isFileDrag(event)) return
        event.preventDefault()
        depthRef.current += 1
        setDragActive(true)
      },
      onDragOver: (event) => {
        if (!isFileDrag(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      },
      onDragLeave: (event) => {
        if (!isFileDrag(event)) return
        depthRef.current -= 1
        if (depthRef.current <= 0) reset()
      },
      onDrop: (event) => {
        if (!isFileDrag(event)) return
        event.preventDefault()
        const files = Array.from(event.dataTransfer?.files ?? [])
        reset()
        if (files.length > 0) callbackRef.current(files)
      }
    }
  }
}

/** Resolve dropped files to local paths ('' = no local path, skipped). */
export function droppedFilePaths(files: File[]): string[] {
  const paths: string[] = []
  for (const file of files) {
    try {
      const path = window.manta.getPathForFile(file)
      if (path) paths.push(path)
    } catch {
      // A virtual file may have no local path.
    }
  }
  return paths
}

/**
 * The composer paste intake (batch AM, Orca's paste rules): pasted
 * files and images become attachments — by path when the clipboard
 * file has one, by staged bytes when it does not (a copied image);
 * a paste of 32 KiB or more becomes a "Pasted text" file instead of
 * landing in the draft. Returns true when the paste was consumed
 * (the caller then skips the default paste). In group rooms
 * (`botName` null) attachments arrive as source paths, the room's
 * own intake shape.
 */
export async function handleComposerPaste(
  event: React.ClipboardEvent,
  targets: {
    botName: string | null
    onAttachments: (attachments: SessionAttachment[]) => void
    onSourcePaths?: (files: { path: string; name: string }[]) => void
  }
): Promise<boolean> {
  const clipboard = event.clipboardData
  if (!clipboard) return false
  const files = Array.from(clipboard.files ?? [])
  if (files.length > 0) {
    event.preventDefault()
    const staged: SessionAttachment[] = []
    const sourcePaths: { path: string; name: string }[] = []
    const localFiles: { path: string; file: File }[] = []
    for (const file of files) {
      let path = ''
      try {
        path = window.manta.getPathForFile(file)
      } catch {
        path = ''
      }
      if (path) {
        if (targets.botName) localFiles.push({ path, file })
        else sourcePaths.push(rememberPastedImage({ path, name: file.name }, file))
        continue
      }
      try {
        const data = await file.arrayBuffer()
        if (targets.botName) {
          const row = await window.manta.stageAttachmentData(
            targets.botName,
            file.name || 'pasted-image.png',
            data
          )
          staged.push(rememberPastedImage(row, file))
        } else {
          const temp = await window.manta.stageTempFile(
            file.name || 'pasted-file',
            data
          )
          sourcePaths.push(rememberPastedImage({ path: temp, name: file.name || 'pasted-file' }, file))
        }
      } catch {
        // A file that will not stage simply does not attach.
      }
    }
    if (targets.botName && localFiles.length > 0) {
      try {
        const rows = await window.manta.stageAttachments(targets.botName, localFiles.map(entry => entry.path))
        // A rejected path shortens the batch. Never guess which duplicate name survived.
        if (rows.length === localFiles.length) {
          rows.forEach((row, index) => rememberPastedImage(row, localFiles[index].file))
        }
        staged.push(...rows)
      } catch {
        // Same contract as the drop intake: what staged is what shows.
      }
    }
    if (staged.length > 0) targets.onAttachments(staged)
    if (sourcePaths.length > 0) targets.onSourcePaths?.(sourcePaths)
    return true
  }
  const text = clipboard.getData('text/plain')
  if (text && isLongPaste(text)) {
    event.preventDefault()
    try {
      if (targets.botName) {
        const attachment = await window.manta.stagePastedText(targets.botName, text)
        targets.onAttachments([attachment])
      } else {
        const path = await window.manta.stageTempFile(
          PASTED_TEXT_FILE_NAME,
          new TextEncoder().encode(text).buffer as ArrayBuffer
        )
        targets.onSourcePaths?.([{ path, name: PASTED_TEXT_FILE_NAME }])
      }
    } catch {
      // Staging failed: the paste is still consumed — a 32 KiB wall
      // of text in the draft is the outcome the rule exists to avoid.
    }
    return true
  }
  return false
}
