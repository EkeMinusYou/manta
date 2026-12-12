/** Bot overrides are optional. An absent depth follows the host setting. */
export const workerLimitBounds = {
  maxConcurrentWorkers: { min: 1, max: 16, fallback: 4 },
  maxWorkerDepth: { min: 1, max: 8, fallback: 4 }
} as const

export type WorkerLimit = keyof typeof workerLimitBounds

export function validWorkerLimit(key: WorkerLimit, value: unknown): value is number {
  const { min, max } = workerLimitBounds[key]
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}
