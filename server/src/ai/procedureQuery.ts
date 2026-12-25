import { roles, roleNames, type Role } from '../workspace/associationRoles.js'
export const compact = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
const nounPattern = (role: Role) => new RegExp('\\b(' + roles[role].nouns.join('|') + ')\\b', 'gi')
export const titleKey = (text: string, role: Role = 'protocol') =>
  compact(text.replace(/\.(md|markdown|pdf|txt|docx?)$/i, '').replace(nounPattern(role), ''))
export const procedureQuery = (prompt: string) => {
  const request = associationQuery(prompt)
  return request?.role === 'protocol' ? request.query : undefined
}
export function associationQuery(prompt: string) {
  // Keep navigation, discussion and compound instructions with ordinary chat.
  const request =
    /^(?:(?:can|could|would) you )?(?:please )?(?:use|attach|apply|load|import|add|start with|bring in)\s+(.+?)\s*[.!?]*$/i.exec(
      prompt.trim().replace(/\s+/g, ' '),
    )
  if (!request || /\b(?:and|then|workbench|instead|except|without|don't|not)\b|https?:|\bRUN-/i.test(request[1]!))
    return
  const named = roleNames.filter((role) => nounPattern(role).test(request[1]!))
  if (named.length > 1) return
  const role = named[0] ?? (/\.(md|markdown|pdf)\b/i.test(request[1]!) ? 'protocol' : undefined)
  if (!role) return
  return {
    role,
    query: titleKey(
      request[1]!
        .replace(/["“”]/g, '')
        .replace(/\s+(?:to|in|for|on) (?:the |this |my )?(?:current |open )?run$/i, '')
        .replace(/\s+(?:from (?:the |my )?library|(?:that )?I (?:just )?uploaded)$/i, '')
        .replace(/^(?:(?:the|this|a|my|saved|uploaded|library)\s+)+/i, '')
        .replace(new RegExp(nounPattern(role).source + ' (?:for|from) ', 'i'), ''),
      role,
    ),
  }
}
