// A pre-existing full-access string was ignored by Go. Only the combination
// written by the explicit Go controls can grant access after an upgrade.
export function goFullAccess(mode: unknown, explicit: unknown): boolean {
  return mode === 'full-access' && explicit === true
}

// Like Orca's acp-structured-permission-handler, answer only the active
// prompt's ordinary permission request, and never create a standing grant.
// Form elicitation and Manta host operations have separate handlers.
export function goToolOnce(
  sessionId: string | null,
  request: Record<string, unknown>,
  tool: Record<string, unknown>,
  options: readonly { kind: string; optionId: string }[]
): string | undefined {
  if (!sessionId || request.sessionId !== sessionId ||
      typeof tool.toolCallId !== 'string' || !tool.toolCallId.trim() ||
      tool.toolCallId.startsWith('interaction_') ||
      typeof tool.name !== 'string' || !tool.name.trim() ||
      tool.name === 'question' || tool.kind === 'question') return
  const once = options.filter(option => option.kind === 'allow_once')
  if (once.length === 1 && options.filter(o => o.optionId === once[0].optionId).length === 1) {
    return once[0].optionId
  }
}
