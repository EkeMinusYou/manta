/*
 * Bot faces (batch G, G6): Orca's bot-avatar model — a bot's picture
 * is one of the bundled mascots (`mascot:<id>`), an uploaded image
 * kept in its home (`upload:<version>`), or nothing, in which case
 * the tile shows the name's initial (shared/bots/bot-avatar-fallback).
 * The mascot artwork is Orca's, reused verbatim under MIT — see
 * THIRD-PARTY-NOTICES.md. The id list mirrors main's BOT_MASCOT_IDS
 * (src/main/bots.ts); the record vocabulary lives in the main
 * process, the URLs live here, and the two lists must stay in step.
 */
import { cn } from '@renderer/lib/class-names'
import A1 from '@renderer/assets/bot-mascots/A1.svg?url'
import B1 from '@renderer/assets/bot-mascots/B1.svg?url'
import D1 from '@renderer/assets/bot-mascots/D1.svg?url'
import E1 from '@renderer/assets/bot-mascots/E1.svg?url'
import F1 from '@renderer/assets/bot-mascots/F1.svg?url'
import G1 from '@renderer/assets/bot-mascots/G1.svg?url'
import H1 from '@renderer/assets/bot-mascots/H1.svg?url'
import H2 from '@renderer/assets/bot-mascots/H2.svg?url'
import I1 from '@renderer/assets/bot-mascots/I1.svg?url'
import J1 from '@renderer/assets/bot-mascots/J1.svg?url'
import K2 from '@renderer/assets/bot-mascots/K2.svg?url'
import L2 from '@renderer/assets/bot-mascots/L2.svg?url'
import M1 from '@renderer/assets/bot-mascots/M1.svg?url'
import N1 from '@renderer/assets/bot-mascots/N1.svg?url'
import O1 from '@renderer/assets/bot-mascots/O1.svg?url'
import P3 from '@renderer/assets/bot-mascots/P3.svg?url'
import Q1 from '@renderer/assets/bot-mascots/Q1.svg?url'
import R3 from '@renderer/assets/bot-mascots/R3.svg?url'
import S2 from '@renderer/assets/bot-mascots/S2.svg?url'
import T1 from '@renderer/assets/bot-mascots/T1.svg?url'

/** The mascots a new picture is picked from, in picker order (S2 retired). */
export const BOT_MASCOT_IDS = [
  'A1',
  'B1',
  'D1',
  'E1',
  'F1',
  'G1',
  'H1',
  'H2',
  'I1',
  'J1',
  'K2',
  'L2',
  'M1',
  'N1',
  'O1',
  'P3',
  'Q1',
  'R3',
  'T1'
] as const

export const BOT_MASCOT_URLS: Record<string, string> = {
  A1,
  B1,
  D1,
  E1,
  F1,
  G1,
  H1,
  H2,
  I1,
  J1,
  K2,
  L2,
  M1,
  N1,
  O1,
  P3,
  Q1,
  R3,
  S2,
  T1
}

export type ParsedBotAvatar =
  | { kind: 'mascot'; id: string }
  | { kind: 'upload'; version: string }
  | null

/** Orca's parseBotAvatar, reduced to the two shapes Manta stores. */
export function parseBotAvatar(value: string | null | undefined): ParsedBotAvatar {
  if (!value) return null
  if (value.startsWith('mascot:')) {
    const id = value.slice('mascot:'.length)
    return BOT_MASCOT_URLS[id] ? { kind: 'mascot', id } : null
  }
  if (value.startsWith('upload:')) {
    const version = value.slice('upload:'.length)
    return version ? { kind: 'upload', version } : null
  }
  return null
}

/** The tile's letter when the bot has no picture (Orca's botInitial). */
export function botInitial(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? '?'
}

/**
 * The bot's face: its mascot or uploaded picture, else its initial on
 * the muted tile. `uploadSrc` is the upload's data URL, loaded by the
 * caller from the main process (uploads live in the bot's home, not
 * in the bundle); without it an upload falls back to the initial
 * until the data arrives.
 */
export function BotAvatar(props: {
  name: string
  avatar: string | null
  uploadSrc?: string | null
  className?: string
  /** The bot's mascot tile color (batch R); uploads keep their own pixels. */
  color?: string | null
}): React.JSX.Element {
  const parsed = parseBotAvatar(props.avatar)
  const src =
    parsed?.kind === 'mascot'
      ? BOT_MASCOT_URLS[parsed.id]
      : parsed?.kind === 'upload'
        ? (props.uploadSrc ?? null)
        : null
  const tileColor =
    props.color && parsed?.kind !== 'upload' ? props.color : undefined
  return (
    <span
      aria-hidden
      style={tileColor ? { backgroundColor: tileColor } : undefined}
      className={cn(
        'flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-[13px] font-medium text-foreground/70',
        src && !tileColor && 'bg-transparent',
        props.className
      )}
    >
      {src ? (
        <img src={src} alt="" draggable={false} className="size-full object-cover" />
      ) : (
        botInitial(props.name)
      )}
    </span>
  )
}
