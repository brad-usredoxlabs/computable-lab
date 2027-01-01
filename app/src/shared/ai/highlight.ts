import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'

const theme = 'github-dark'
const highlighter = createHighlighterCore({
  engine: createJavaScriptRegexEngine(),
  themes: [import('shiki/themes/github-dark.mjs')],
  langs: [
    import('shiki/langs/python.mjs'), import('shiki/langs/yaml.mjs'),
    import('shiki/langs/json.mjs'), import('shiki/langs/javascript.mjs'),
    import('shiki/langs/typescript.mjs'), import('shiki/langs/sql.mjs'),
    import('shiki/langs/shellscript.mjs'), import('shiki/langs/r.mjs'),
  ],
})

export async function highlight(code: string, lang: string) {
  const engine = await highlighter
  if (!engine.getLoadedLanguages().includes(lang)) return
  return engine.codeToTokens(code, { lang, theme }).tokens
}
