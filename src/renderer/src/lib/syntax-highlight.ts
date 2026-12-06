import { createHighlighter, type Highlighter } from 'shiki'

/**
 * Syntax highlighting for chat code blocks (batch F, Orca's
 * NativeChatCodeBlock over its syntax-highlighting lib): shiki with
 * the two GitHub themes, emitted as CSS variables (defaultColor:
 * false) so the app's own `.dark` class picks the theme — the same
 * dual-theme trick Orca's highlighted code uses. The highlighter is
 * created lazily on the first code block and shared; until it (or a
 * block's highlight) is ready, the block renders as plain code.
 */

const LANGUAGES = [
  'typescript',
  'tsx',
  'javascript',
  'jsx',
  'json',
  'bash',
  'python',
  'rust',
  'go',
  'swift',
  'kotlin',
  'java',
  'c',
  'cpp',
  'csharp',
  'ruby',
  'php',
  'html',
  'css',
  'scss',
  'yaml',
  'toml',
  'markdown',
  'sql',
  'diff',
  'dockerfile',
  'xml'
] as const

const LANGUAGE_ALIASES: Record<string, string> = {
  ts: 'typescript',
  js: 'javascript',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  'c++': 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  py: 'python',
  rs: 'rust',
  kt: 'kotlin'
}

let highlighterPromise: Promise<Highlighter> | null = null

function loadHighlighter(): Promise<Highlighter> {
  highlighterPromise ??= createHighlighter({
    themes: ['github-light', 'github-dark'],
    langs: [...LANGUAGES]
  })
  return highlighterPromise
}

/** The bundled language for a fence info string, or null to render plain. */
export function normalizeLanguage(raw: string | undefined): string | null {
  if (!raw) return null
  const key = raw.toLowerCase()
  const lang = LANGUAGE_ALIASES[key] ?? key
  return (LANGUAGES as readonly string[]).includes(lang) ? lang : null
}

/** Highlight one block to HTML with --shiki-light/--shiki-dark spans. */
export async function highlightCode(code: string, lang: string): Promise<string> {
  const highlighter = await loadHighlighter()
  return highlighter.codeToHtml(code, {
    lang,
    themes: { light: 'github-light', dark: 'github-dark' },
    defaultColor: false
  })
}
