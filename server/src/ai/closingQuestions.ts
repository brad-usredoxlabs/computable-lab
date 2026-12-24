// Shared by the live controller and the read path for earlier answer-only turns.
// Only recover explicit requests for input. Never interpret examples, choices,
// identifiers or actions in the answer as a scientist's selection.
export function closingQuestions(text: string, turnId: string) {
  const lines = text.trim().split(/\r?\n/)
  const prompts: string[] = []
  const context: string[] = []
  const heading = /^(?:(?:to (?:proceed|continue|move forward)|before (?:we|I) (?:proceed|continue)),?\s+)?(?:please\s+)?(?:tell me|let me know|confirm|specify|answer (?:these|the following) questions|I need (?:you to confirm|the following|a few details|your input))\s*:\s*$/i
  const clean = (line: string) => line.trim().replace(/\*\*/g, '')
  let start = lines.length - 1
  while (start >= 0 && !heading.test(clean(lines[start]!))) start--
  let first = start + 1
  if (start < 0) {
    // A separate final paragraph may ask for a choice without a list heading.
    const last = lines.length - 1
    if (last && lines[last - 1]!.trim()) return
    if (!/^(?:which|what|where|when|how many|who)\b[^?]*\b(?:should (?:I|we)|do you (?:want|prefer)|would you like)\b[^?]*\?$/i.test(clean(lines[last]!))) return
    start = first = last
  }
  if (lines.slice(0, start).filter(line => /^\s*(?:```|~~~)/.test(line)).length % 2) return

  for (const line of lines.slice(first)) {
    if (!line.trim()) continue
    const item = clean(line).replace(/^(?:[-*•]|\d+[.)])\s+/, '')
    const question = /^((?:which|what|where|when|how|who|should|would|do|does|is|are|can|could)\b[^?]*\?)(.*)$/i.exec(item)
    if (!question) {
      if (item.includes('?') || /^(```|~~~|>)/.test(item)) return
      context.push(line)
      continue
    }
    const prompt = question[1]!.replace(/\s*\[source:[a-f0-9]{64}\]/gi, '').trim()
    if (!prompts.includes(prompt)) prompts.push(prompt)
    const extra = question[2]!.trim()
    if (extra.includes('?')) return
    if (extra) context.push(extra)
    for (const citation of question[1]!.match(/\[source:[a-f0-9]{64}\]/gi) ?? []) context.push(citation)
  }
  if (!prompts.length) return
  const body = [...lines.slice(0, start), ...context].join('\n').trim()
  return {
    clarificationNeeded: body || prompts[0]!,
    clarificationRequests: prompts.map((prompt, index) => ({
      id: `answer-question-${turnId}-${index + 1}`,
      origin: 'model' as const, kind: 'general' as const, menuProvider: 'choice' as const,
      prompt, options: [],
    })),
  }
}

interface SavedTurn {
  messageId: string
  mode?: string
  capture?: { tools?: Array<{type: string; toolName: string; intent?: string}> }
  delivery?: { result: {
    cllDesign?: unknown; shorthand?: string; refusal?: unknown; sequenceProposal?: unknown
    success: boolean; notes?: string[]; clarificationRequests?: unknown[]; clarification?: unknown
    clarificationNeeded?: string; events?: unknown[]; error?: string
  } }
}

export function savedAnswerQuestions(turn?: SavedTurn) {
  const result = turn?.delivery?.result
  if (!turn || turn.mode === 'dialogue' || !result?.success || result.error || result.events?.length ||
      result.cllDesign || result.shorthand || result.refusal || result.sequenceProposal ||
      result.clarificationRequests?.length || result.clarification || result.clarificationNeeded ||
      result.notes?.length !== 1) return
  const call = turn.capture?.tools?.filter(tool => tool.type === 'tool_call' && tool.toolName === 'agent_intent').at(-1)
  return call?.intent === 'answer' ? closingQuestions(result.notes[0]!, turn.messageId) : undefined
}
