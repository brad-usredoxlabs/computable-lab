export const catalogKinds = [
  'study',
  'experiment',
  'planned-run',
  'run',
  'protocol',
  'local-protocol',
  'controlled-document',
  'claim',
  'evidence',
  'analysis-run',
  'data-reference',
  'measurement',
  'training-record',
  'competency-authorization',
  'equipment',
  'calibration-record',
  'gc-method',
  'material',
  'material-instance',
] as const

export type Decision = { allowed: boolean; reason: string }
export type Item = {
  id: string
  kind: string
  name: string
  state: string
  author: string
  projects: string[]
  read: Decision
  write: Decision
  locked: boolean
  audience: string[]
  intendedUse: string
  sha: string
  person: string
  due: string
  outcome: string
  operate: Decision
  review: Decision
  administer: Decision
}
export type Person = { id: string; name: string }
export type Workspace = {
  state: PolicyState
  rules: Rule[]
  user: Person
  person: string
  admin: boolean
  verified: boolean
  bundle: string
  bundles: { id: string; label: string; level: number; settings: Record<string, string> }[]
  roles: string[]
  items: Item[]
  groups: Person[]
  people: Person[]
}

export const purposes = [
  'Exploration',
  'Method development',
  'Qualification',
  'Validation',
  'Routine testing',
  'Customer reporting',
] as const
export const shareKinds = [
  'study',
  'experiment',
  'planned-run',
  'run',
  'claim',
  'protocol',
  'local-protocol',
  'measurement',
  'analysis-run',
  'data-reference',
  'controlled-document',
  'gc-method',
] as const
export type Sharing = {
  type: 'sharing'
  project: string
  kind: (typeof shareKinds)[number]
  target: 'user' | 'group'
  principal: string
  mode: 'required' | 'default' | 'discretionary'
}
export type Control = {
  type: 'control'
  project: string
  purpose: (typeof purposes)[number] | '*'
  bundle: string
}
export type Rule = Sharing | Control
export type Impact = {
  records: number
  people: number
  gains: number
  losses: number
  fingerprint: string
}
export type Change = {
  id: string
  rule: Rule
  reason: string
  actor: string
  at: string
  base: number
  impact: Impact
  decision?: { actor: string; at: string; outcome: 'released' | 'rejected'; reason: string }
}
export type PolicyState = { version: number; changes: Change[] }

export type UseAssociation<Input> = {
  id: string
  requester: string
  input: Input
  purpose: string
  authority: string
  destinationHash: string
  sourceHash: string
  scope: string
  policyHash: string
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn'
  reason: string
  reviewer?: string
  expires?: string
  at: string
}
