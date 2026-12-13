import { t as translate } from '@renderer/lib/i18n'
import type { ScheduleInput, ScheduleSummary, ScheduleTrigger } from '@renderer/types'
import { weekdayLabels, formatDateTime } from '@renderer/lib/format-datetime'

/** A schedule's trigger as one human line (e.g. 毎日 09:00). */
export function scheduleTriggerLabel(trigger: ScheduleTrigger): string {
  switch (trigger.kind) {
    case 'interval':
      return trigger.everyMinutes % 60 === 0
        ? translate('{value}時間ごと', { value: trigger.everyMinutes / 60 })
        : translate('{everyMinutes}分ごと', { everyMinutes: trigger.everyMinutes })
    case 'daily':
      return translate('毎日 {time}', { time: trigger.time })
    case 'weekdays':
      return translate('平日 {time}', { time: trigger.time })
    case 'weekly':
      return translate('毎週{value}曜 {time}', { value: weekdayLabels()[trigger.dayOfWeek] ?? '?', time: trigger.time })
    case 'once':
      return translate('{value} に1回', { value: formatDateTime(trigger.at) })
    case 'custom':
      return translate('式： {expression}', { expression: trigger.expression })
  }
}

/** A run status as the settings list shows it. */
export function scheduleStatusLabel(schedule: ScheduleSummary): string {
  switch (schedule.lastRunStatus) {
    case 'running':
      return translate('実行中')
    case 'done':
      return translate('完了')
    case 'failed':
      return translate('失敗')
    case 'cancelled':
      return translate('取り消し')
    case 'skipped-paused':
      return translate('一時停止のためスキップ')
    case 'skipped-missed':
      return translate('アプリ停止中に経過')
    default:
      return translate('未実行')
  }
}

/** A schedule's non-owner origin, marked wherever the schedule is listed. */
export function scheduleOriginLabel(schedule: ScheduleSummary): string | null {
  if (schedule.origin === 'bot') return translate('Bot作成')
  if (schedule.origin === 'import') return translate('インポート')
  return null
}

/** A stored schedule back into the input shape the save path takes. */
export function scheduleToInput(schedule: ScheduleSummary): ScheduleInput {
  return {
    id: schedule.id,
    name: schedule.name,
    prompt: schedule.prompt,
    trigger: schedule.trigger,
    enabled: schedule.enabled,
    ...(schedule.timezone !== undefined ? { timezone: schedule.timezone } : {}),
    ...(schedule.missedRunGraceMinutes !== undefined
      ? { missedRunGraceMinutes: schedule.missedRunGraceMinutes }
      : {}),
    ...(schedule.model !== undefined ? { model: schedule.model } : {}),
    ...(schedule.extraArgs !== undefined ? { extraArgs: schedule.extraArgs } : {}),
    ...(schedule.resultsTo !== undefined ? { resultsTo: schedule.resultsTo } : {})
  }
}

/** A run record's status as the history surfaces show it. */
export function scheduleRunStatusLabel(status: string): string {
  switch (status) {
    case 'done':
      return translate('完了')
    case 'failed':
      return translate('失敗')
    case 'cancelled':
      return translate('取り消し')
    case 'skipped-paused':
      return translate('一時停止のためスキップ')
    case 'skipped-missed':
      return translate('アプリ停止中に経過')
    case 'corrupt':
      return ''
    default:
      return ''
  }
}
