import type uses from '../../../server/src/agent-runtime/scientificUses.json'

const guidance: Record<keyof typeof uses, string> = {
  explore: 'Capture assumptions and open questions.',
  design: 'Review the proposed steps, inputs and unresolved choices.',
  document: 'Link observations to the original records and note deviations.',
  standardize: 'Identify the controlled revision, changes and reviewers.',
  qualify: 'Check equipment, training and qualification evidence.',
  validate: 'Compare evidence for this revision with the approved acceptance criteria.',
  execute: 'Check the approved revision, operator authorization and readiness for this run.',
}

export function QualityFocus({ goal }: { goal: string }) {
  if (!Object.hasOwn(guidance, goal)) return null
  return (
    <span>Review focus · {guidance[goal as keyof typeof uses]} Selecting a goal grants no approval.</span>
  )
}
