/**
 * One drill-in of the bot settings view (batch AL); the root has
 * none. 'schedules' and 'workers' are Manta's own pages — Orca hosts
 * automations in the panel home and has no per-bot worker roster —
 * recorded in BENCHMARK §37. Orca's 'connectors' / 'who-can-ask' /
 * 'look-around' / 'sharing' pages have no Manta counterpart (F3 /
 * owner decisions) and are absent on purpose.
 *
 * Lives in lib (not the settings pages) so the settings primitives
 * can name it without importing the pages that render through them.
 */
export type BotSettingsPageId =
  | 'agent'
  | 'permissions'
  | 'computer'
  | 'schedules'
  | 'tidy-up'
  | 'look-around'
  | 'soul'
  | 'memory'
  | 'tools'
  | 'skills'
  | 'workers'
