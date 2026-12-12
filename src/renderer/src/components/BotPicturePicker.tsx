import { t } from '../lib/i18n'
/*
 * The bot picture picker (batch G, G6): Orca's BotPicturePicker
 * reduced to Manta's shapes — the bundled mascots in a grid, an
 * upload (the parent picks the file in the main process, crops it
 * square in a canvas, and saves it into the bot's home), or no
 * picture (the initial tile). AI face generation (Orca's
 * AvatarGenerateFace) is not ported: it rides on Orca's image
 * generation service, which Manta has no equivalent of — recorded
 * in BENCHMARK.
 */
import { Check, ImagePlus, Loader2 } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { BOT_MASCOT_IDS } from '@shared/bot-mascots'
import { BOT_MASCOT_URLS, parseBotAvatar } from '@renderer/components/bot-avatar'
import { cn } from '@renderer/lib/class-names'

export function BotPicturePicker(props: {
  /** The bot's current avatar value (`mascot:<id>` / `upload:<v>` / null). */
  value: string | null
  /** The current upload's data URL, when the value is an upload. */
  uploadSrc?: string | null
  onPick: (avatar: string | null) => void
  /** Absent in the create dialog: an upload needs the bot's home to exist. */
  onUpload?: () => void
  uploading?: boolean
}): React.JSX.Element {
  const parsed = parseBotAvatar(props.value)
  return (
    <div className="bot-picture-picker flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {BOT_MASCOT_IDS.map((id) => {
          const selected = parsed?.kind === 'mascot' && parsed.id === id
          return (
            <button
              key={id}
              type="button"
              aria-label={t('マスコット {id}', { id: id })}
              aria-pressed={selected}
              onClick={() => props.onPick(`mascot:${id}`)}
              className={cn(
                'relative size-11 shrink-0 overflow-hidden rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring',
                selected && 'ring-2 ring-primary ring-offset-1 ring-offset-background'
              )}
            >
              <img
                src={BOT_MASCOT_URLS[id]}
                alt=""
                draggable={false}
                className="size-full object-cover"
              />
              {selected && (
                <span className="absolute right-0.5 bottom-0.5 flex size-3.5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Check className="size-2.5" />
                </span>
              )}
            </button>
          )
        })}
      </div>
      <div className="flex items-center gap-2">
        {props.onUpload && (
          <Button
            size="xs"
            variant="outline"
            disabled={props.uploading}
            onClick={props.onUpload}
          >
            {props.uploading ? (
              <Loader2 className="animate-spin" />
            ) : (
              <ImagePlus />
            )}
            {t('画像を選ぶ…')}</Button>
        )}
        {parsed?.kind === 'upload' && props.uploadSrc && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <img
              src={props.uploadSrc}
              alt=""
              className="size-5 rounded-[4px] object-cover"
            />
            {t('アップロードした画像を使用中')}</span>
        )}
        <Button
          size="xs"
          variant="ghost"
          onClick={() => props.onPick(null)}
          disabled={props.value === null}
        >
          {t('頭文字にする')}</Button>
      </div>
      {!props.onUpload && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t('画像のアップロードは、作成後に Bot の設定から行えます。')}</p>
      )}
    </div>
  )
}
