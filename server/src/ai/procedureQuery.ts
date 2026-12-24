export const compact = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
export const titleKey = (text: string) =>
  compact(text.replace(/\.(md|markdown|pdf|txt|docx?)$/i, '').replace(/\b(protocol|procedure|sop)\b/gi, ''))
export function procedureQuery(prompt: string) {
  // Keep navigation, discussion and compound instructions with ordinary chat.
  const request =
    /^(?:(?:can|could|would) you )?(?:please )?(?:use|attach|apply|load|import|add|start with|bring in)\s+(.+?)\s*[.!?]*$/i.exec(
      prompt.trim().replace(/\s+/g, ' '),
    )
  if (
    !request ||
    !/\b(protocol|procedure|sop)\b|\.(md|markdown|pdf)\b/i.test(request[1]!) ||
    /\b(?:and|then|workbench|instead|except|without|don't|not)\b|https?:|\bRUN-/i.test(request[1]!)
  )
    return
  return titleKey(
    request[1]!
      .replace(/["“”]/g, '')
      .replace(/\s+(?:to|in|for|on) (?:the |this |my )?(?:current |open )?run$/i, '')
      .replace(/\s+(?:from (?:the |my )?library|(?:that )?I (?:just )?uploaded)$/i, '')
      .replace(/^(?:(?:the|this|a|my|saved|uploaded|library)\s+)+/i, '')
      .replace(/\b(?:protocol|procedure|sop) (?:for|from) /i, ''),
  )
}
