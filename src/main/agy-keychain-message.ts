import { t } from './i18n'
import { AgyKeychainError } from './agy-keychain'

/**
 * The owner-facing line for a failed Antigravity keychain
 * preparation (batch AA): when the failure is a preparation error,
 * the line names the step that failed — the generic "try again
 * later" of batch Z left the owner (and support) unable to tell a
 * create failure from an unlock failure, and the two have opposite
 * remedies. Kept in its own module so login.ts, sessions.ts and
 * workers.ts share one wording without import cycles.
 */
export function agyKeychainFailureMessage(error: unknown): string {
  if (error instanceof AgyKeychainError) {
    return t('Antigravity 用のキーチェーンを用意できませんでした（{step} の段階で失敗しました）。時間をおいてもう一度お試しください。', { step: error.step })
  }
  return t('Antigravity 用のキーチェーンを用意できませんでした。時間をおいてもう一度お試しください。')
}
